const express = require('express');
const { appendAudit } = require('../services/auditService');
const {
  createWorkspace,
  listWorkspaces,
  getWorkspace
} = require('../services/workspaceService');
const { getSpec, updateSpec } = require('../services/specService');
const { createJob, listWorkspaceJobs } = require('../services/jobService');
const { readText } = require('../utils/fs');
const {
  createPlanSession,
  getActivePlanSession,
  sendPlanMessage,
  finishPlanSession,
  cancelPlanSession
} = require('../services/planningService');
const { ensureWorkspaceSession, readWorkspaceSessionState } = require('../services/sessionService');
const { startJobInBackground } = require('../runners/opencodeRunner');

const router = express.Router();

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

router.get('/workspaces', (req, res) => {
  res.json({ workspaces: listWorkspaces() });
});

router.post('/workspace/create', asyncRoute(async (req, res) => {
  const { name } = req.body || {};
  const workspace = createWorkspace(name);
  const session = await ensureWorkspaceSession(name);
  appendAudit({ action: 'workspace_create', workspace: name, ip: req.ip });
  res.status(201).json({
    status: 'created',
    workspace: workspace.name,
    session: {
      id: session.session_id,
      mode: session.mode,
      status: session.status
    }
  });
}));

router.get('/workspace/:name', (req, res) => {
  res.json(getWorkspace(req.params.name));
});

router.get('/workspace/:name/spec', (req, res) => {
  res.json({
    workspace: req.params.name,
    spec: getSpec(req.params.name)
  });
});

router.post('/workspace/:name/spec', (req, res) => {
  updateSpec(req.params.name, req.body ? req.body.spec : undefined);
  appendAudit({ action: 'spec_update', workspace: req.params.name, ip: req.ip });
  res.json({ status: 'updated', workspace: req.params.name });
});

router.post('/workspace/:name/plan/start', asyncRoute(async (req, res) => {
  const session = await createPlanSession(req.params.name);
  appendAudit({ action: 'plan_start', workspace: req.params.name, plan_session_id: session.id, ip: req.ip });
  res.status(201).json({
    status: session.status,
    workspace: session.workspace,
    session_id: session.id,
    reply_mode: 'text',
    choices: [],
    expecting: 'message',
    can_finish: false,
    hint: 'Escribe tu idea inicial o responde a la siguiente pregunta del planner.',
    draft_spec: readText(session.draft_spec_path, ''),
    last_response: session.last_response,
    ready_to_finalize: session.ready_to_finalize,
    coverage: session.coverage,
    session_state: readWorkspaceSessionState(req.params.name)
  });
}));

router.get('/workspace/:name/plan/active', (req, res) => {
  const session = getActivePlanSession(req.params.name);
  if (!session) {
    return res.json({
      workspace: req.params.name,
      session: null
    });
  }

  return res.json({
    workspace: req.params.name,
    session: {
      id: session.id,
      status: session.status,
      created_at: session.created_at,
      updated_at: session.updated_at,
      last_response: session.last_response,
      reply_mode: session.last_response ? 'text' : 'text',
      choices: [],
      expecting: 'message',
      can_finish: session.ready_to_finalize,
      hint: session.ready_to_finalize ? 'Si quieres cerrar el spec, usa /done.' : 'Sigue respondiendo al planner o usa /done cuando este listo.',
      ready_to_finalize: session.ready_to_finalize,
      draft_spec: readText(session.draft_spec_path, ''),
      coverage: session.coverage
    }
  });
});

router.post('/workspace/:name/plan/message', asyncRoute(async (req, res) => {
  const result = await sendPlanMessage(req.params.name, req.body ? req.body.message : undefined);
  appendAudit({ action: 'plan_message', workspace: req.params.name, plan_session_id: result.session_id, ip: req.ip });
  res.json(result);
}));

router.post('/workspace/:name/plan/finish', asyncRoute(async (req, res) => {
  const result = await finishPlanSession(req.params.name);
  appendAudit({ action: 'plan_finish', workspace: req.params.name, plan_session_id: result.session_id, ip: req.ip });
  res.json(result);
}));

router.post('/workspace/:name/plan/cancel', asyncRoute(async (req, res) => {
  const session = await cancelPlanSession(req.params.name);
  appendAudit({ action: 'plan_cancel', workspace: req.params.name, plan_session_id: session ? session.id : null, ip: req.ip });
  res.json({
    workspace: req.params.name,
    cancelled: Boolean(session),
    session_id: session ? session.id : null
  });
}));

router.post('/workspace/:name/add', (req, res, next) => {
  try {
    const activePlan = getActivePlanSession(req.params.name);
    if (activePlan) {
      return res.status(409).json({
        error: 'plan_session_active',
        message: 'Hay una sesion de planificacion activa. Cierrala con /done o cancelala antes de anadir tareas.',
        session_id: activePlan.id
      });
    }

    const { instruction } = req.body || {};
    if (typeof instruction !== 'string' || instruction.trim() === '') {
      const error = new Error('El campo instruction es obligatorio.');
      error.statusCode = 400;
      error.code = 'invalid_instruction';
      throw error;
    }

    const job = createJob(
      req.params.name,
      'add_task',
      { instruction: instruction.trim() },
      req.header('Idempotency-Key')
    );

    if (job.status === 'queued') {
      startJobInBackground(job.id);
      appendAudit({ action: 'job_create', job_id: job.id, workspace: req.params.name, type: 'add_task', ip: req.ip });
    }

    return res.status(202).json({
      status: 'accepted',
      job_id: job.id,
      workspace: job.workspace,
      job_type: job.type
    });
  } catch (error) {
    if (error.code === 'workspace_busy') {
      return res.status(409).json({
        error: error.code,
        message: error.message,
        job_id: error.details.job_id
      });
    }

    return next(error);
  }
});

router.post('/workspace/:name/run', (req, res, next) => {
  try {
    const activePlan = getActivePlanSession(req.params.name);
    if (activePlan) {
      return res.status(409).json({
        error: 'plan_session_active',
        message: 'Hay una sesion de planificacion activa. Cierrala con /done o cancelala antes de ejecutar el builder.',
        session_id: activePlan.id
      });
    }

    const job = createJob(req.params.name, 'run_builder', {}, req.header('Idempotency-Key'));

    if (job.status === 'queued') {
      startJobInBackground(job.id);
      appendAudit({ action: 'job_create', job_id: job.id, workspace: req.params.name, type: 'run_builder', ip: req.ip });
    }

    return res.status(202).json({
      status: 'accepted',
      job_id: job.id,
      workspace: job.workspace,
      job_type: job.type
    });
  } catch (error) {
    if (error.code === 'workspace_busy') {
      return res.status(409).json({
        error: error.code,
        message: error.message,
        job_id: error.details.job_id
      });
    }

    return next(error);
  }
});

router.get('/workspace/:name/jobs', (req, res) => {
  res.json({
    workspace: req.params.name,
    jobs: listWorkspaceJobs(req.params.name)
  });
});

module.exports = router;
