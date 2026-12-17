export const WORKER_CONFIG = Symbol('WORKER_CONFIG');

export interface WorkerConfig {
  autoStart: boolean;
  pollIntervalMs: number;
  batchSize: number;
  leaseMs: number;
  maxAttempts: number;
  backoffMs: number[];
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseBackoffMs(raw: string | undefined): number[] {
  if (!raw) {
    return [2000, 5000, 15000];
  }
  const values = raw
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((value) => Number.isFinite(value) && value >= 0);

  return values.length > 0 ? values : [2000, 5000, 15000];
}

export function loadWorkerConfigFromEnv(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return {
    autoStart: env.WORKER_AUTO_START !== 'false',
    pollIntervalMs: parsePositiveInt(env.WORKER_POLL_INTERVAL_MS, 1000),
    batchSize: parsePositiveInt(env.WORKER_BATCH_SIZE, 10),
    leaseMs: parsePositiveInt(env.WORKER_LEASE_MS, 30000),
    maxAttempts: parsePositiveInt(env.WORKER_MAX_ATTEMPTS, 4),
    backoffMs: parseBackoffMs(env.WORKER_BACKOFF_MS),
  };
}
