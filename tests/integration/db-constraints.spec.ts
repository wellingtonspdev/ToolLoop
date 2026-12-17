import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { PrismaService, SEED_TOOL_IDS, SEED_USER_IDS } from '@toolloop/database';

loadEnv({ path: resolve(__dirname, '../../.env'), quiet: true });

describe('PostgreSQL database constraints (Task 3)', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('DATABASE_URL must be set to run PostgreSQL integration tests.');
    }
    prisma = new PrismaService(databaseUrl);
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE event_receipts, outbox_events, idempotency_records, loans CASCADE',
    );
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('blocks two active RESERVED/CHECKED_OUT loans on the same physical tool unit', async () => {
    await prisma.loan.create({
      data: {
        toolId: SEED_TOOL_IDS.FUR_001,
        memberId: SEED_USER_IDS.MEMBER_1,
        status: 'RESERVED',
      },
    });

    await expect(
      prisma.loan.create({
        data: {
          toolId: SEED_TOOL_IDS.FUR_001,
          memberId: SEED_USER_IDS.MEMBER_2,
          status: 'RESERVED',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('allows a new RESERVED loan after previous loan is RETURNED or CANCELED', async () => {
    const first = await prisma.loan.create({
      data: {
        toolId: SEED_TOOL_IDS.PAR_001,
        memberId: SEED_USER_IDS.MEMBER_1,
        status: 'RESERVED',
      },
    });

    await prisma.loan.update({
      where: { id: first.id },
      data: { status: 'CANCELED', canceledAt: new Date() },
    });

    const second = await prisma.loan.create({
      data: {
        toolId: SEED_TOOL_IDS.PAR_001,
        memberId: SEED_USER_IDS.MEMBER_2,
        status: 'RESERVED',
      },
    });

    const now = new Date();
    await prisma.loan.update({
      where: { id: second.id },
      data: { status: 'CHECKED_OUT', checkedOutAt: now },
    });
    await prisma.loan.update({
      where: { id: second.id },
      data: { status: 'RETURNED', returnedAt: new Date() },
    });

    const third = await prisma.loan.create({
      data: {
        toolId: SEED_TOOL_IDS.PAR_001,
        memberId: SEED_USER_IDS.MEMBER_1,
        status: 'RESERVED',
      },
    });

    expect(third.status).toBe('RESERVED');
  });

  it('enforces temporal coherence check constraint on loan status timestamps', async () => {
    await expect(
      prisma.loan.create({
        data: {
          toolId: SEED_TOOL_IDS.SER_001,
          memberId: SEED_USER_IDS.MEMBER_1,
          status: 'RETURNED',
          checkedOutAt: null,
          returnedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
  });
});
