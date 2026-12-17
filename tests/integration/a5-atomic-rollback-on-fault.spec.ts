import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService, SEED_TOOL_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { OutboxRepository } from '@toolloop/api/loans/outbox.repository';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

describe('A5: Atomic rollback when outbox insertion fails mid-transaction', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let shouldFailOutbox = false;
  const tokens = getDemoTokens();

  beforeAll(async () => {
    const realOutboxRepo = new OutboxRepository();
    const faultInjectableOutboxRepo: Pick<OutboxRepository, 'enqueue'> = {
      enqueue: async (tx, input) => {
        if (shouldFailOutbox) {
          throw new Error('Injected outbox persistence fault');
        }
        return realOutboxRepo.enqueue(tx, input);
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OutboxRepository)
      .useValue(faultInjectableOutboxRepo)
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    configureApiApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    shouldFailOutbox = false;
    await resetMutableTables(prisma);
  });

  afterAll(async () => {
    await app.close();
  });

  it('rolls back loan transition, outbox event, and idempotency key on fault, then succeeds cleanly on retry with same key', async () => {
    const created = await request(app.getHttpServer())
      .post('/v1/loans')
      .set(authHeader(tokens.member1))
      .set('Idempotency-Key', 'a5-reserve')
      .send({ toolId: SEED_TOOL_IDS.ESQ_001 })
      .expect(201);

    const loanId: string = created.body.id;

    shouldFailOutbox = true;
    await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/pickup`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a5-pickup-fault')
      .expect(500);

    // Loan must still be RESERVED, zero outbox events, zero idempotency record for failed key
    const loanAfterFault = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
    expect(loanAfterFault.status).toBe('RESERVED');
    expect(loanAfterFault.checkedOutAt).toBeNull();
    expect(await prisma.outboxEvent.count()).toBe(0);
    expect(
      await prisma.idempotencyRecord.findFirst({ where: { key: 'a5-pickup-fault' } }),
    ).toBeNull();

    // Restore normal behavior and retry with the exact same key
    shouldFailOutbox = false;
    const retryRes = await request(app.getHttpServer())
      .post(`/v1/loans/${loanId}/pickup`)
      .set(authHeader(tokens.operator))
      .set('Idempotency-Key', 'a5-pickup-fault')
      .expect(200);

    expect(retryRes.body.status).toBe('CHECKED_OUT');
    expect(await prisma.outboxEvent.count({ where: { loanId, type: 'LOAN_CHECKED_OUT' } })).toBe(1);
    expect(
      await prisma.idempotencyRecord.findFirst({ where: { key: 'a5-pickup-fault' } }),
    ).not.toBeNull();
  });
});
