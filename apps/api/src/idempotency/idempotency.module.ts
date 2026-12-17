import { Module } from '@nestjs/common';
import { EmptyBodyPipe } from './empty-body.pipe';
import { IdempotencyKeyPipe } from './idempotency-key.pipe';
import { IdempotencyRepository } from './idempotency.repository';
import { TransactionalIdempotencyRunner } from './transactional-idempotency.runner';

@Module({
  providers: [
    IdempotencyKeyPipe,
    EmptyBodyPipe,
    IdempotencyRepository,
    TransactionalIdempotencyRunner,
  ],
  exports: [
    IdempotencyKeyPipe,
    EmptyBodyPipe,
    IdempotencyRepository,
    TransactionalIdempotencyRunner,
  ],
})
export class IdempotencyModule {}
