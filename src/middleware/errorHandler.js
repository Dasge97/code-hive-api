module.exports = function errorHandler(err, req, res, next) {
  const status = err.statusCode || 500;
  const payload = {
    error: err.code || 'internal_error',
    message: err.message || 'Ha ocurrido un error interno.'
  };

  if (status >= 500) {
    console.error(err);
  }

  res.status(status).json(payload);
};
