import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ErrorCode } from '@toolloop/contracts';
import { PrismaService, SEED_TOOL_IDS, SEED_USER_IDS } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';
import { authHeader, getDemoTokens, resetMutableTables } from './helpers/test-env';

interface ToolResponseItem {
  id: string;
  tag: string;
  name: string;
  category: string;
  available: boolean;
  createdAt: string;
}

describe('Tools Catalog with derived availability and keyset pagination (Task 6)', () => {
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

  it('requires authentication on GET /v1/tools', async () => {
    const res = await request(app.getHttpServer()).get('/v1/tools').expect(401);
    expect(res.body.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('paginates tools deterministically by (tag ASC, id ASC) with opaque cursor', async () => {
    const page1 = await request(app.getHttpServer())
      .get('/v1/tools?limit=2')
      .set(authHeader(tokens.member1))
      .expect(200);

    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toEqual(expect.any(String));

    const page2 = await request(app.getHttpServer())
      .get(`/v1/tools?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`)
      .set(authHeader(tokens.operator))
      .expect(200);

    expect(page2.body.items).toHaveLength(2);
    expect(page2.body.nextCursor).toEqual(expect.any(String));

    const page3 = await request(app.getHttpServer())
      .get(`/v1/tools?limit=2&cursor=${encodeURIComponent(page2.body.nextCursor)}`)
      .set(authHeader(tokens.member2))
      .expect(200);

    expect(page3.body.items).toHaveLength(2);
    expect(page3.body.nextCursor).toBeNull();

    const allTags = [
      ...page1.body.items,
      ...page2.body.items,
      ...page3.body.items,
    ].map((item: ToolResponseItem) => item.tag);

    expect(allTags).toEqual(['ESQ-001', 'FUR-001', 'MAR-001', 'MUL-001', 'PAR-001', 'SER-001']);
  });

  it('derives availability live from active RESERVED/CHECKED_OUT loans and supports available filter', async () => {
    await prisma.loan.create({
      data: {
        toolId: SEED_TOOL_IDS.FUR_001,
        memberId: SEED_USER_IDS.MEMBER_1,
        status: 'RESERVED',
      },
    });
    await prisma.loan.create({
      data: {
        toolId: SEED_TOOL_IDS.PAR_001,
        memberId: SEED_USER_IDS.MEMBER_2,
        status: 'CHECKED_OUT',
        checkedOutAt: new Date(),
      },
    });

    const unavailable = await request(app.getHttpServer())
      .get('/v1/tools?available=false')
      .set(authHeader(tokens.member1))
      .expect(200);

    expect(unavailable.body.items.map((t: ToolResponseItem) => t.tag)).toEqual([
      'FUR-001',
      'PAR-001',
    ]);
    expect(unavailable.body.items.every((t: ToolResponseItem) => t.available === false)).toBe(true);

    const available = await request(app.getHttpServer())
      .get('/v1/tools?available=true')
      .set(authHeader(tokens.member1))
      .expect(200);

    expect(available.body.items).toHaveLength(4);
    expect(available.body.items.every((t: ToolResponseItem) => t.available === true)).toBe(true);
  });

  it('rejects invalid limit, available, cursor, or unknown query params with 400 VALIDATION_ERROR', async () => {
    const resLimit = await request(app.getHttpServer())
      .get('/v1/tools?limit=51')
      .set(authHeader(tokens.member1))
      .expect(400);
    expect(resLimit.body.code).toBe(ErrorCode.VALIDATION_ERROR);

    const resCursor = await request(app.getHttpServer())
      .get('/v1/tools?cursor=broken-cursor!!!')
      .set(authHeader(tokens.member1))
      .expect(400);
    expect(resCursor.body.code).toBe(ErrorCode.VALIDATION_ERROR);

    const resUnknown = await request(app.getHttpServer())
      .get('/v1/tools?unknownField=1')
      .set(authHeader(tokens.member1))
      .expect(400);
    expect(resUnknown.body.code).toBe(ErrorCode.VALIDATION_ERROR);
  });
});
