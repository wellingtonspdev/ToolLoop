import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const envPath = resolve(process.cwd(), '.env');
const force = process.argv.includes('--force');

if (existsSync(envPath) && !force) {
  console.log('.env already exists. Pass --force to regenerate local demo tokens.');
  process.exit(0);
}

const pgPort = process.env.POSTGRES_PORT ?? '5432';
const pgUser = process.env.POSTGRES_USER ?? 'toolloop';
const pgPassword = process.env.POSTGRES_PASSWORD ?? 'toolloop';
const pgDb = process.env.POSTGRES_DB ?? 'toolloop';

const generateToken = (): string => randomBytes(32).toString('hex');

const content = [
  'NODE_ENV=development',
  'PORT=3000',
  'API_PORT=3000',
  '',
  `POSTGRES_USER=${pgUser}`,
  `POSTGRES_PASSWORD=${pgPassword}`,
  `POSTGRES_DB=${pgDb}`,
  `POSTGRES_PORT=${pgPort}`,
  `DATABASE_URL=postgresql://${pgUser}:${pgPassword}@127.0.0.1:${pgPort}/${pgDb}?schema=public`,
  '',
  `DEMO_MEMBER_1_TOKEN=${generateToken()}`,
  `DEMO_MEMBER_2_TOKEN=${generateToken()}`,
  `DEMO_OPERATOR_TOKEN=${generateToken()}`,
  '',
  'READYZ_TIMEOUT_MS=1500',
  'WORKER_POLL_INTERVAL_MS=1000',
  'WORKER_BATCH_SIZE=10',
  'WORKER_LEASE_MS=30000',
  'WORKER_MAX_ATTEMPTS=4',
  'WORKER_BACKOFF_MS=2000,5000,15000',
  '',
].join('\n');

writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600 });
console.log(`Generated local .env at ${envPath} with random 256-bit demo bearer tokens.`);
