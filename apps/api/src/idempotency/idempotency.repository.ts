import { Injectable } from '@nestjs/common';
import type { IdempotencyRecord, Prisma } from '@toolloop/database';

export interface SaveIdempotencyRecordInput {
  actorId: string;
  key: string;
  fingerprint: string;
  httpStatus: number;
  responseHeaders: Record<string, string>;
  responseBody: unknown;
}

@Injectable()
export class IdempotencyRepository {
  async find(
    tx: Prisma.TransactionClient,
    actorId: string,
    key: string,
  ): Promise<IdempotencyRecord | null> {
    return tx.idempotencyRecord.findUnique({
      where: {
        actorId_key: {
          actorId,
          key,
        },
      },
    });
  }

  async save(
    tx: Prisma.TransactionClient,
    input: SaveIdempotencyRecordInput,
  ): Promise<IdempotencyRecord> {
    return tx.idempotencyRecord.create({
      data: {
        actorId: input.actorId,
        key: input.key,
        fingerprint: input.fingerprint,
        httpStatus: input.httpStatus,
        responseHeaders: input.responseHeaders as Prisma.InputJsonValue,
        responseBody: input.responseBody as Prisma.InputJsonValue,
      },
    });
  }
}
