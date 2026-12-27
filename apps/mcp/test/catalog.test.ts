import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import { readConfig } from '../src/config.js';
import { CatalogClient, CatalogError } from '../src/catalog.js';

const token = 'test-only-member-token';
const row = { id: '123e4567-e89b-42d3-a456-426614174000', tag: 'DRILL-01', name: 'Furadeira', category: 'Elétrica', available: true, createdAt: '2026-12-01T00:00:00Z', privateNote: 'not allowed' };
async function fixture(fn: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(fn);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  return { origin: `http://127.0.0.1:${address.port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
function config(origin: string, timeout = '1000') {
  return readConfig({ NODE_ENV: 'test', TOOLLOOP_API_ORIGIN: origin, TOOLLOOP_MCP_TOKEN: token, TOOLLOOP_TIMEOUT_MS: timeout });
}
const isCode = (code: string) => (e: unknown) => e instanceof CatalogError && e.code === code;

test('config refuses remote, userinfo, path, query, fragment, and invalid token or timeout', () => {
  for (const origin of ['https://example.com', 'http://evil.test', 'http://127.0.0.1:3000/admin', 'http://foo@127.0.0.1:3000', 'http://127.0.0.1:3000?x=1', 'http://127.0.0.1:3000#x']) assert.throws(() => config(origin));
  assert.throws(() => readConfig({ TOOLLOOP_MCP_TOKEN: '' }));
  assert.throws(() => config('http://127.0.0.1:3000', '0'));
  assert.throws(() => readConfig({ NODE_ENV: 'production', TOOLLOOP_MCP_TOKEN: token }));
});
test('list uses fixed GET path, process credential, exact options and strips upstream extras', async (t) => {
  const f = await fixture((req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    assert.equal(parsed.pathname, '/v1/tools');
    assert.equal(parsed.searchParams.get('available'), 'false'); assert.equal(parsed.searchParams.get('limit'), '2');
    assert.equal(parsed.searchParams.get('cursor'), 'opaque_1');
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ items: [row], nextCursor: 'opaque_2', secret: token }));
  }); t.after(f.close);
  const result = await new CatalogClient(config(f.origin)).list({ available: false, limit: 2, cursor: 'opaque_1' });
  const {privateNote: _, ...publicRow} = row;
  assert.deepEqual(result, { items: [publicRow], nextCursor: 'opaque_2' });
});
test('rejects unknown fields and range errors without making an upstream request', async (t) => {
  let calls = 0; const f = await fixture((_req, res) => { calls++; res.end('{}'); }); t.after(f.close);
  const client = new CatalogClient(config(f.origin));
  for (const args of [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { available: 'true' }, { token: 'override' }, { url: 'https://example.com' }, { cursor: '' }]) await assert.rejects(client.list(args), isCode('INVALID_INPUT'));
  assert.equal(calls, 0);
});
test('maps upstream HTTP errors to safe codes and never exposes response body', async (t) => {
  let status = 400; const f = await fixture((_req, res) => { res.statusCode = status; res.end(`secret ${token}`); }); t.after(f.close);
  const client = new CatalogClient(config(f.origin));
  for (const [http, code] of [[400,'BAD_REQUEST'], [401,'UNAUTHENTICATED'], [403,'FORBIDDEN'], [429,'RATE_LIMITED'], [503,'UPSTREAM_ERROR']] as const) {
    status = http; await assert.rejects(client.list({}), (e: unknown) => isCode(code)(e) && !String(e).includes(token));
  }
});
test('rejects redirects before following and rejects invalid successful payloads', async (t) => {
  let mode = 'redirect'; let target = 0;
  const f = await fixture((req, res) => { if (req.url?.startsWith('/target')) { target++; res.end('{}'); return; } if (mode === 'redirect') { res.writeHead(302,{location:'/target'}); res.end(); } else if (mode === 'oversize') { res.end('x'.repeat(1024*1024 + 1)); } else { res.end(mode === 'invalid' ? '{' : JSON.stringify({items:[{...row, available:'wrong'}],nextCursor:null})); } }); t.after(f.close);
  const client = new CatalogClient(config(f.origin)); await assert.rejects(client.list({}), isCode('UPSTREAM_ERROR')); assert.equal(target,0);
  for (const next of ['invalid','schema','oversize']) { mode = next; await assert.rejects(client.list({}), isCode('INVALID_RESPONSE')); }
});
test('bounds upstream response time', async (t) => {
  const f = await fixture((_req, _res) => { /* deliberately no response */ }); t.after(f.close);
  await assert.rejects(new CatalogClient(config(f.origin,'100')).list({}), isCode('TIMEOUT'));
});
