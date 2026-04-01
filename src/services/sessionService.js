const fs = require('fs');
const { env } = require('../config/env');
const { readJson, writeJson, readText, writeText, ensureDir } = require('../utils/fs');
const { getWorkspace, getWorkspacePaths } = require('./workspaceService');

let runtimePromise = null;

function defaultState(workspaceName, sessionId = null) {
  return {
    workspace: workspaceName,
    session_id: sessionId,
    mode: 'idle',
    status: sessionId ? 'ready' : 'missing',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    last_used_at: null,
    last_error: null,
    planning: {
      active: false,
      session_id: null,
      ready_to_finalize: false,
      coverage: {
        complete: false,
        score: 0,
        covered: [],
        missing: ['idea', 'scope', 'interface', 'auth', 'data', 'stack', 'ux_ui', 'deployment']
      },
      draft_spec_path: null,
      last_reply: null,
      last_message_at: null
    },
    build: {
      last_job_id: null,
      last_job_type: null,
      last_result_summary: null,
      last_completed_at: null
    }
  };
}

function readWorkspaceSessionState(workspaceName) {
  const { sessionStatePath } = getWorkspacePaths(workspaceName);
  return readJson(sessionStatePath, defaultState(workspaceName));
}

function buildSummaryContent(state) {
  const planningCovered = state.planning.coverage.covered.length > 0
    ? state.planning.coverage.covered.join(', ')
    : 'ninguno';
  const planningMissing = state.planning.coverage.missing.length > 0
    ? state.planning.coverage.missing.join(', ')
    : 'ninguno';

  return [
    '# Session Summary',
    '',
    `- Workspace: ${state.workspace}`,
    `- OpenCode session: ${state.session_id || 'sin crear'}`,
    `- Modo actual: ${state.mode}`,
    `- Estado: ${state.status}`,
    `- Ultimo uso: ${state.last_used_at || 'sin uso todavia'}`,
    '',
    '## Planning',
    '',
    `- Activo: ${state.planning.active ? 'si' : 'no'}`,
    `- Cobertura: ${state.planning.coverage.score}/8`,
    `- Cubierto: ${planningCovered}`,
    `- Pendiente: ${planningMissing}`,
    `- Ultima respuesta: ${state.planning.last_reply || 'sin respuestas'}`,
    '',
    '## Build',
    '',
    `- Ultimo job: ${state.build.last_job_id || 'ninguno'}`,
    `- Tipo: ${state.build.last_job_type || 'n/a'}`,
    `- Resultado: ${state.build.last_result_summary || 'sin ejecuciones'}`,
    '',
    '## Contexto persistente',
    '',
    '- Usa `spec.md` como contrato del proyecto.',
    '- Usa `memory.md` para conocimiento duradero.',
    '- Usa este resumen para compactacion o rehidratacion.',
    ''
  ].join('\n');
}

function saveWorkspaceSessionState(workspaceName, nextState) {
  const { sessionStatePath, sessionSummaryPath, sessionPath } = getWorkspacePaths(workspaceName);
  ensureDir(sessionPath);
  const current = readJson(sessionStatePath, defaultState(workspaceName));
  const merged = {
    ...current,
    ...nextState,
    planning: {
      ...current.planning,
      ...(nextState.planning || {})
    },
    build: {
      ...current.build,
      ...(nextState.build || {})
    },
    updated_at: new Date().toISOString()
  };

  writeJson(sessionStatePath, merged);
  writeText(sessionSummaryPath, buildSummaryContent(merged));
  return merged;
}

function appendWorkspaceEvent(workspaceName, event) {
  const { sessionEventsPath, sessionPath } = getWorkspacePaths(workspaceName);
  ensureDir(sessionPath);
  fs.appendFileSync(sessionEventsPath, `${JSON.stringify({
    at: new Date().toISOString(),
    ...event
  })}\n`, 'utf8');
}

async function loadSdk() {
  return import(env.opencodeSdkEntrypoint);
}

async function getRuntime() {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const sdk = await loadSdk();
      return sdk.createOpencode({
        hostname: env.opencodeServerHost,
        port: env.opencodeServerPort,
        timeout: 15000
      });
    })();
  }

  return runtimePromise;
}

async function closeRuntime() {
  if (!runtimePromise) {
    return;
  }

  try {
    const runtime = await runtimePromise;
    runtime.server.close();
  } finally {
    runtimePromise = null;
  }
}

function normalizeSessionRecord(record) {
  return record && record.data ? record.data : record;
}

async function ensureWorkspaceSession(workspaceName) {
  getWorkspace(workspaceName);
  const { basePath } = getWorkspacePaths(workspaceName);
  const runtime = await getRuntime();
  const state = readWorkspaceSessionState(workspaceName);

  if (state.session_id) {
    try {
      const existing = normalizeSessionRecord(await runtime.client.session.get({
        sessionID: state.session_id,
        directory: basePath
      }));
      return saveWorkspaceSessionState(workspaceName, {
        session_id: existing.id,
        status: 'ready',
        last_error: null
      });
    } catch (error) {
      appendWorkspaceEvent(workspaceName, {
        type: 'session_missing',
        session_id: state.session_id,
        message: error.message
      });
    }
  }

  const created = normalizeSessionRecord(await runtime.client.session.create({
    directory: basePath,
    title: `workspace:${workspaceName}`
  }));

  appendWorkspaceEvent(workspaceName, {
    type: 'session_created',
    session_id: created.id
  });

  return saveWorkspaceSessionState(workspaceName, {
    ...defaultState(workspaceName, created.id),
    session_id: created.id,
    status: 'ready',
    last_error: null
  });
}

async function setWorkspaceMode(workspaceName, mode) {
  const state = await ensureWorkspaceSession(workspaceName);
  return saveWorkspaceSessionState(workspaceName, {
    ...state,
    mode,
    status: 'ready',
    last_used_at: new Date().toISOString()
  });
}

function extractAssistantText(message) {
  if (!message || !Array.isArray(message.parts)) {
    return '';
  }

  return message.parts
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function isAssistantComplete(message) {
  return Boolean(message && message.info && message.info.time && message.info.time.completed);
}

function findPromptResult(messages, previousLastMessageId) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return null;
  }

  let startIndex = 0;
  if (previousLastMessageId) {
    const previousIndex = messages.findIndex((message) => message.info && message.info.id === previousLastMessageId);
    if (previousIndex >= 0) {
      startIndex = previousIndex + 1;
    }
  }

  const newMessages = messages.slice(startIndex);
  const userMessage = newMessages.find((message) => message.info && message.info.role === 'user');
  if (!userMessage) {
    return null;
  }

  const assistantMessages = newMessages.filter((message) => (
    message.info
    && message.info.role === 'assistant'
    && message.info.parentID === userMessage.info.id
  ));

  for (let index = assistantMessages.length - 1; index >= 0; index -= 1) {
    const assistantMessage = assistantMessages[index];
    const text = extractAssistantText(assistantMessage);
    if (text && isAssistantComplete(assistantMessage)) {
      return {
        userMessage,
        assistantMessage,
        text
      };
    }
  }

  return null;
}

async function promptWorkspaceSession(workspaceName, options) {
  const {
    mode = 'build',
    message,
    system,
    timeoutMs,
    pollIntervalMs = 1500,
    completionCheck = null
  } = options;

  if (typeof message !== 'string' || message.trim() === '') {
    throw new Error('El mensaje para la sesion es obligatorio.');
  }

  const state = await setWorkspaceMode(workspaceName, mode);
  const { basePath } = getWorkspacePaths(workspaceName);
  const runtime = await getRuntime();
  const beforeMessages = normalizeSessionRecord(await runtime.client.session.messages({
    sessionID: state.session_id,
    directory: basePath,
    limit: 100
  }));
  const previousLastMessageId = beforeMessages.length > 0
    ? beforeMessages[beforeMessages.length - 1].info.id
    : null;

  appendWorkspaceEvent(workspaceName, {
    type: 'prompt_sent',
    mode,
    session_id: state.session_id,
    message: message.trim().slice(0, 500)
  });

  await runtime.client.session.promptAsync({
    sessionID: state.session_id,
    directory: basePath,
    system,
    parts: [
      {
        type: 'text',
        text: message.trim()
      }
    ]
  });

  const startedAt = Date.now();
  const deadline = startedAt + (timeoutMs || env.jobTimeoutMs);

  while (Date.now() <= deadline) {
    const messages = normalizeSessionRecord(await runtime.client.session.messages({
      sessionID: state.session_id,
      directory: basePath,
      limit: 100
    }));
    const result = findPromptResult(messages, previousLastMessageId);
    if (result) {
      const text = result.text || 'La sesion ha respondido sin texto.';
      appendWorkspaceEvent(workspaceName, {
        type: 'prompt_completed',
        mode,
        session_id: state.session_id,
        assistant_message_id: result.assistantMessage.info.id,
        text: text.slice(0, 1000)
      });
      saveWorkspaceSessionState(workspaceName, {
        mode,
        last_used_at: new Date().toISOString(),
        status: 'ready',
        last_error: null
      });
      return {
        state: readWorkspaceSessionState(workspaceName),
        userMessage: result.userMessage,
        assistantMessage: result.assistantMessage,
        text,
        rawText: text
      };
    }

    if (typeof completionCheck === 'function') {
      const completionResult = await completionCheck();
      if (completionResult) {
        appendWorkspaceEvent(workspaceName, {
          type: 'prompt_completed_via_artifact',
          mode,
          session_id: state.session_id,
          text: String(completionResult.text || '').slice(0, 1000)
        });
        saveWorkspaceSessionState(workspaceName, {
          mode,
          last_used_at: new Date().toISOString(),
          status: 'ready',
          last_error: null
        });
        return {
          state: readWorkspaceSessionState(workspaceName),
          userMessage: null,
          assistantMessage: null,
          text: completionResult.text || 'La sesion ha terminado por artefacto.',
          rawText: completionResult.rawText || completionResult.text || 'La sesion ha terminado por artefacto.'
        };
      }
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  saveWorkspaceSessionState(workspaceName, {
    status: 'error',
    last_error: 'timeout'
  });
  throw new Error('La sesion persistente de OpenCode no ha respondido a tiempo.');
}

module.exports = {
  ensureWorkspaceSession,
  setWorkspaceMode,
  readWorkspaceSessionState,
  saveWorkspaceSessionState,
  appendWorkspaceEvent,
  promptWorkspaceSession,
  extractAssistantText,
  closeRuntime,
  defaultState
};
