const crypto = require('crypto');

function createJobId() {
  return `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

module.exports = {
  createJobId
};
