const path = require('path');
const { createJobId } = require('../utils/ids');
const { readJson, writeJson, writeText, listDirectories, listFiles, readText } = require('../utils/fs');
const { env } = require('../config/env');
const { getWorkspace, getWorkspacePaths, setWorkspaceStatus } = require('./workspaceService');

function jobPath(workspaceName, jobId) {
  return path.join(getWorkspacePaths(workspaceName).jobsPath, `${jobId}.json`);
}

function createJob(workspaceName, type, payload, idempotencyKey) {
  const workspace = getWorkspace(workspaceName);

  if (idempotencyKey) {
    const existing = findJobByIdempotencyKey(workspaceName, idempotencyKey);
    if (existing && isSameLogicalPayload(existing, type, payload)) {
      return existing;
    }
  }

  if (workspace.status === 'running' && workspace.current_job_id) {
    const error = new Error('Ya hay un job en ejecucion para este workspace.');
    error.statusCode = 409;
    error.code = 'workspace_busy';
    error.details = { job_id: workspace.current_job_id };
    throw error;
  }

  const id = createJobId();
  const paths = getWorkspacePaths(workspaceName);
  const job = {
    id,
    workspace: workspaceName,
    type,
    status: 'queued',
    mode: 'build',
    instruction: payload.instruction || null,
    created_at: new Date().toISOString(),
    started_at: null,
    finished_at: null,
    exit_code: null,
    result_summary: null,
    log_path: path.join(paths.logsPath, `${id}.log`),
    idempotency_key: idempotencyKey || null,
    session_id: null
  };

  if (type === 'add_task') {
    const taskFilePath = path.join(paths.tasksPath, `${id}.md`);
    writeText(taskFilePath, `${payload.instruction || ''}\n`);
    job.task_path = taskFilePath;
  }

  saveJob(job);
  return job;
}

function saveJob(job) {
  writeJson(jobPath(job.workspace, job.id), job);
  return job;
}

function getJob(jobId) {
  const allWorkspaces = listDirectories(env.workspacesDir);
  for (const workspaceName of allWorkspaces) {
    const filePath = jobPath(workspaceName, jobId);
    const job = readJson(filePath);
    if (job) {
      return job;
    }
  }

  const error = new Error('El job solicitado no existe.');
  error.statusCode = 404;
  error.code = 'job_not_found';
  throw error;
}

function listWorkspaceJobs(workspaceName) {
  getWorkspace(workspaceName);
  const { jobsPath } = getWorkspacePaths(workspaceName);

  return listFiles(jobsPath)
    .filter((fileName) => fileName.endsWith('.json'))
    .map((fileName) => readJson(path.join(jobsPath, fileName)))
    .filter(Boolean)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function updateJobStatus(jobId, updates) {
  const job = getJob(jobId);
  const nextJob = { ...job, ...updates };
  saveJob(nextJob);
  return nextJob;
}

function markJobRunning(jobId) {
  const job = getJob(jobId);
  setWorkspaceStatus(job.workspace, 'running', job.id);
  return updateJobStatus(jobId, {
    status: 'running',
    started_at: new Date().toISOString()
  });
}

function markJobFinished(jobId, status, exitCode, resultSummary) {
  const job = getJob(jobId);
  setWorkspaceStatus(job.workspace, 'idle', null);
  return updateJobStatus(jobId, {
    status,
    exit_code: exitCode,
    result_summary: resultSummary,
    finished_at: new Date().toISOString()
  });
}

function findJobByIdempotencyKey(workspaceName, idempotencyKey) {
  return listWorkspaceJobs(workspaceName).find(
    (job) => job.idempotency_key && job.idempotency_key === idempotencyKey
  );
}

function isSameLogicalPayload(job, type, payload) {
  if (job.type !== type) {
    return false;
  }

  if (type === 'add_task') {
    return (job.instruction || '') === (payload.instruction || '');
  }

  return true;
}

function getJobResult(jobId) {
  const job = getJob(jobId);
  return {
    id: job.id,
    workspace: job.workspace,
    type: job.type,
    mode: job.mode || 'build',
    session_id: job.session_id || null,
    status: job.status,
    created_at: job.created_at,
    started_at: job.started_at,
    finished_at: job.finished_at,
    exit_code: job.exit_code,
    result_summary: job.result_summary
  };
}

function summarizeLog(logPath, fallback) {
  const content = readText(logPath, '').trim();
  if (!content) {
    return fallback;
  }

  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return fallback;
  }

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index]);
      const text = parsed && parsed.type === 'text' && parsed.part && parsed.part.text;
      if (typeof text === 'string' && text.trim()) {
        return text.trim().slice(0, 500);
      }
    } catch (error) {
      // Ignora lineas no JSON y continua con la heuristica por texto plano.
    }
  }

  const lastLine = lines[lines.length - 1];
  return lastLine.slice(0, 500);
}

function recoverInterruptedJobs() {
  const allWorkspaces = listDirectories(env.workspacesDir);

  for (const workspaceName of allWorkspaces) {
    const jobs = listWorkspaceJobs(workspaceName);
    for (const job of jobs) {
      if (job.status === 'queued' || job.status === 'running') {
        saveJob({
          ...job,
          status: 'failed',
          finished_at: new Date().toISOString(),
          exit_code: null,
          result_summary:
            'El job se interrumpio porque el servicio se reinicio antes de terminar.'
        });
      }
    }

    const workspace = getWorkspace(workspaceName);
    if (workspace.status === 'running' || workspace.current_job_id) {
      setWorkspaceStatus(workspaceName, 'idle', null);
    }
  }
}

module.exports = {
  createJob,
  saveJob,
  getJob,
  listWorkspaceJobs,
  updateJobStatus,
  markJobRunning,
  markJobFinished,
  getJobResult,
  summarizeLog,
  recoverInterruptedJobs
};
