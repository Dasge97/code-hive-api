const express = require('express');
const healthRoutes = require('./routes/health');
const workspaceRoutes = require('./routes/workspaces');
const jobRoutes = require('./routes/jobs');
const auth = require('./middleware/auth');
const ipAllowlist = require('./middleware/ipAllowlist');
const errorHandler = require('./middleware/errorHandler');

const app = express();

app.set('trust proxy', true);
app.use(express.json({ limit: '1mb' }));

app.use('/health', healthRoutes);
app.use(auth);
app.use(ipAllowlist);
app.use(workspaceRoutes);
app.use(jobRoutes);
app.use((req, res) => {
  res.status(404).json({
    error: 'not_found',
    message: 'La ruta solicitada no existe.'
  });
});
app.use(errorHandler);

module.exports = app;
