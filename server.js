const app = require('./src/app');
const { env, ensureBaseDirectories } = require('./src/config/env');
const { recoverInterruptedJobs } = require('./src/services/jobService');
const { closeRuntime } = require('./src/services/sessionService');

ensureBaseDirectories();
recoverInterruptedJobs();

const server = app.listen(env.port, () => {
  console.log(`CodeHive API escuchando en el puerto ${env.port}`);
});

function shutdown(signal) {
  console.log(`Senal ${signal} recibida. Cerrando CodeHive API...`);
  server.close((error) => {
    if (error) {
      console.error('Error cerrando el servidor HTTP:', error);
      process.exit(1);
    }

    closeRuntime()
      .catch((runtimeError) => {
        console.error('Error cerrando la sesion persistente de OpenCode:', runtimeError);
      })
      .finally(() => {
        process.exit(0);
      });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
