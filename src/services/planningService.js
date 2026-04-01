const path = require('path');
const { env } = require('../config/env');
const { createJobId } = require('../utils/ids');
const { readJson, writeJson, readText, writeText, listFiles } = require('../utils/fs');
const { getWorkspace, getWorkspacePaths } = require('./workspaceService');
const {
  ensureWorkspaceSession,
  setWorkspaceMode,
  saveWorkspaceSessionState,
  appendWorkspaceEvent,
  promptWorkspaceSession,
  readWorkspaceSessionState
} = require('./sessionService');

const COVERAGE_KEYS = [
  'idea',
  'scope',
  'interface',
  'auth',
  'data',
  'stack',
  'ux_ui',
  'deployment'
];

function planningSessionPath(workspaceName, sessionId) {
  return path.join(getWorkspacePaths(workspaceName).planningPath, `${sessionId}.json`);
}

function planningDraftPath(workspaceName, sessionId) {
  return path.join(getWorkspacePaths(workspaceName).planningPath, `${sessionId}.draft.md`);
}

function planningLogPath(workspaceName, sessionId) {
  return path.join(getWorkspacePaths(workspaceName).planningPath, `${sessionId}.log`);
}

function listPlanningSessions(workspaceName) {
  getWorkspace(workspaceName);
  const { planningPath } = getWorkspacePaths(workspaceName);

  return listFiles(planningPath)
    .filter((fileName) => fileName.endsWith('.json'))
    .map((fileName) => readJson(path.join(planningPath, fileName)))
    .filter(Boolean)
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
}

function getPlanSession(workspaceName, sessionId) {
  getWorkspace(workspaceName);
  const session = readJson(planningSessionPath(workspaceName, sessionId));
  if (!session) {
    const error = new Error('La sesion de planificacion no existe.');
    error.statusCode = 404;
    error.code = 'plan_session_not_found';
    throw error;
  }

  return session;
}

function getActivePlanSession(workspaceName) {
  return listPlanningSessions(workspaceName).find((session) => session.status === 'active') || null;
}

function savePlanSession(session) {
  writeJson(planningSessionPath(session.workspace, session.id), session);
  return session;
}

function appendPlanLog(session, entry) {
  const lines = [];
  lines.push(`[${new Date().toISOString()}] ${entry.type.toUpperCase()}`);
  lines.push(entry.content.trim());
  const previous = readText(session.log_path, '');
  writeText(session.log_path, `${previous}${lines.join('\n')}\n\n`);
}

function normalizeTelegramReply(reply) {
  const compact = String(reply || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const lines = compact
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 4);

  let normalized = lines.join('\n');
  if (normalized.length > 420) {
    normalized = `${normalized.slice(0, 417).trimEnd()}...`;
  }
  return normalized;
}

function normalizeQuestionOptions(reply) {
  const lines = String(reply || '').split('\n');
  const normalized = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const optionMatch = trimmed.match(/^([A-C])[\)\].:-]?\s*(.+)$/i);
    if (optionMatch) {
      normalized.push(`${optionMatch[1].toUpperCase()}) ${optionMatch[2].trim()}`);
      continue;
    }
    normalized.push(trimmed);
  }

  return normalized.join('\n');
}

function extractReplyMetadata(reply, readyToFinalize) {
  const lines = String(reply || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const choices = [];
  const textLines = [];
  for (const line of lines) {
    const optionMatch = line.match(/^([A-C])\)\s+(.+)$/);
    if (optionMatch) {
      choices.push({ id: optionMatch[1], label: optionMatch[2].trim() });
    } else {
      textLines.push(line);
    }
  }

  const expecting = choices.length > 0 ? 'choice' : 'message';
  const replyMode = choices.length > 0 ? 'choices' : 'text';

  return {
    reply_mode: replyMode,
    choices,
    expecting,
    can_finish: Boolean(readyToFinalize),
    hint: choices.length > 0
      ? 'Responde con A, B o C.'
      : readyToFinalize
        ? 'Si quieres cerrar el spec, usa /done.'
        : null,
    summary: textLines.join('\n')
  };
}

function extractJsonPayload(text) {
  const trimmed = String(text || '').trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');

  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('La respuesta del planner no contiene un objeto JSON valido.');
  }

  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}

function detectCoverage(draftSpec) {
  const text = String(draftSpec || '').toLowerCase();
  const checks = {
    idea: /(objetivo|proposito|resumen|descripcion|mvp)/.test(text),
    scope: /(alcance|funcionalidades|caracteristicas|incluye|no incluye)/.test(text),
    interface: /(interfaz|ui|ux|web|api|bot|panel|frontend)/.test(text),
    auth: /(auth|autentic|login|sesion|roles|acceso publico|sin autenticacion)/.test(text),
    data: /(datos|persist|base de datos|sqlite|postgres|entidades|modelo de datos)/.test(text),
    stack: /(stack|tecnolog|vue|react|node|python|php|laravel|django|express)/.test(text),
    ux_ui: /(disen|estilo|visual|responsive|movil|desktop|tipografia|layout)/.test(text),
    deployment: /(##\s*(deployment|despliegue)|mode\s*:|public_service\s*:|internal_port\s*:|healthcheck_path\s*:)/.test(text)
  };

  const covered = COVERAGE_KEYS.filter((key) => checks[key]);
  const missing = COVERAGE_KEYS.filter((key) => !checks[key]);
  return {
    covered,
    missing,
    score: covered.length,
    complete: missing.length === 0
  };
}

function buildPlannerSystemPrompt(session) {
  const workspacePaths = getWorkspacePaths(session.workspace);
  const coverage = session.coverage || detectCoverage(readText(session.draft_spec_path, ''));
  const missing = coverage.missing.length > 0 ? coverage.missing.join(', ') : 'nada critico';

  return [
    'Actuas como planner de CodeHive dentro de una sesion persistente por workspace.',
    'Tu objetivo es definir un MVP claro, ejecutable y desplegable, sin sobrediseñar el producto.',
    'No implementes codigo.',
    'No hables de comandos internos.',
    'No escribas archivos directamente; responde solo con JSON.',
    'La sesion ya recuerda turnos anteriores. Usa spec.md, memory.md y session-summary.md como contexto persistente si lo necesitas.',
    `Workspace: ${session.workspace}`,
    `Borrador actual: ${session.draft_spec_path}`,
    `Spec oficial: ${workspacePaths.specPath}`,
    `Memoria: ${workspacePaths.memoryPath}`,
    'Debes responder siempre con un unico objeto JSON valido con esta forma exacta:',
    '{',
    '  "reply": "respuesta corta para Telegram en espanol de Espana",',
    '  "draft_spec": "borrador completo actualizado de spec.md en markdown",',
    '  "ready_to_finalize": false',
    '}',
    'Reglas:',
    '- reply debe ser breve, claro y apto para movil.',
    '- reply debe ocupar como maximo 4 lineas cortas.',
    '- pregunta solo una cosa por turno.',
    '- prioriza opciones A/B/C siempre que sea natural.',
    '- si la persona da mucha informacion, absorbe lo util, actualiza el borrador y pregunta solo por lo mas importante que falte.',
    '- evita pedir detalles no criticos para el MVP.',
    '- manten buenas practicas de seguridad basica, diseno cuidado y despliegue consistente, sin convertir esto en una especificacion excesiva.',
    '- el borrador debe incluir siempre una seccion `## Deployment` o `## Despliegue`.',
    '- deployment debe definir al menos mode, public_service, internal_port y healthcheck_path.',
    '- auth, datos, stack y UX/UI importan, pero con el nivel justo para poder implementar un MVP coherente.',
    `Pendiente de cobertura: ${missing}.`,
    '- ready_to_finalize debe ser true cuando ya haya suficiente para construir y desplegar un MVP razonable.'
  ].join('\n');
}

function buildFinalizeSystemPrompt(session) {
  const workspacePaths = getWorkspacePaths(session.workspace);
  return [
    'Actuas como planner de CodeHive y vas a cerrar la fase de planificacion.',
    'Debes devolver solo el contenido completo final de spec.md en markdown y nada mas.',
    'No devuelvas JSON.',
    'No anadas explicaciones fuera del markdown.',
    'El resultado debe definir un MVP implementable y desplegable, con buenas practicas pero sin exceso de detalle.',
    `Workspace: ${session.workspace}`,
    `Spec oficial: ${workspacePaths.specPath}`,
    `Memoria: ${workspacePaths.memoryPath}`,
    `Resumen de sesion: ${workspacePaths.sessionSummaryPath}`,
    'El spec final debe incluir obligatoriamente la seccion Deployment/Despliegue con mode, public_service, internal_port y healthcheck_path.',
    'Si algun detalle menor falta, decide una opcion razonable y dejala reflejada en el spec final.'
  ].join('\n');
}

function buildPlanResponse(session, reply, draftSpec) {
  const metadata = extractReplyMetadata(reply, session.ready_to_finalize);
  return {
    session_id: session.id,
    workspace: session.workspace,
    status: session.status,
    reply,
    reply_mode: metadata.reply_mode,
    choices: metadata.choices,
    expecting: metadata.expecting,
    can_finish: metadata.can_finish,
    hint: metadata.hint,
    ready_to_finalize: session.ready_to_finalize,
    draft_spec: draftSpec,
    coverage: session.coverage
  };
}

function ensureActiveSession(session) {
  if (session.status !== 'active') {
    const error = new Error('La sesion de planificacion ya no esta activa.');
    error.statusCode = 409;
    error.code = 'plan_session_inactive';
    throw error;
  }
}

async function createPlanSession(workspaceName) {
  getWorkspace(workspaceName);
  await ensureWorkspaceSession(workspaceName);
  await setWorkspaceMode(workspaceName, 'plan');

  const existing = getActivePlanSession(workspaceName);
  if (existing) {
    return existing;
  }

  const { specPath } = getWorkspacePaths(workspaceName);
  const id = `plan_${createJobId()}`;
  const currentSpec = readText(specPath, '').trim();
  const draftSpec = currentSpec && currentSpec !== '# Especificacion del proyecto' ? currentSpec : '';
  const coverage = detectCoverage(draftSpec);
  const session = {
    id,
    workspace: workspaceName,
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    draft_spec_path: planningDraftPath(workspaceName, id),
    log_path: planningLogPath(workspaceName, id),
    committed_spec_path: null,
    committed_at: null,
    last_response: null,
    ready_to_finalize: false,
    coverage,
    messages: []
  };

  writeText(session.draft_spec_path, draftSpec ? `${draftSpec.trim()}\n` : '');
  savePlanSession(session);
  saveWorkspaceSessionState(workspaceName, {
    mode: 'plan',
    planning: {
      active: true,
      session_id: session.id,
      ready_to_finalize: false,
      coverage,
      draft_spec_path: session.draft_spec_path,
      last_reply: null,
      last_message_at: new Date().toISOString()
    }
  });
  appendWorkspaceEvent(workspaceName, {
    type: 'plan_started',
    planning_session_id: session.id
  });
  return session;
}

async function sendPlanMessage(workspaceName, userMessage) {
  if (typeof userMessage !== 'string' || userMessage.trim() === '') {
    const error = new Error('El mensaje de planificacion es obligatorio.');
    error.statusCode = 400;
    error.code = 'invalid_plan_message';
    throw error;
  }

  const session = getActivePlanSession(workspaceName);
  if (!session) {
    const error = new Error('No hay una sesion de planificacion activa.');
    error.statusCode = 409;
    error.code = 'plan_session_missing';
    throw error;
  }

  ensureActiveSession(session);
  await setWorkspaceMode(workspaceName, 'plan');

  const response = await promptWorkspaceSession(workspaceName, {
    mode: 'plan',
    system: buildPlannerSystemPrompt(session),
    message: userMessage,
    timeoutMs: env.plannerTimeoutMs
  });
  const payload = extractJsonPayload(response.text);
  if (typeof payload.reply !== 'string' || typeof payload.draft_spec !== 'string') {
    throw new Error('La respuesta del planner no tiene el formato esperado.');
  }

  const normalizedReply = normalizeTelegramReply(normalizeQuestionOptions(payload.reply));
  const draftSpec = `${payload.draft_spec.trim()}\n`;
  const coverage = detectCoverage(draftSpec);

  writeText(session.draft_spec_path, draftSpec);
  session.messages.push({ role: 'user', content: userMessage.trim(), at: new Date().toISOString() });
  session.messages.push({ role: 'assistant', content: normalizedReply, at: new Date().toISOString() });
  session.updated_at = new Date().toISOString();
  session.last_response = normalizedReply;
  session.ready_to_finalize = Boolean(payload.ready_to_finalize) || coverage.complete;
  session.coverage = coverage;
  savePlanSession(session);

  appendPlanLog(session, { type: 'user', content: userMessage.trim() });
  appendPlanLog(session, { type: 'assistant', content: response.rawText });
  saveWorkspaceSessionState(workspaceName, {
    mode: 'plan',
    planning: {
      active: true,
      session_id: session.id,
      ready_to_finalize: session.ready_to_finalize,
      coverage,
      draft_spec_path: session.draft_spec_path,
      last_reply: normalizedReply,
      last_message_at: new Date().toISOString()
    }
  });

  return buildPlanResponse(session, normalizedReply, readText(session.draft_spec_path, ''));
}

async function finishPlanSession(workspaceName) {
  const session = getActivePlanSession(workspaceName);
  if (!session) {
    const error = new Error('No hay una sesion de planificacion activa.');
    error.statusCode = 409;
    error.code = 'plan_session_missing';
    throw error;
  }

  ensureActiveSession(session);
  await setWorkspaceMode(workspaceName, 'plan');
  const response = await promptWorkspaceSession(workspaceName, {
    mode: 'plan',
    system: buildFinalizeSystemPrompt(session),
    message: 'Cierra la planificacion y devuelve el spec final completo.',
    timeoutMs: env.plannerTimeoutMs
  });

  const { specPath } = getWorkspacePaths(workspaceName);
  const finalSpec = String(response.text || '').trim();
  if (!finalSpec) {
    throw new Error('La respuesta final del planner ha llegado vacia.');
  }

  writeText(session.draft_spec_path, `${finalSpec}\n`);
  writeText(specPath, `${finalSpec}\n`);

  const finalReply = normalizeTelegramReply(
    'Plan cerrado. He guardado el spec final en `spec.md`.\nYa puedes lanzar `/build` cuando quieras.'
  );
  const coverage = detectCoverage(finalSpec);

  session.messages.push({ role: 'assistant', content: finalReply, at: new Date().toISOString() });
  session.status = 'completed';
  session.updated_at = new Date().toISOString();
  session.last_response = finalReply;
  session.ready_to_finalize = true;
  session.coverage = coverage;
  session.committed_spec_path = specPath;
  session.committed_at = new Date().toISOString();
  savePlanSession(session);
  appendPlanLog(session, { type: 'assistant', content: response.rawText });
  appendWorkspaceEvent(workspaceName, {
    type: 'plan_finished',
    planning_session_id: session.id,
    committed_at: session.committed_at
  });
  saveWorkspaceSessionState(workspaceName, {
    mode: 'idle',
    planning: {
      active: false,
      session_id: session.id,
      ready_to_finalize: true,
      coverage,
      draft_spec_path: session.draft_spec_path,
      last_reply: finalReply,
      last_message_at: new Date().toISOString()
    }
  });

  return {
    session_id: session.id,
    workspace: session.workspace,
    status: session.status,
    reply: finalReply,
    reply_mode: 'text',
    choices: [],
    expecting: 'command',
    can_finish: false,
    hint: 'Puedes usar /build o volver a /plan.',
    spec: readText(specPath, ''),
    committed_at: session.committed_at,
    coverage
  };
}

async function cancelPlanSession(workspaceName) {
  const session = getActivePlanSession(workspaceName);
  if (!session) {
    return null;
  }

  session.status = 'abandoned';
  session.updated_at = new Date().toISOString();
  savePlanSession(session);
  appendWorkspaceEvent(workspaceName, {
    type: 'plan_cancelled',
    planning_session_id: session.id
  });
  saveWorkspaceSessionState(workspaceName, {
    mode: 'idle',
    planning: {
      active: false,
      session_id: session.id,
      ready_to_finalize: false,
      coverage: session.coverage || readWorkspaceSessionState(workspaceName).planning.coverage,
      draft_spec_path: session.draft_spec_path,
      last_reply: session.last_response,
      last_message_at: new Date().toISOString()
    }
  });
  return session;
}

module.exports = {
  createPlanSession,
  getPlanSession,
  getActivePlanSession,
  listPlanningSessions,
  sendPlanMessage,
  finishPlanSession,
  cancelPlanSession
};
