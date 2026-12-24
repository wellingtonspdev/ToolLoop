import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApiApp } from './common/create-api-app';
import { resolveListenHost } from './common/listen-host';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    logger: new ConsoleLogger({
      json: true,
      logLevels: ['log', 'warn', 'error', 'fatal'],
    }),
  });

  configureApiApp(app);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, resolveListenHost(process.env));
}

void bootstrap();
