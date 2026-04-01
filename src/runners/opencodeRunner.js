const fs = require('fs');
const path = require('path');
const { env } = require('../config/env');
const { readJson } = require('../utils/fs');
const {
  getJob,
  markJobRunning,
  markJobFinished,
  updateJobStatus
} = require('../services/jobService');
const {
  ensureWorkspaceSession,
  setWorkspaceMode,
  promptWorkspaceSession,
  readWorkspaceSessionState,
  saveWorkspaceSessionState,
  appendWorkspaceEvent
} = require('../services/sessionService');
const { getWorkspacePaths } = require('../services/workspaceService');

function resultArtifactPath(workspaceName) {
  return path.join(getWorkspacePaths(workspaceName).sessionPath, 'build-result.json');
}

function resetResultArtifact(workspaceName) {
  fs.rmSync(resultArtifactPath(workspaceName), { force: true });
}

function readResultArtifact(workspaceName, startedAtMs) {
  const artifactPath = resultArtifactPath(workspaceName);
  if (!fs.existsSync(artifactPath)) {
    return null;
  }

  const stat = fs.statSync(artifactPath);
  if (stat.mtimeMs < startedAtMs) {
    return null;
  }

  const artifact = readJson(artifactPath, null);
  if (!artifact || artifact.status !== 'completed') {
    return null;
  }

  return {
    text: artifact.summary || 'Trabajo completado.',
    rawText: JSON.stringify(artifact, null, 2)
  };
}

function readDeployableFallback(workspaceName, startedAtMs) {
  const { repoPath } = getWorkspacePaths(workspaceName);
  const candidates = [
    'package.json',
    '.env.example',
    'Dockerfile',
    'docker-compose.yml',
    'docker-compose.production.yml',
    'server.js',
    'server/index.js',
    'client/dist/index.html',
    'dist/index.html'
  ].map((relativePath) => path.join(repoPath, relativePath));

  const existing = candidates.filter((filePath) => fs.existsSync(filePath));
  const hasPackageJson = existing.some((filePath) => filePath.endsWith('package.json'));
  const hasEnvExample = existing.some((filePath) => filePath.endsWith('.env.example'));
  const hasDeployConfig = existing.some((filePath) => /Dockerfile|docker-compose/.test(filePath));
  const hasAppEntrypoint = existing.some((filePath) => /server\.js$|server\/index\.js$|dist\/index\.html$/.test(filePath));

  if (!hasPackageJson || !hasEnvExample || !hasDeployConfig || !hasAppEntrypoint) {
    return null;
  }

  const latestMtime = existing.reduce((max, filePath) => {
    const stat = fs.statSync(filePath);
    return Math.max(max, stat.mtimeMs);
  }, 0);

  if (latestMtime < startedAtMs) {
    return null;
  }

  const quietForMs = Date.now() - latestMtime;
  if (quietForMs < 30000) {
    return null;
  }

  return {
    text: 'Proyecto base generado y artefactos de despliegue detectados. Cierro el job para evitar que la sesion siga afinando indefinidamente.',
    rawText: JSON.stringify({
      status: 'completed',
      reason: 'deployable-fallback',
      quiet_for_ms: quietForMs,
      detected_files: existing.map((filePath) => path.relative(repoPath, filePath))
    }, null, 2)
  };
}

function buildJobPrompt(job) {
  if (job.type === 'run_builder') {
    return {
      system: [
        'Actuas en modo build dentro de una sesion persistente por workspace de CodeHive.',
        'Implementa el MVP definido en spec.md trabajando sobre ./repo.',
        'Usa memory.md y session-summary.md como contexto persistente cuando ayude a compactar o rehidratar.',
        'Respeta siempre la seccion Deployment del spec.',
        'Mantien buenas practicas de despliegue: .env.example, secretos no hardcodeados, healthcheck funcional, servicio publico claro y configuracion coherente para Traefik.',
        'Si el proyecto requiere varios servicios, prepara docker-compose. Si es simple, dejalo listo para single-container.',
        'Si ./repo esta vacio o casi vacio, scaffolda el proyecto directamente sin pedir mas contexto.',
        'No uses todowrite ni generes planes largos; implementa de forma directa y pragmatica.',
        'No hagas exploraciones abiertas enormes del repo. Lee solo lo minimo necesario y luego ejecuta.',
        'Cuando hayas terminado y comprobado el resultado base, escribe `./session/build-result.json` con JSON valido usando exactamente esta forma:',
        '{"status":"completed","summary":"resumen breve en espanol","healthcheck":"/health","notes":["nota 1"]}',
        'Es obligatorio escribir ese archivo al finalizar para que CodeHive cierre el job.',
        'Cuando termines, responde con un resumen corto de lo implementado y del estado de despliegue.'
      ].join('\n'),
      message: 'Implementa la especificacion actual de spec.md en el repositorio ./repo y deja el proyecto listo para desplegar.'
    };
  }

  if (job.type === 'add_task') {
    return {
      system: [
        'Actuas en modo build dentro de una sesion persistente por workspace de CodeHive.',
        'Aplica la instruccion pedida sobre ./repo sin romper lo ya construido.',
        'Usa spec.md, memory.md y session-summary.md como contexto persistente.',
        'Respeta siempre la seccion Deployment del spec y manten la desplegabilidad del proyecto.',
        'No uses todowrite ni hagas exploraciones abiertas del repo salvo lo minimo imprescindible.',
        'Al terminar, escribe `./session/build-result.json` con JSON valido usando exactamente esta forma:',
        '{"status":"completed","summary":"resumen breve en espanol","healthcheck":"/health","notes":["nota 1"]}',
        'Es obligatorio escribir ese archivo al finalizar para que CodeHive cierre el job.',
        'Cuando termines, responde con un resumen corto del cambio y cualquier nota relevante.'
      ].join('\n'),
      message: `Aplica esta instruccion al proyecto: ${job.instruction || ''}`
    };
  }

  throw new Error(`Tipo de job no soportado: ${job.type}`);
}

function ensureLogDir(logPath) {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
}

function writeLog(logPath, content) {
  fs.appendFileSync(logPath, content, 'utf8');
}

async function startJob(jobId) {
  const job = getJob(jobId);
  const runningJob = markJobRunning(jobId);
  ensureLogDir(runningJob.log_path);
  writeLog(runningJob.log_path, `[${new Date().toISOString()}] Iniciando job ${jobId} (${job.type})\n`);

  try {
    const session = await ensureWorkspaceSession(job.workspace);
    await setWorkspaceMode(job.workspace, 'build');
    const prompt = buildJobPrompt(job);
    const promptStartedAtMs = Date.now();
    resetResultArtifact(job.workspace);
    updateJobStatus(jobId, {
      session_id: session.session_id,
      mode: 'build'
    });
    appendWorkspaceEvent(job.workspace, {
      type: 'job_started',
      job_id: job.id,
      job_type: job.type,
      session_id: session.session_id
    });
    writeLog(runningJob.log_path, `[${new Date().toISOString()}] Session: ${session.session_id}\n`);
    writeLog(runningJob.log_path, `[${new Date().toISOString()}] Prompt: ${prompt.message}\n`);

    const result = await promptWorkspaceSession(job.workspace, {
      mode: 'build',
      system: prompt.system,
      message: prompt.message,
      timeoutMs: env.jobTimeoutMs,
      pollIntervalMs: 2000,
      completionCheck: () => (
        readResultArtifact(job.workspace, promptStartedAtMs)
        || readDeployableFallback(job.workspace, promptStartedAtMs)
      )
    });

    const resultSummary = (result.text || 'El job ha terminado correctamente.').trim().slice(0, 500);
    writeLog(runningJob.log_path, `${result.text || ''}\n`);
    markJobFinished(jobId, 'completed', 0, resultSummary);
    saveWorkspaceSessionState(job.workspace, {
      mode: 'idle',
      build: {
        last_job_id: job.id,
        last_job_type: job.type,
        last_result_summary: resultSummary,
        last_completed_at: new Date().toISOString()
      }
    });
    appendWorkspaceEvent(job.workspace, {
      type: 'job_completed',
      job_id: job.id,
      job_type: job.type,
      result_summary: resultSummary
    });
    return getJob(jobId);
  } catch (error) {
    writeLog(runningJob.log_path, `\n[ERROR] ${error.message}\n`);
    markJobFinished(jobId, 'failed', null, `El job ha fallado: ${error.message}`);
    saveWorkspaceSessionState(job.workspace, {
      mode: 'idle',
      status: 'error',
      last_error: error.message,
      build: {
        last_job_id: job.id,
        last_job_type: job.type,
        last_result_summary: `El job ha fallado: ${error.message}`,
        last_completed_at: new Date().toISOString()
      }
    });
    appendWorkspaceEvent(job.workspace, {
      type: 'job_failed',
      job_id: job.id,
      job_type: job.type,
      error: error.message,
      session_id: readWorkspaceSessionState(job.workspace).session_id
    });
    throw error;
  }
}

function startJobInBackground(jobId) {
  setImmediate(() => {
    startJob(jobId).catch(() => {
      // El estado del job ya se persiste en startJob.
    });
  });
}

module.exports = {
  startJobInBackground
};
