import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@toolloop/contracts';
import { Prisma, PrismaService } from '@toolloop/database';
import { ConflictDomainError } from '../common/domain-errors';
import { IdempotencyRepository } from './idempotency.repository';

export interface IdempotentExecutionOutput<T> {
  status: number;
  headers?: Record<string, string>;
  body: T;
}

export interface IdempotentRunResult<T> {
  status: number;
  headers: Record<string, string>;
  body: T;
  replayed: boolean;
}

@Injectable()
export class TransactionalIdempotencyRunner {
  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotencyRepo: IdempotencyRepository,
  ) {}

  async run<T>(input: {
    actorId: string;
    key: string;
    fingerprint: string;
    execute: (tx: Prisma.TransactionClient) => Promise<IdempotentExecutionOutput<T>>;
  }): Promise<IdempotentRunResult<T>> {
    return this.prisma.$transaction(
      async (tx) => {
        const lockScope = `${input.actorId}:${input.key}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockScope}, 0))`;

        const existing = await this.idempotencyRepo.find(tx, input.actorId, input.key);
        if (existing) {
          if (existing.fingerprint !== input.fingerprint) {
            throw new ConflictDomainError(
              ErrorCode.IDEMPOTENCY_KEY_REUSED,
              'Idempotency-Key was already used with a different request.',
            );
          }

          return {
            status: existing.httpStatus,
            headers: (existing.responseHeaders ?? {}) as Record<string, string>,
            body: existing.responseBody as T,
            replayed: true,
          };
        }

        const result = await input.execute(tx);
        const headers = result.headers ?? {};

        await this.idempotencyRepo.save(tx, {
          actorId: input.actorId,
          key: input.key,
          fingerprint: input.fingerprint,
          httpStatus: result.status,
          responseHeaders: headers,
          responseBody: result.body,
        });

        return {
          status: result.status,
          headers,
          body: result.body,
          replayed: false,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 5000,
        timeout: 10000,
      },
    );
  }
}
