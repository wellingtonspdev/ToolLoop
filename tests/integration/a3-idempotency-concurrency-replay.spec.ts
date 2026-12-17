import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ErrorCode } from '@toolloop/contracts';
import { PrismaService, SEED_TOOL_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

describe('A3: Concurrent same Idempotency-Key, replay after state change, and key reuse mismatch', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let baseUrl: string;
  const tokens = getDemoTokens();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    configureApiApp(app);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetMutableTables(prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  it('serializes concurrent identical keys into one mutation, replays stably even after state change, and rejects mismatched payload/route with 409', async () => {
    const key = 'a3-same-key-01';

    const [r1, r2] = await Promise.all([
      request(baseUrl)
        .post('/v1/loans')
        .set(authHeader(tokens.member1))
        .set('Idempotency-Key', key)
        .send({ toolId: SEED_TOOL_IDS.PAR_001 }),
      request(baseUrl)
        .post('/v1/loans')
        .set(authHeader(tokens.member1))
        .set('Idempotency-Key', key)
        .send({ toolId: SEED_TOOL_IDS.PAR_001 }),
    ]);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.id).toBe(r2.body.id);
    expect(r1.headers.location).toBe(`/v1/loans/${r1.body.id}`);
    expect(r2.headers.location).toBe(`/v1/loans/${r1.body.id}`);

    const loansCount = await prisma.loan.count();
    expect(loansCount).toBe(1);

    // Transition loan to CHECKED_OUT, then replay original reservation key
    await request(baseUrl)
      .post(`/v1/loans/${r1.body.id}/pickup`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a3-pickup-01')
      .expect(200);

    const replayAfterTransition = await request(baseUrl)
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', key)
      .send({ toolId: SEED_TOOL_IDS.PAR_001 })
      .expect(201);

    expect(replayAfterTransition.body).toEqual(r1.body);
    expect(replayAfterTransition.headers.location).toBe(`/v1/loans/${r1.body.id}`);
    expect(await prisma.loan.count()).toBe(1);

    // Same key with different payload -> 409 IDEMPOTENCY_KEY_REUSED
    const mismatchPayload = await request(baseUrl)
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', key)
      .send({ toolId: SEED_TOOL_IDS.SER_001 })
      .expect(409);

    expect(mismatchPayload.body.code).toBe(ErrorCode.IDEMPOTENCY_KEY_REUSED);

    // Same key on different route -> 409 IDEMPOTENCY_KEY_REUSED
    const mismatchRoute = await request(baseUrl)
      .post(`/v1/loans/${r1.body.id}/cancel`)
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', key)
      .expect(409);

    expect(mismatchRoute.body.code).toBe(ErrorCode.IDEMPOTENCY_KEY_REUSED);
  });
});
