import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ErrorCode } from '@toolloop/contracts';
import { PrismaService, SEED_TOOL_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

describe('A4: Lost return response retry with same key vs new key', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tokens = getDemoTokens();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    configureApiApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetMutableTables(prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  it('replays identical 200 return with one outbox event for same key, and returns 409 INVALID_LOAN_STATE for a new key', async () => {
    const created = await request(app.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a4-reserve')
      .send({ toolId: SEED_TOOL_IDS.SER_001 })
      .expect(201);

    const loanId: string = created.body.id;

    await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/pickup`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a4-pickup')
      .expect(200);

    const firstReturn = await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/return`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a4-return-k1')
      .expect(200);

    expect(firstReturn.body.status).toBe('RETURNED');
    expect(firstReturn.body.returnedAt).toEqual(expect.any(String));

    const replayReturn = await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/return`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a4-return-k1')
      .expect(200);

    expect(replayReturn.body).toEqual(firstReturn.body);

    const returnEvents = await prisma.outboxEvent.findMany({
      where: { loanId, type: 'LOAN_RETURNED' },
    });
    expect(returnEvents).toHaveLength(1);

    const rivalReturn = await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/return`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a4-return-k2')
      .expect(409);

    expect(rivalReturn.body.code).toBe(ErrorCode.INVALID_LOAN_STATE);

    // Failed K2 must not be persisted
    const k2Record = await prisma.idempotencyRecord.findFirst({
      where: { key: 'a4-return-k2' },
    });
    expect(k2Record).toBeNull();
  });
});
