import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService, SEED_TOOL_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { LeaseReaperService } from '@toolloop/worker/lease-reaper.service';
import { OutboxPollerService } from '@toolloop/worker/outbox-poller.service';
import { OutboxWorkerRepository } from '@toolloop/worker/outbox-worker.repository';
import { ReceiptProcessor } from '@toolloop/worker/receipt.processor';
import { WORKER_CONFIG } from '@toolloop/worker/worker.config';
import { WorkerModule } from '@toolloop/worker/worker.module';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('A7: Expired lease recovery, stale fencing token rejection, and DEAD-letter exhaustion', () => {
  let apiApp: INestApplication;
  let prisma: PrismaService;
  const tokens = getDemoTokens();

  beforeAll(async () => {
    const apiModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    apiApp = apiModule.createNestApplication({ logger: false });
    configureApiApp(apiApp);
    await apiApp.init();
    prisma = apiApp.get(PrismaService);
  });

  beforeEach(async () => {
    await resetMutableTables(prisma);
  });

  afterAll(async () => {
    await apiApp.close();
  });

  async function createCheckedOutEvent(): Promise<{ loanId: string; eventId: string }> {
    const created = await request(apiApp.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', `a7-res-${Date.now()}-${Math.random()}`)
      .send({ toolId: SEED_TOOL_IDS.PAR_001 })
      .expect(201);
    const loanId: string = created.body.id;

    await request(apiApp.getHttpServer())
      .post(`/v1/loans/${loanId}/pickup`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', `a7-pick-${Date.now()}-${Math.random()}`)
      .expect(200);

    const outbox = await prisma.outboxEvent.findFirstOrThrow({ where: { loanId } });
    return { loanId, eventId: outbox.eventId };
  }

  it('recovers expired lease with Worker 2 while stale Worker 1 token has zero effect on success or failure', async () => {
    const { eventId } = await createCheckedOutEvent();

    let releaseStalledWorker1!: () => void;
    const worker1Started = new Promise<void>((resolve) => {
      // resolved inside processor
      void resolve;
    });
    void worker1Started;

    let markWorker1Inside!: () => void;
    const worker1InsidePromise = new Promise<void>((resolve) => {
      markWorker1Inside = resolve;
    });
    const worker1HoldPromise = new Promise<void>((resolve) => {
      releaseStalledWorker1 = resolve;
    });

    const stalledProcessor: Pick<ReceiptProcessor, 'process'> = {
      process: async () => {
        markWorker1Inside();
        await worker1HoldPromise;
      },
    };

    const w1Module = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WORKER_CONFIG)
      .useValue({
        autoStart: false,
        pollIntervalMs: 50,
        batchSize: 10,
        leaseMs: 250,
        maxAttempts: 4,
        backoffMs: [30, 50, 80],
      })
      .overrideProvider(ReceiptProcessor)
      .useValue(stalledProcessor)
      .compile();

    const w2Module = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WORKER_CONFIG)
      .useValue({
        autoStart: false,
        pollIntervalMs: 50,
        batchSize: 10,
        leaseMs: 5000,
        maxAttempts: 4,
        backoffMs: [30, 50, 80],
      })
      .compile();

    const w1Ctx: INestApplicationContext = w1Module;
    const w2Ctx: INestApplicationContext = w2Module;
    await w1Ctx.init();
    await w2Ctx.init();

    try {
      const poller1 = w1Ctx.get(OutboxPollerService);
      const poller2 = w2Ctx.get(OutboxPollerService);

      // Worker 1 claims the event and stalls past its 250ms lease
      const w1CyclePromise = poller1.runSingleCycle();
      await worker1InsidePromise;

      const claimedByW1 = await prisma.outboxEvent.findUniqueOrThrow({ where: { eventId } });
      expect(claimedByW1.status).toBe('PROCESSING');
      expect(claimedByW1.attempts).toBe(1);
      const staleToken = claimedByW1.leaseToken;
      expect(staleToken).toEqual(expect.any(String));

      // Wait for lease to expire, then Worker 2 claims and completes it
      await sleep(320);
      await poller2.runSingleCycle();

      const afterW2 = await prisma.outboxEvent.findUniqueOrThrow({ where: { eventId } });
      expect(afterW2.status).toBe('PROCESSED');
      expect(afterW2.attempts).toBe(2);

      // Wake stalled Worker 1 — its completion attempt with stale token must be ignored
      releaseStalledWorker1();
      await w1CyclePromise;

      const finalEvent = await prisma.outboxEvent.findUniqueOrThrow({ where: { eventId } });
      expect(finalEvent.status).toBe('PROCESSED');
      expect(await prisma.eventReceipt.count({ where: { eventId } })).toBe(1);

      // Also verify stale token on failWithFencing cannot overwrite PROCESSED
      const repo2 = w2Ctx.get(OutboxWorkerRepository);
      const staleFailResult = await repo2.failWithFencing(
        {
          eventId,
          loanId: finalEvent.loanId,
          type: 'loan.checked_out',
          version: 1,
          correlationId: finalEvent.correlationId,
          attempts: 1,
          leaseToken: staleToken as string,
          leaseUntil: new Date(),
        },
        'LATE_TIMEOUT',
        4,
        [30, 50, 80],
      );
      expect(staleFailResult).toBe('STALE_LEASE');
      expect((await prisma.outboxEvent.findUniqueOrThrow({ where: { eventId } })).status).toBe(
        'PROCESSED',
      );
    } finally {
      await w1Ctx.close();
      await w2Ctx.close();
    }
  });

  it('transitions events to DEAD after exhausting maxAttempts and reaps crashed final-attempt expired leases', async () => {
    const { eventId: eventExhaustedId } = await createCheckedOutEvent();

    const alwaysFailProcessor: Pick<ReceiptProcessor, 'process'> = {
      process: async () => {
        const err = new Error('Persistent downstream fault') as Error & { code: string };
        err.code = 'PERSISTENT_FAILURE';
        throw err;
      },
    };

    const workerModule = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WORKER_CONFIG)
      .useValue({
        autoStart: false,
        pollIntervalMs: 50,
        batchSize: 10,
        leaseMs: 150,
        maxAttempts: 4,
        backoffMs: [20, 20, 20],
      })
      .overrideProvider(ReceiptProcessor)
      .useValue(alwaysFailProcessor)
      .compile();

    const workerCtx = workerModule;
    await workerCtx.init();

    try {
      const poller = workerCtx.get(OutboxPollerService);
      const reaper = workerCtx.get(LeaseReaperService);

      for (let attempt = 1; attempt <= 4; attempt += 1) {
        await poller.runSingleCycle();
        if (attempt < 4) {
          await sleep(40);
        }
      }

      const deadEvent = await prisma.outboxEvent.findUniqueOrThrow({
        where: { eventId: eventExhaustedId },
      });
      expect(deadEvent.status).toBe('DEAD');
      expect(deadEvent.attempts).toBe(4);
      expect(deadEvent.lastErrorCode).toBe('PERSISTENT_FAILURE');
      expect(await prisma.eventReceipt.count({ where: { eventId: eventExhaustedId } })).toBe(0);

      // Now simulate crash on the 4th attempt (status=PROCESSING, attempts=4, lease_until in the past)
      await prisma.outboxEvent.update({
        where: { eventId: eventExhaustedId },
        data: {
          status: 'PROCESSING',
          attempts: 4,
          leaseUntil: new Date(Date.now() - 1000),
          leaseToken: '11111111-1111-4111-8111-111111111111',
          lastErrorCode: null,
        },
      });

      const reapedCount = await reaper.reapExpiredMaxAttempts();
      expect(reapedCount).toBe(1);

      const reapedEvent = await prisma.outboxEvent.findUniqueOrThrow({
        where: { eventId: eventExhaustedId },
      });
      expect(reapedEvent.status).toBe('DEAD');
      expect(reapedEvent.leaseToken).toBeNull();
      expect(reapedEvent.lastErrorCode).toBe('LEASE_EXPIRED_MAX_ATTEMPTS');

      const summaryRes = await request(apiApp.getHttpServer())
        .get('/v1/admin/jobs/summary')
        .set(authHeader(tokens.operator))
        .expect(200);

      expect(summaryRes.body).toEqual({
        counts: {
          PENDING: 0,
          PROCESSING: 0,
          PROCESSED: 0,
          DEAD: 1,
        },
      });
      expect(JSON.stringify(summaryRes.body)).not.toContain('payload');
    } finally {
      await workerCtx.close();
    }
  });
});
