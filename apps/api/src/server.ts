import { parseApiEnv } from '@hooklab/shared';
import { buildApp } from './app.js';

async function start(): Promise<void> {
  const env = parseApiEnv(process.env);
  const app = await buildApp({ env });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down HookLab API');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ port: env.API_PORT, host: env.API_HOST });
    app.log.info(
      { port: env.API_PORT, host: env.API_HOST, replayPolicyMode: env.REPLAY_POLICY_MODE },
      'HookLab API listening',
    );
  } catch (err) {
    app.log.fatal({ err }, 'Failed to start HookLab API');
    process.exit(1);
  }
}

void start();
