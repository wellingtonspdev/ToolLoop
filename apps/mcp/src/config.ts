import { z } from 'zod';

export type CatalogConfig = Readonly<{ origin: string; token: string; timeoutMs: number }>;

export function readConfig(env: NodeJS.ProcessEnv = process.env): CatalogConfig {
  const schema = z.object({
    NODE_ENV: z.enum(['development', 'test']).default('development'),
    TOOLLOOP_API_ORIGIN: z.string().default('http://127.0.0.1:3000'),
    TOOLLOOP_MCP_TOKEN: z.string().min(1).max(4096).regex(/^\S+$/),
    TOOLLOOP_TIMEOUT_MS: z.string().regex(/^\d+$/).default('3000').transform(Number).pipe(z.number().int().min(50).max(10000)),
  });
  const validated = schema.safeParse(env);
  if (!validated.success) throw new Error('Invalid local MCP configuration; check the documented environment variables.');
  let url: URL;
  try { url = new URL(validated.data.TOOLLOOP_API_ORIGIN); } catch { throw new Error('ToolLoop API origin must be HTTP loopback.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('ToolLoop API origin must be HTTP loopback without path, credentials, query or fragment.');
  }
  return Object.freeze({ origin: url.origin, token: validated.data.TOOLLOOP_MCP_TOKEN, timeoutMs: validated.data.TOOLLOOP_TIMEOUT_MS });
}
