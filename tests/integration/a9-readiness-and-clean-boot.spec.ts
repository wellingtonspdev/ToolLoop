import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ErrorCode } from '@toolloop/contracts';
import { PrismaService } from '@toolloop/database';
import { AppModule } from '@toolloop/api/app.module';
import { configureApiApp } from '@toolloop/api/common/create-api-app';

loadEnv({ path: resolve(__dirname, '../../.env'), quiet: true });

describe('A9: Healthz, Readiness probe, and standardized error responses', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    configureApiApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 on GET /healthz and echoes valid x-request-id', async () => {
    const res = await request(app.getHttpServer())
      .get('/healthz')
      .set('x-request-id', 'req-health-check-01')
      .expect(200);

    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toBe('req-health-check-01');
  });

  it('returns 200 on GET /readyz when PostgreSQL is reachable', async () => {
    const res = await request(app.getHttpServer()).get('/readyz').expect(200);

    expect(res.body).toEqual({ status: 'ready' });
  });

  it('serves OpenAPI 3 specification at /docs-json covering all /v1 and health routes', async () => {
    const res = await request(app.getHttpServer()).get('/docs-json').expect(200);

    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.info.title).toBe('ToolLoop API');
    expect(res.body.paths).toMatchObject({
      '/v1/tools': expect.any(Object),
      '/v1/loans': expect.any(Object),
      '/v1/loans/{id}': expect.any(Object),
      '/v1/loans/{id}/pickup': expect.any(Object),
      '/v1/loans/{id}/return': expect.any(Object),
      '/v1/loans/{id}/cancel': expect.any(Object),
      '/v1/admin/jobs/summary': expect.any(Object),
      '/healthz': expect.any(Object),
      '/readyz': expect.any(Object),
    });
  });

  it('returns standardized 404 JSON without stack traces on unknown routes', async () => {
    const res = await request(app.getHttpServer()).get('/v1/nonexistent-route').expect(404);

    expect(res.body).toEqual({
      code: ErrorCode.NOT_FOUND,
      message: expect.any(String),
      requestId: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain('stack');
  });

  it('returns 503 SERVICE_UNAVAILABLE on GET /readyz when database fails or times out', async () => {
    const prevTimeout = process.env.READYZ_TIMEOUT_MS;
    process.env.READYZ_TIMEOUT_MS = '150';

    const slowPrisma = {
      $queryRaw: jest.fn(
        () =>
          new Promise((resolvePromise) => {
            const timer = setTimeout(() => resolvePromise([{ '?column?': 1 }]), 1000);
            timer.unref();
          }),
      ),
      onModuleInit: jest.fn(),
      onModuleDestroy: jest.fn(),
    };

    const failingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(slowPrisma)
      .compile();

    const failingApp = failingModule.createNestApplication({ logger: false });
    configureApiApp(failingApp);
    await failingApp.init();

    try {
      await request(failingApp.getHttpServer()).get('/healthz').expect(200);

      const readyRes = await request(failingApp.getHttpServer()).get('/readyz').expect(503);
      expect(readyRes.body).toEqual({
        code: ErrorCode.SERVICE_UNAVAILABLE,
        message: expect.any(String),
        requestId: expect.any(String),
      });
      expect(JSON.stringify(readyRes.body)).not.toContain('stack');
    } finally {
      await failingApp.close();
      if (prevTimeout === undefined) {
        delete process.env.READYZ_TIMEOUT_MS;
      } else {
        process.env.READYZ_TIMEOUT_MS = prevTimeout;
      }
    }
  });
});
