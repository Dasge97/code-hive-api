const { env } = require('../config/env');

function normalizeIp(ip) {
  if (!ip) {
    return '';
  }

  if (ip.startsWith('::ffff:')) {
    return ip.slice('::ffff:'.length);
  }

  return ip;
}

module.exports = function ipAllowlist(req, res, next) {
  const sourceIp = normalizeIp(req.ip || req.socket.remoteAddress || '');

  if (env.allowedIps.includes('*')) {
    return next();
  }

  if (!env.allowedIps.includes(sourceIp)) {
    return res.status(403).json({
      error: 'forbidden',
      message: 'La IP de origen no esta autorizada.',
      ip: sourceIp
    });
  }

  return next();
};
