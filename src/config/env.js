const fs = require('fs');
const path = require('path');

function splitCsv(value, fallback = []) {
  if (!value) {
    return fallback;
  }

  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const env = {
  port: Number(process.env.PORT || 3000),
  apiKey: process.env.CODEHIVE_API_KEY || 'secretkey',
  codehiveRoot: process.env.CODEHIVE_ROOT || '/home/codehive/codehive',
  workspacesDir:
    process.env.WORKSPACES_DIR || '/home/codehive/codehive/workspaces/projects',
  logsDir: process.env.LOGS_DIR || '/home/codehive/codehive/logs',
  allowedIps: splitCsv(process.env.ALLOWED_IPS, ['127.0.0.1', '::1']),
  jobTimeoutMs: Number(process.env.JOB_TIMEOUT_MS || 1800000),
  plannerTimeoutMs: Number(process.env.PLANNER_TIMEOUT_MS || 900000),
  opencodeBin: process.env.OPENCODE_BIN || 'opencode',
  opencodeServerHost: process.env.OPENCODE_SERVER_HOST || '127.0.0.1',
  opencodeServerPort: Number(process.env.OPENCODE_SERVER_PORT || 4096),
  opencodeSdkEntrypoint:
    process.env.OPENCODE_SDK_ENTRYPOINT ||
    '/home/codehive/.config/opencode/node_modules/@opencode-ai/sdk/dist/v2/index.js',
  opencodeRunArgs: splitCsv(process.env.OPENCODE_RUN_ARGS),
  opencodeTaskArgs: splitCsv(process.env.OPENCODE_TASK_ARGS)
};

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function ensureBaseDirectories() {
  ensureDir(env.codehiveRoot);
  ensureDir(env.workspacesDir);
  ensureDir(env.logsDir);
}

module.exports = {
  env,
  ensureBaseDirectories,
  ensureDir,
  path
};
