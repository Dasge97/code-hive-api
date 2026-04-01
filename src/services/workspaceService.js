const path = require('path');
const { execFileSync } = require('child_process');
const { env } = require('../config/env');
const {
  exists,
  ensureDir,
  readJson,
  writeJson,
  writeText,
  listDirectories
} = require('../utils/fs');

function workspacePath(name) {
  return path.join(env.workspacesDir, name);
}

function workspaceMetaPath(name) {
  return path.join(workspacePath(name), 'meta.json');
}

function assertValidWorkspaceName(name) {
  if (!name || !/^[a-zA-Z0-9._-]+$/.test(name)) {
    const error = new Error('El nombre del workspace es invalido.');
    error.statusCode = 400;
    error.code = 'invalid_workspace_name';
    throw error;
  }
}

function createWorkspace(name) {
  assertValidWorkspaceName(name);

  const basePath = workspacePath(name);
  if (exists(basePath)) {
    const error = new Error('El workspace ya existe.');
    error.statusCode = 409;
    error.code = 'workspace_exists';
    throw error;
  }

  ensureDir(basePath);
  ensureDir(path.join(basePath, 'repo'));
  ensureDir(path.join(basePath, 'tasks'));
  ensureDir(path.join(basePath, 'logs'));
  ensureDir(path.join(basePath, 'jobs'));
  ensureDir(path.join(basePath, 'planning'));
  ensureDir(path.join(basePath, 'session'));

  writeText(path.join(basePath, 'spec.md'), '# Especificacion del proyecto\n');
  writeText(path.join(basePath, 'memory.md'), '# Memoria del proyecto\n');
  writeText(path.join(basePath, 'session-summary.md'), '# Session Summary\n\nPendiente de contexto inicial.\n');

  const meta = {
    name,
    path: basePath,
    created_at: new Date().toISOString(),
    status: 'idle',
    current_job_id: null
  };

  writeJson(workspaceMetaPath(name), meta);

  execFileSync('git', ['init'], {
    cwd: path.join(basePath, 'repo'),
    stdio: 'ignore'
  });

  return meta;
}

function getWorkspace(name) {
  const meta = readJson(workspaceMetaPath(name));
  if (!meta) {
    const error = new Error('El workspace solicitado no existe.');
    error.statusCode = 404;
    error.code = 'workspace_not_found';
    throw error;
  }

  const paths = getWorkspacePaths(name);
  const sessionState = readJson(paths.sessionStatePath, null);
  return {
    ...meta,
    session: sessionState
      ? {
          id: sessionState.session_id,
          mode: sessionState.mode,
          status: sessionState.status,
          last_used_at: sessionState.last_used_at
        }
      : null
  };
}

function saveWorkspace(meta) {
  writeJson(workspaceMetaPath(meta.name), meta);
  return meta;
}

function setWorkspaceStatus(name, status, currentJobId = null) {
  const meta = getWorkspace(name);
  meta.status = status;
  meta.current_job_id = currentJobId;
  saveWorkspace(meta);
  return meta;
}

function listWorkspaces() {
  return listDirectories(env.workspacesDir).map((name) => {
    const meta = readJson(workspaceMetaPath(name));
    const paths = getWorkspacePaths(name);
    const sessionState = readJson(paths.sessionStatePath, null);
    return (
      {
        ...(meta || {
          name,
          path: workspacePath(name),
          created_at: null,
          status: 'idle',
          current_job_id: null
        }),
        session: sessionState
          ? {
              id: sessionState.session_id,
              mode: sessionState.mode,
              status: sessionState.status,
              last_used_at: sessionState.last_used_at
            }
          : null
      }
    );
  });
}

function getWorkspacePaths(name) {
  const basePath = workspacePath(name);
  return {
    basePath,
    specPath: path.join(basePath, 'spec.md'),
    memoryPath: path.join(basePath, 'memory.md'),
    repoPath: path.join(basePath, 'repo'),
    tasksPath: path.join(basePath, 'tasks'),
    logsPath: path.join(basePath, 'logs'),
    jobsPath: path.join(basePath, 'jobs'),
    planningPath: path.join(basePath, 'planning'),
    sessionPath: path.join(basePath, 'session'),
    sessionStatePath: path.join(basePath, 'session', 'state.json'),
    sessionEventsPath: path.join(basePath, 'session', 'events.jsonl'),
    sessionSummaryPath: path.join(basePath, 'session-summary.md'),
    metaPath: workspaceMetaPath(name)
  };
}

module.exports = {
  createWorkspace,
  getWorkspace,
  saveWorkspace,
  setWorkspaceStatus,
  listWorkspaces,
  getWorkspacePaths
};
