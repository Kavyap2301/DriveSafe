const env = require('./config/env');
const { connectDB, disconnectDB } = require('./config/db');
const createApp = require('./app');

async function start() {
  try {
    await connectDB();
    console.log(`MongoDB connected: ${env.mongoUri}`);

    const app = createApp();
    const server = app.listen(env.port, env.host, () => {
      console.log(`DriveSafe Pro backend listening on http://${env.host === '0.0.0.0' ? 'localhost' : env.host}:${env.port}`);
      console.log(`Allowed CORS origins: ${env.corsOrigins.join(', ')}`);
      console.log(`Public frontend workspace mode: ${env.allowPublicFrontendAnalysis ? 'ENABLED' : 'STRICT AUTH'}`);
      console.log(`AI assistant mode: ${env.geminiApiKey ? 'Gemini' : env.openaiApiKey ? 'OpenAI' : 'Rule-based fallback'}`);
    });

    const shutdown = async (signal) => {
      console.log(`\nReceived ${signal}. Shutting down gracefully...`);
      server.close(async () => {
        await disconnectDB();
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 10000).unref();
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (err) {
    console.error('Failed to start DriveSafe Pro backend:', err.message);
    process.exit(1);
  }
}

start();
