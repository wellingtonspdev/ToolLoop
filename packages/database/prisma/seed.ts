import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { SEED_TOOL_IDS, SEED_USER_IDS } from '../src/seed-ids';

loadEnv({ path: resolve(__dirname, '../../../.env') });
loadEnv();

const USERS = [
  { id: SEED_USER_IDS.MEMBER_1, name: 'Ana Oficina', role: 'MEMBER' as const },
  { id: SEED_USER_IDS.MEMBER_2, name: 'Bruno Marcenaria', role: 'MEMBER' as const },
  { id: SEED_USER_IDS.OPERATOR_1, name: 'Carla Balcao', role: 'OPERATOR' as const },
];

const TOOLS = [
  { id: SEED_TOOL_IDS.FUR_001, tag: 'FUR-001', name: 'Furadeira de Impacto 650W', category: 'Perfuração' },
  { id: SEED_TOOL_IDS.PAR_001, tag: 'PAR-001', name: 'Parafusadeira 18V Brushless', category: 'Fixação' },
  { id: SEED_TOOL_IDS.SER_001, tag: 'SER-001', name: 'Serra Tico-Tico 500W', category: 'Corte' },
  { id: SEED_TOOL_IDS.ESQ_001, tag: 'ESQ-001', name: 'Esquadro Combinado 300mm', category: 'Medição' },
  { id: SEED_TOOL_IDS.MAR_001, tag: 'MAR-001', name: 'Martelete Perfurador SDS-Plus', category: 'Perfuração' },
  { id: SEED_TOOL_IDS.MUL_001, tag: 'MUL-001', name: 'Multímetro Digital True RMS', category: 'Elétrica' },
];

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL must be defined to run seed.');
  }

  const pool = new Pool({ connectionString, max: 5, options: '-c timezone=UTC' });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    for (const user of USERS) {
      await prisma.user.upsert({
        where: { id: user.id },
        update: { name: user.name, role: user.role },
        create: user,
      });
    }

    for (const tool of TOOLS) {
      await prisma.tool.upsert({
        where: { id: tool.id },
        update: { tag: tool.tag, name: tool.name, category: tool.category },
        create: tool,
      });
    }

    console.log(`Seed complete: ${USERS.length} users, ${TOOLS.length} physical tools.`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('Seed failed:', error);
  process.exit(1);
});
