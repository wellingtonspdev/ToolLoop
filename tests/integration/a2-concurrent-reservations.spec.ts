import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ErrorCode } from '@toolloop/contracts';
import { PrismaService, SEED_TOOL_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

describe('A2: Concurrent reservations for the same physical tool unit', () => {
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

  it('allows exactly one 201 reservation and rejects the rival with 409 TOOL_UNAVAILABLE without consuming rival key', async () => {
    const [res1, res2] = await Promise.all([
      request(baseUrl)
        .post('/v1/loans')
        .set(authHeader(tokens.member1))
        .set('Idempotency-Key', 'a2-key-member-1')
        .send({ toolId: SEED_TOOL_IDS.FUR_001 }),
      request(baseUrl)
        .post('/v1/loans')
        .set(authHeader(tokens.member2))
        .set('Idempotency-Key', 'a2-key-member-2')
        .send({ toolId: SEED_TOOL_IDS.FUR_001 }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const winner = res1.status === 201 ? res1 : res2;
    const loser = res1.status === 409 ? res1 : res2;

    expect(winner.headers.location).toBe(`/v1/loans/${winner.body.id}`);
    expect(winner.body.status).toBe('RESERVED');
    expect(loser.body.code).toBe(ErrorCode.TOOL_UNAVAILABLE);

    const activeLoans = await prisma.loan.findMany({
      where: { toolId: SEED_TOOL_IDS.FUR_001, status: { in: ['RESERVED', 'CHECKED_OUT'] } },
    });
    expect(activeLoans).toHaveLength(1);

    const idempotencyRecords = await prisma.idempotencyRecord.findMany();
    expect(idempotencyRecords).toHaveLength(1);
  });
});
