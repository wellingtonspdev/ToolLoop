import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: new ConsoleLogger({
      json: true,
      logLevels: ['log', 'warn', 'error', 'fatal'],
    }),
  });

  app.enableShutdownHooks();
  await app.init();

  // Keep event loop alive until SIGINT/SIGTERM is handled by NestJS shutdown hooks.
  const keepAlive = setInterval(() => undefined, 60_000);
  const clearKeepAlive = (): void => {
    clearInterval(keepAlive);
  };

  process.once('SIGINT', clearKeepAlive);
  process.once('SIGTERM', clearKeepAlive);
}

void bootstrap();
