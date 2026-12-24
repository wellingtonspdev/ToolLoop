import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { OutboxEventType } from '@toolloop/contracts';
import { PrismaService, SEED_TOOL_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { OutboxPollerService } from '@toolloop/worker/outbox-poller.service';
import { WORKER_CONFIG } from '@toolloop/worker/worker.config';
import { WorkerModule } from '@toolloop/worker/worker.module';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

describe('A1: End-to-end loan lifecycle (reserve -> pickup -> return) with unique receipts', () => {
  let apiApp: INestApplication;
  let workerCtx: INestApplicationContext;
  let poller: OutboxPollerService;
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

    const workerModule = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(WORKER_CONFIG)
      .useValue({
        autoStart: false,
        pollIntervalMs: 100,
        batchSize: 10,
        leaseMs: 5000,
        maxAttempts: 4,
        backoffMs: [50, 100, 150],
      })
      .compile();

    workerCtx = workerModule;
    await workerCtx.init();
    poller = workerCtx.get(OutboxPollerService);
  });

  beforeEach(async () => {
    await resetMutableTables(prisma);
  });

  afterAll(async () => {
    await workerCtx.close();
    await apiApp.close();
  });

  it('completes reserve -> pickup -> return, restores tool availability, and persists one receipt per event', async () => {
    const created = await request(apiApp.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a1-reserve')
      .send({ toolId: SEED_TOOL_IDS.MUL_001 })
      .expect(201);

    const loanId: string = created.body.id;
    expect(created.body.status).toBe('RESERVED');
    expect(created.body.checkedOutAt).toBeNull();
    expect(created.body.returnedAt).toBeNull();

    // Tool is unavailable while RESERVED
    const toolsWhileReserved = await request(apiApp.getHttpServer())
      .get('/v1/tools?available=false')
      .set(authHeader(tokens.member1))
      .expect(200);
    expect(toolsWhileReserved.body.items.map((t: { id: string }) => t.id)).toContain(
      SEED_TOOL_IDS.MUL_001,
    );

    const pickedUp = await request(apiApp.getHttpServer())
      .post(`/v1/loans/${loanId}/pickup`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a1-pickup')
      .expect(200);

    expect(pickedUp.body.status).toBe('CHECKED_OUT');
    expect(pickedUp.body.checkedOutAt).toEqual(expect.any(String));

    const [clock] = await prisma.$queryRaw<Array<{ timezone: string; offsetSeconds: number }>>`
      SELECT current_setting('TimeZone') AS timezone,
             EXTRACT(EPOCH FROM (available_at - NOW()))::float8 AS "offsetSeconds"
      FROM outbox_events WHERE loan_id = ${loanId}::uuid
    `;
    expect(clock).toBeDefined();
    if (!clock) throw new Error('Expected one enqueued event');
    expect(clock.timezone).toBe('UTC');
    expect(Math.abs(clock.offsetSeconds)).toBeLessThan(10);
    await poller.runSingleCycle();

    const returned = await request(apiApp.getHttpServer())
      .post(`/v1/loans/${loanId}/return`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a1-return')
      .expect(200);

    expect(returned.body.status).toBe('RETURNED');
    expect(returned.body.returnedAt).toEqual(expect.any(String));

    // Tool immediately available again
    const toolsAfterReturn = await request(apiApp.getHttpServer())
      .get('/v1/tools?available=true')
      .set(authHeader(tokens.member1))
      .expect(200);
    expect(toolsAfterReturn.body.items.map((t: { id: string }) => t.id)).toContain(
      SEED_TOOL_IDS.MUL_001,
    );

    await poller.runSingleCycle();

    const details = await request(apiApp.getHttpServer())
      .get(`/v1/loans/${loanId}`)
      .set(authHeader(tokens.member1))
      .expect(200);

    expect(details.body.status).toBe('RETURNED');
    expect(details.body.receipts).toHaveLength(2);
    expect(details.body.receipts.map((r: { type: string }) => r.type)).toEqual([
      OutboxEventType.LOAN_CHECKED_OUT,
      OutboxEventType.LOAN_RETURNED,
    ]);
  });
});
