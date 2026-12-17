import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { ValidationError } from 'class-validator';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { ValidationDomainError } from './domain-errors';

function flattenValidationErrors(errors: ValidationError[]): string {
  const messages: string[] = [];
  for (const error of errors) {
    if (error.constraints) {
      messages.push(...Object.values(error.constraints));
    }
    if (error.children && error.children.length > 0) {
      messages.push(flattenValidationErrors(error.children));
    }
  }
  return messages.filter(Boolean).join('; ') || 'Validation failed.';
}

export function configureApiApp(app: INestApplication): INestApplication {
  app.enableShutdownHooks();

  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors: ValidationError[]) =>
        new ValidationDomainError(flattenValidationErrors(errors)),
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());

  const openApiConfig = new DocumentBuilder()
    .setTitle('ToolLoop API')
    .setDescription(
      'Transactional tool-lending API with PostgreSQL partial-index concurrency protection, deterministic HTTP idempotency, and Transactional Outbox.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, openApiConfig));

  return app;
}
