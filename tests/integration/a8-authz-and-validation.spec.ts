import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ErrorCode } from '@toolloop/contracts';
import { PrismaService, SEED_TOOL_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

describe('A8: Authentication, authorization, anti-enumeration, and strict input validation', () => {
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

  it('enforces 401, 403, 404 anti-enumeration, and 400 validation with zero side effects', async () => {
    // 401 without token
    const noAuth = await request(app.getHttpServer())
      .post('/v1/loans')
      .set('Idempotency-Key', 'a8-no-auth')
      .send({ toolId: SEED_TOOL_IDS.MAR_001 })
      .expect(401);
    expect(noAuth.body.code).toBe(ErrorCode.UNAUTHENTICATED);

    // 403 when OPERATOR tries to create a loan (member-only)
    const opReserve = await request(app.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a8-op-reserve')
      .send({ toolId: SEED_TOOL_IDS.MAR_001 })
      .expect(403);
    expect(opReserve.body.code).toBe(ErrorCode.FORBIDDEN);

    // 400 missing Idempotency-Key
    const missingKey = await request(app.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .send({ toolId: SEED_TOOL_IDS.MAR_001 })
      .expect(400);
    expect(missingKey.body.code).toBe(ErrorCode.IDEMPOTENCY_KEY_REQUIRED);

    // 400 invalid Idempotency-Key
    const badKey = await request(app.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'invalid key with space')
      .send({ toolId: SEED_TOOL_IDS.MAR_001 })
      .expect(400);
    expect(badKey.body.code).toBe(ErrorCode.VALIDATION_ERROR);

    // 400 unknown body field
    const extraField = await request(app.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a8-extra')
      .send({ toolId: SEED_TOOL_IDS.MAR_001, memberId: '00000000-0000-4000-8000-000000000099' })
      .expect(400);
    expect(extraField.body.code).toBe(ErrorCode.VALIDATION_ERROR);

    // 404 nonexistent toolId
    const missingTool = await request(app.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a8-missing-tool')
      .send({ toolId: '99999999-9999-4999-8999-999999999999' })
      .expect(404);
    expect(missingTool.body.code).toBe(ErrorCode.NOT_FOUND);

    // Create valid loan as MEMBER_1
    const created = await request(app.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a8-valid-reserve')
      .send({ toolId: SEED_TOOL_IDS.MAR_001 })
      .expect(201);
    const loanId: string = created.body.id;

    // 403 when MEMBER_1 tries operator pickup
    const memberPickup = await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/pickup`)
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a8-member-pickup')
      .expect(403);
    expect(memberPickup.body.code).toBe(ErrorCode.FORBIDDEN);

    // 400 when body is sent to bodyless endpoint
    const bodyOnPickup = await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/pickup`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a8-body-pickup')
      .send({ unexpected: true })
      .expect(400);
    expect(bodyOnPickup.body.code).toBe(ErrorCode.VALIDATION_ERROR);

    // 404 anti-enumeration: MEMBER_2 cannot view or cancel MEMBER_1's loan
    const foreignGet = await request(app.getHttpServer())
      .get(`/v1/loans/${loanId}`)
      .set(authHeader(tokens.member2))
      .expect(404);
    expect(foreignGet.body.code).toBe(ErrorCode.NOT_FOUND);

    const foreignCancel = await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/cancel`)
      .set(authHeader(tokens.member2))
      .set('Idempotency-Key', 'a8-foreign-cancel')
      .expect(404);
    expect(foreignCancel.body.code).toBe(ErrorCode.NOT_FOUND);

    // MEMBER_2 list only shows own loans (0) while OPERATOR sees all (1)
    const member2List = await request(app.getHttpServer())
      .get('/v1/loans')
      .set(authHeader(tokens.member2))
      .expect(200);
    expect(member2List.body.items).toHaveLength(0);

    const operatorList = await request(app.getHttpServer())
      .get('/v1/loans')
      .set(authHeader(tokens.operator))
      .expect(200);
    expect(operatorList.body.items).toHaveLength(1);

    // Verify loan remained RESERVED and no extra idempotency keys leaked from failed attempts
    const loanInDb = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
    expect(loanInDb.status).toBe('RESERVED');
    expect(await prisma.idempotencyRecord.count()).toBe(1);

    // 403 when MEMBER_1 tries operator admin jobs summary
    const memberSummary = await request(app.getHttpServer())
      .get('/v1/admin/jobs/summary')
      .set(authHeader(tokens.member1))
      .expect(403);
    expect(memberSummary.body.code).toBe(ErrorCode.FORBIDDEN);

    // 200 when OPERATOR calls admin jobs summary (all 4 states present even when empty)
    const opSummary = await request(app.getHttpServer())
      .get('/v1/admin/jobs/summary')
      .set(authHeader(tokens.operator))
      .expect(200);
    expect(opSummary.body).toEqual({
      counts: {
        PENDING: 0,
        PROCESSING: 0,
        PROCESSED: 0,
        DEAD: 0,
      },
    });

    // Valid owner cancel works and releases unit immediately without outbox event
    const canceled = await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/cancel`)
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a8-owner-cancel')
      .expect(200);
    expect(canceled.body.status).toBe('CANCELED');
    expect(canceled.body.canceledAt).toEqual(expect.any(String));
    expect(await prisma.outboxEvent.count()).toBe(0);
  });
});
