import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import type { PrismaService } from '@toolloop/database';

loadEnv({ path: resolve(__dirname, '../../../.env'), quiet: true });

export function getDemoTokens(): {
  member1: string;
  member2: string;
  operator: string;
} {
  const member1 = process.env.DEMO_MEMBER_1_TOKEN;
  const member2 = process.env.DEMO_MEMBER_2_TOKEN;
  const operator = process.env.DEMO_OPERATOR_TOKEN;

  if (!member1 || !member2 || !operator) {
    throw new Error('Demo bearer tokens must be configured in .env before running integration tests.');
  }

  return { member1, member2, operator };
}

export function authHeader(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export async function resetMutableTables(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE event_receipts, outbox_events, idempotency_records, loans CASCADE',
  );
}
