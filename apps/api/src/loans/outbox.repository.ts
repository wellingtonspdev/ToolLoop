import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  OUTBOX_EVENT_VERSION,
  OutboxEventType,
  type LoanOutboxPayloadV1,
} from '@toolloop/contracts';
import type { DbOutboxEventType, OutboxEvent, Prisma } from '@toolloop/database';

export interface EnqueueOutboxEventInput {
  loanId: string;
  toolId: string;
  type: OutboxEventType;
  occurredAt: Date;
  correlationId: string;
}

function toDbEventType(type: OutboxEventType): DbOutboxEventType {
  switch (type) {
    case OutboxEventType.LOAN_CHECKED_OUT:
      return 'LOAN_CHECKED_OUT';
    case OutboxEventType.LOAN_RETURNED:
      return 'LOAN_RETURNED';
  }
}

@Injectable()
export class OutboxRepository {
  async enqueue(
    tx: Prisma.TransactionClient,
    input: EnqueueOutboxEventInput,
  ): Promise<OutboxEvent> {
    const eventId = randomUUID();
    const payload: LoanOutboxPayloadV1 = {
      eventId,
      loanId: input.loanId,
      toolId: input.toolId,
      type: input.type,
      version: OUTBOX_EVENT_VERSION,
      occurredAt: input.occurredAt.toISOString(),
      correlationId: input.correlationId,
    };

    return tx.outboxEvent.create({
      data: {
        eventId,
        loanId: input.loanId,
        type: toDbEventType(input.type),
        version: OUTBOX_EVENT_VERSION,
        payload: payload as unknown as Prisma.InputJsonValue,
        correlationId: input.correlationId,
        status: 'PENDING',
        attempts: 0,
        availableAt: input.occurredAt,
      },
    });
  }
}
