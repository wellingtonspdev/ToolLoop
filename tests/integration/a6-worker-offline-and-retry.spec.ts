import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { OutboxEventType } from '@toolloop/contracts';
import { PrismaService, SEED_TOOL_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { OutboxPollerService } from '@toolloop/worker/outbox-poller.service';
import { ReceiptProcessor } from '@toolloop/worker/receipt.processor';
import { WORKER_CONFIG } from '@toolloop/worker/worker.config';
import { WorkerModule } from '@toolloop/worker/worker.module';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('A6: Worker offline during return, then transient failure and retry with single receipt', () => {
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

  it('returns tool immediately while worker is stopped, then recovers from transient failure producing exactly one receipt', async () => {
    const created = await request(apiApp.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a6-reserve')
      .send({ toolId: SEED_TOOL_IDS.FUR_001 })
      .expect(201);
    const loanId: string = created.body.id;

    await request(apiApp.getHttpServer())
      .post(`/v1/loans/${loanId}/pickup`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a6-pickup')
      .expect(200);

    // Worker is NOT running while return happens
    await request(apiApp.getHttpServer())
      .post(`/v1/loans/${loanId}/return`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a6-return')
      .expect(200);

    // Tool is already available in catalog even with worker offline
    const availableTools = await request(apiApp.getHttpServer())
      .get('/v1/tools?available=true')
      .set(authHeader(tokens.member1))
      .expect(200);
    expect(availableTools.body.items.map((t: { id: string }) => t.id)).toContain(
      SEED_TOOL_IDS.FUR_001,
    );

    const pendingReturn = await prisma.outboxEvent.findFirstOrThrow({
      where: { loanId, type: 'LOAN_RETURNED' },
    });
    expect(pendingReturn.status).toBe('PENDING');

    // Start worker with an injected transient fault on first return processing attempt
    let returnFailuresRemaining = 1;
    const realProcessor = new ReceiptProcessor();
    const flakyProcessor: Pick<ReceiptProcessor, 'process'> = {
      process: async (event) => {
        if (event.type === OutboxEventType.LOAN_RETURNED && returnFailuresRemaining > 0) {
          returnFailuresRemaining -= 1;
          const err = new Error('Simulated transient processor timeout') as Error & { code: string };
          err.code = 'TRANSIENT_TIMEOUT';
          throw err;
        }
        return realProcessor.process(event);
      },
    };

    const workerModule = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(WORKER_CONFIG)
      .useValue({
        autoStart: false,
        pollIntervalMs: 50,
        batchSize: 10,
        leaseMs: 5000,
        maxAttempts: 4,
        backoffMs: [80, 120, 200],
      })
      .overrideProvider(ReceiptProcessor)
      .useValue(flakyProcessor)
      .compile();

    const workerCtx: INestApplicationContext = workerModule;
    await workerCtx.init();

    try {
      const poller = workerCtx.get(OutboxPollerService);

      // Cycle 1: pickup succeeds, return fails transiently and is rescheduled to PENDING with backoff
      await poller.runSingleCycle();

      const afterFirstAttempt = await prisma.outboxEvent.findUniqueOrThrow({
        where: { eventId: pendingReturn.eventId },
      });
      expect(afterFirstAttempt.status).toBe('PENDING');
      expect(afterFirstAttempt.attempts).toBe(1);
      expect(afterFirstAttempt.lastErrorCode).toBe('TRANSIENT_TIMEOUT');

      // Wait for short backoff to elapse, then cycle 2 succeeds
      await sleep(120);
      await poller.runSingleCycle();

      const afterSecondAttempt = await prisma.outboxEvent.findUniqueOrThrow({
        where: { eventId: pendingReturn.eventId },
      });
      expect(afterSecondAttempt.status).toBe('PROCESSED');
      expect(afterSecondAttempt.attempts).toBe(2);

      const returnReceipts = await prisma.eventReceipt.findMany({
        where: { eventId: pendingReturn.eventId },
      });
      expect(returnReceipts).toHaveLength(1);
    } finally {
      await workerCtx.close();
    }
  });
});
