const { readText, writeText } = require('../utils/fs');
const { getWorkspacePaths, getWorkspace } = require('./workspaceService');

function getSpec(name) {
  getWorkspace(name);
  const { specPath } = getWorkspacePaths(name);
  return readText(specPath, '');
}

function updateSpec(name, spec) {
  if (typeof spec !== 'string') {
    const error = new Error('El campo spec debe ser una cadena.');
    error.statusCode = 400;
    error.code = 'invalid_spec';
    throw error;
  }

  getWorkspace(name);
  const { specPath } = getWorkspacePaths(name);
  writeText(specPath, spec);
}

module.exports = {
  getSpec,
  updateSpec
};
