import { Injectable } from '@nestjs/common';
import { OutboxEventType } from '@toolloop/contracts';
import { Prisma, PrismaService, type DbOutboxEventType } from '@toolloop/database';

export interface ClaimedOutboxEvent {
  eventId: string;
  loanId: string;
  type: OutboxEventType;
  version: number;
  correlationId: string;
  attempts: number;
  leaseToken: string;
  leaseUntil: Date;
}

export type CompleteResult = 'PROCESSED' | 'STALE_LEASE';
export type FailResult = 'RETRIED' | 'DEAD' | 'STALE_LEASE';

interface LockedEventRow {
  status: string;
  leaseToken: string | null;
  attempts: number;
}

function toDbEventType(type: OutboxEventType): DbOutboxEventType {
  return type === OutboxEventType.LOAN_CHECKED_OUT ? 'LOAN_CHECKED_OUT' : 'LOAN_RETURNED';
}

function sanitizeErrorCode(code: string): string {
  const cleaned = code.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
  return cleaned.length > 0 ? cleaned : 'WORKER_PROCESSING_ERROR';
}

@Injectable()
export class OutboxWorkerRepository {
  constructor(private readonly prisma: PrismaService) {}

  async reapExpiredMaxAttempts(maxAttempts: number, batchSize: number): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ eventId: string }>>`
      WITH dead_candidates AS (
        SELECT event_id
        FROM outbox_events
        WHERE status = 'PROCESSING'
          AND lease_until <= NOW()
          AND attempts >= ${maxAttempts}
        ORDER BY lease_until ASC, event_id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${batchSize}
      )
      UPDATE outbox_events oe
      SET status = 'DEAD',
          lease_token = NULL,
          lease_until = NULL,
          last_error_code = 'LEASE_EXPIRED_MAX_ATTEMPTS',
          updated_at = NOW()
      FROM dead_candidates dc
      WHERE oe.event_id = dc.event_id
      RETURNING oe.event_id AS "eventId"
    `;

    return rows.map((row) => row.eventId);
  }

  async claimBatch(
    maxAttempts: number,
    batchSize: number,
    leaseMs: number,
  ): Promise<ClaimedOutboxEvent[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        eventId: string;
        loanId: string;
        type: string;
        version: number;
        correlationId: string;
        attempts: number;
        leaseToken: string;
        leaseUntil: Date;
      }>
    >`
      WITH claimable AS (
        SELECT event_id
        FROM outbox_events
        WHERE attempts < ${maxAttempts}
          AND (
            (status = 'PENDING' AND available_at <= NOW())
            OR (status = 'PROCESSING' AND lease_until <= NOW())
          )
        ORDER BY available_at ASC, event_id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${batchSize}
      )
      UPDATE outbox_events oe
      SET status = 'PROCESSING',
          attempts = oe.attempts + 1,
          lease_token = gen_random_uuid(),
          lease_until = NOW() + (${leaseMs} * INTERVAL '1 millisecond'),
          updated_at = NOW()
      FROM claimable c
      WHERE oe.event_id = c.event_id
      RETURNING
        oe.event_id AS "eventId",
        oe.loan_id AS "loanId",
        oe.type::text AS "type",
        oe.version AS "version",
        oe.correlation_id AS "correlationId",
        oe.attempts AS "attempts",
        oe.lease_token::text AS "leaseToken",
        oe.lease_until AS "leaseUntil"
    `;

    return rows.map((row) => ({
      ...row,
      type:
        row.type === OutboxEventType.LOAN_CHECKED_OUT
          ? OutboxEventType.LOAN_CHECKED_OUT
          : OutboxEventType.LOAN_RETURNED,
    }));
  }

  async completeWithFencing(event: ClaimedOutboxEvent): Promise<CompleteResult> {
    return this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<LockedEventRow[]>`
          SELECT status::text AS "status", lease_token::text AS "leaseToken", attempts
          FROM outbox_events
          WHERE event_id = ${event.eventId}::uuid
          FOR UPDATE
        `;

        const current = locked[0];
        if (
          !current ||
          current.status !== 'PROCESSING' ||
          current.leaseToken !== event.leaseToken
        ) {
          return 'STALE_LEASE';
        }

        await tx.eventReceipt.create({
          data: {
            eventId: event.eventId,
            loanId: event.loanId,
            type: toDbEventType(event.type),
          },
        });

        await tx.outboxEvent.update({
          where: { eventId: event.eventId },
          data: {
            status: 'PROCESSED',
            leaseToken: null,
            leaseUntil: null,
            lastErrorCode: null,
          },
        });

        return 'PROCESSED';
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 5000,
        timeout: 10000,
      },
    );
  }

  async failWithFencing(
    event: ClaimedOutboxEvent,
    rawErrorCode: string,
    maxAttempts: number,
    backoffMs: number[],
  ): Promise<FailResult> {
    const errorCode = sanitizeErrorCode(rawErrorCode);

    return this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<LockedEventRow[]>`
          SELECT status::text AS "status", lease_token::text AS "leaseToken", attempts
          FROM outbox_events
          WHERE event_id = ${event.eventId}::uuid
          FOR UPDATE
        `;

        const current = locked[0];
        if (
          !current ||
          current.status !== 'PROCESSING' ||
          current.leaseToken !== event.leaseToken
        ) {
          return 'STALE_LEASE';
        }

        if (current.attempts >= maxAttempts) {
          await tx.outboxEvent.update({
            where: { eventId: event.eventId },
            data: {
              status: 'DEAD',
              leaseToken: null,
              leaseUntil: null,
              lastErrorCode: errorCode,
            },
          });
          return 'DEAD';
        }

        const backoffIndex = Math.max(0, Math.min(current.attempts - 1, backoffMs.length - 1));
        const delayMs = backoffMs[backoffIndex] ?? 2000;
        const nextAvailableAt = new Date(Date.now() + delayMs);

        await tx.outboxEvent.update({
          where: { eventId: event.eventId },
          data: {
            status: 'PENDING',
            availableAt: nextAvailableAt,
            leaseToken: null,
            leaseUntil: null,
            lastErrorCode: errorCode,
          },
        });

        return 'RETRIED';
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 5000,
        timeout: 10000,
      },
    );
  }
}
