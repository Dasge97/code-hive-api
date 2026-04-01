const fs = require('fs');
const path = require('path');
const { env } = require('../config/env');
const { ensureDir } = require('../utils/fs');

const auditFilePath = path.join(env.logsDir, 'audit.log');

function appendAudit(entry) {
  ensureDir(path.dirname(auditFilePath));
  fs.appendFileSync(
    auditFilePath,
    `${JSON.stringify({ timestamp: new Date().toISOString(), ...entry })}\n`,
    'utf8'
  );
}

module.exports = {
  appendAudit
};
