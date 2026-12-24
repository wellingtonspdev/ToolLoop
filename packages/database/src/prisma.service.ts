import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from './generated/prisma/client';

export const DATABASE_URL_TOKEN = 'TOOLLOOP_DATABASE_URL';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool;
  private closed = false;

  constructor(
    @Optional() @Inject(DATABASE_URL_TOKEN) explicitDatabaseUrl?: string,
    @Optional() configService?: ConfigService,
  ) {
    const connectionString =
      explicitDatabaseUrl ??
      configService?.get<string>('DATABASE_URL') ??
      process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error('DATABASE_URL is required to initialize PrismaService.');
    }

    const pool = new Pool({
      connectionString,
      max: 20,
      // Prisma date parameters and PostgreSQL timestamps must share UTC.
      options: '-c timezone=UTC',
    });
    const adapter = new PrismaPg(pool);
    super({ adapter });
    this.pool = pool;
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.$disconnect();
    if (!this.pool.ended) {
      await this.pool.end();
    }
  }
}
