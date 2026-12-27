import { z } from 'zod';
import type { CatalogConfig } from './config.js';

const cursor = z.string().min(1).max(2048).regex(/^[A-Za-z0-9_-]+$/);
export const catalogInput = z.strictObject({
  available: z.boolean().optional().describe('Filter by current availability; omit for all units'),
  limit: z.number().int().min(1).max(50).default(20).describe('Page size, 1 through 50'),
  cursor: cursor.optional().describe('Opaque nextCursor from a previous page'),
});
const tool = z.object({ id: z.uuid(), tag: z.string().min(1).max(256), name: z.string().min(1).max(256), category: z.string().min(1).max(256), available: z.boolean(), createdAt: z.iso.datetime({offset:true}) });
export const catalogOutput = z.object({ items: z.array(tool).max(50), nextCursor: cursor.nullable() });
export type CatalogPage = z.infer<typeof catalogOutput>;

const messages = {
  INVALID_INPUT: 'Invalid query parameters.', BAD_REQUEST: 'The catalog API rejected the query.',
  UNAUTHENTICATED: 'Authentication with the local catalog API failed.', FORBIDDEN: 'The configured actor cannot access the catalog.',
  RATE_LIMITED: 'The local catalog is temporarily rate limited.', UPSTREAM_ERROR: 'The local catalog API is unavailable.',
  INVALID_RESPONSE: 'The local catalog returned an invalid response.', TIMEOUT: 'The local catalog request timed out.',
} as const;
export type CatalogErrorCode = keyof typeof messages;
export class CatalogError extends Error {
  constructor(readonly code: CatalogErrorCode) { super(messages[code]); this.name = 'CatalogError'; }
}
const statusCodes: Record<number, CatalogErrorCode> = {400:'BAD_REQUEST',401:'UNAUTHENTICATED',403:'FORBIDDEN',429:'RATE_LIMITED'};
const MAX_RESPONSE_BYTES = 1024 * 1024;
async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new CatalogError('INVALID_RESPONSE');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let received=0;
  try {
    while (true) {
      const {done,value} = await reader.read(); if (done) break;
      received += value.byteLength;
      if (received > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new CatalogError('INVALID_RESPONSE'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new CatalogError('INVALID_RESPONSE'); }
}
export class CatalogClient {
  constructor(private readonly config: CatalogConfig) {}
  async list(input: unknown): Promise<CatalogPage> {
    const value = catalogInput.safeParse(input); if (!value.success) throw new CatalogError('INVALID_INPUT');
    const args = value.data; const url = new URL('/v1/tools', this.config.origin);
    url.searchParams.set('limit', String(args.limit));
    if (args.available !== undefined) url.searchParams.set('available', String(args.available));
    if (args.cursor !== undefined) url.searchParams.set('cursor', args.cursor);
    const signal = AbortSignal.timeout(this.config.timeoutMs);
    try {
      const res = await fetch(url,{ method:'GET',headers:{ authorization:`Bearer ${this.config.token}`,accept:'application/json' },redirect:'manual',signal });
      if (!res.ok) { await res.body?.cancel(); throw new CatalogError(statusCodes[res.status] ?? 'UPSTREAM_ERROR'); }
      const parsed = catalogOutput.safeParse(await boundedJson(res));
      if (!parsed.success || parsed.data.items.length > args.limit) throw new CatalogError('INVALID_RESPONSE');
      return parsed.data;
    } catch(e) {
      if (e instanceof CatalogError) throw e;
      throw new CatalogError(signal.aborted ? 'TIMEOUT' : 'UPSTREAM_ERROR');
    }
  }
}
