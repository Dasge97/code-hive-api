const { env } = require('../config/env');

module.exports = function auth(req, res, next) {
  const authHeader = req.header('Authorization');

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'unauthorized',
      message: 'Falta la cabecera Authorization con un bearer token valido.'
    });
  }

  const token = authHeader.slice('Bearer '.length).trim();

  if (token !== env.apiKey) {
    return res.status(401).json({
      error: 'unauthorized',
      message: 'La API key es invalida.'
    });
  }

  return next();
};
