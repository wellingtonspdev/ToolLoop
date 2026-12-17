import { createHash } from 'node:crypto';

const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{1,128}$/;

export function isValidIdempotencyKey(value: string): boolean {
  return IDEMPOTENCY_KEY_PATTERN.test(value);
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }

  return value;
}

function serializeCanonicalBody(body: unknown): string {
  if (body === undefined || body === null) {
    return '{}';
  }
  return JSON.stringify(canonicalizeValue(body));
}

export function computeRequestFingerprint(
  method: string,
  resolvedPath: string,
  body: unknown,
): string {
  const normalizedMethod = method.trim().toUpperCase();
  const canonicalJson = serializeCanonicalBody(body);
  const payload = `${normalizedMethod}\n${resolvedPath}\n${canonicalJson}`;
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}
