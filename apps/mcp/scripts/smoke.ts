import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { catalogOutput } from '../src/catalog.js';
import { readConfig } from '../src/config.js';

// Explicitly opt in: the running API can only be loopback and must be a seeded local demo.
const cfg = readConfig();
const client = new Client({ name:'toolloop-mcp-smoke', version:'0.1.0' });
const transport = new StdioClientTransport({
  command:process.execPath,
  args:[fileURLToPath(new URL('../dist/index.js',import.meta.url))],
  env:{ NODE_ENV:'test', TOOLLOOP_API_ORIGIN:cfg.origin, TOOLLOOP_MCP_TOKEN:cfg.token, TOOLLOOP_TIMEOUT_MS:String(cfg.timeoutMs) },
  stderr:'pipe',
});
try {
  await client.connect(transport);
  const tools = await client.listTools();
  assert.deepEqual(tools.tools.map(t=>t.name),['consultar_ferramentas']);
  const a = await client.callTool({name:'consultar_ferramentas',arguments:{limit:1}});
  assert.equal(a.isError ?? false,false);
  const first = catalogOutput.parse(a.structuredContent);
  assert.equal(first.items.length,1); assert(first.nextCursor);
  const b = await client.callTool({name:'consultar_ferramentas',arguments:{limit:1,cursor:first.nextCursor}});
  assert.equal(b.isError ?? false,false);
  const second = catalogOutput.parse(b.structuredContent);
  assert.equal(second.items.length,1); assert.notEqual(first.items[0]?.id, second.items[0]?.id);
  console.log(JSON.stringify({ protocol:'stdio', exposedTools:tools.tools.map(t=>t.name), firstPageItems:first.items.length, secondPageItems:second.items.length, distinctPages:true, outcome:'PASS' }));
} finally { await client.close(); }
