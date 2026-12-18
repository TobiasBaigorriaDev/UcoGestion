import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module.js';
import { configureApi } from './configure-api.js';
import { createJsonLogger, PinoNestLogger } from './core/observability/logger.js';
import { startOtlpTracing } from './core/observability/tracing.js';
import { createShutdown } from './graceful-shutdown.js';

const bootstrap = async (): Promise<void> => {
  const stopTracing = startOtlpTracing();
  const logger = createJsonLogger({ component: 'api' });
  const app = configureApi(await NestFactory.create(AppModule, { logger: new PinoNestLogger(logger) }), {
    logger,
  });
  const shutdown = createShutdown({ closeApp: () => app.close(), exit: (code) => process.exit(code), logger, stopTracing, timeoutMs: 15_000 });
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
  await app.listen(process.env.PORT ?? 3000);
};

void bootstrap();
