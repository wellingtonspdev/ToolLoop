import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const token = 'local-fixture-token';
const row = { id:'123e4567-e89b-42d3-a456-426614174000',tag:'DRILL-01',name:'Furadeira',category:'Elétrica',available:true,createdAt:'2026-12-01T00:00:00Z' };
test('real stdio handshake and read-only tool enforce contract and safe errors', async (t) => {
  let calls = 0; let status = 200;
  const server = createServer((req,res) => { calls++; assert.equal(req.method,'GET'); assert(req.url?.startsWith('/v1/tools?')); assert.equal(req.headers.authorization,`Bearer ${token}`); res.statusCode = status; res.setHeader('content-type','application/json'); res.end(JSON.stringify(status===200 ? {items:[row],nextCursor:null} : {secret: token})); });
  await new Promise<void>((resolve)=>server.listen(0,'127.0.0.1',resolve)); const address=server.address(); assert(address && typeof address !== 'string');
  t.after(()=>{server.closeAllConnections();server.close();});
  const client = new Client({name:'toolloop-test',version:'1.0.0'});
  const transport = new StdioClientTransport({command:process.execPath,args:['--import','tsx',fileURLToPath(new URL('../src/index.ts',import.meta.url))],env:{...Object.fromEntries(Object.entries(process.env).filter((e):e is [string,string]=>typeof e[1]==='string')),NODE_ENV:'test',TOOLLOOP_API_ORIGIN:`http://127.0.0.1:${address.port}`,TOOLLOOP_MCP_TOKEN:token},stderr:'pipe'});
  t.after(()=>client.close()); await client.connect(transport);
  const list=await client.listTools(); assert.deepEqual(list.tools.map(x=>x.name),['consultar_ferramentas']); assert.equal(list.tools[0]?.annotations?.readOnlyHint,true);
  const result=await client.callTool({name:'consultar_ferramentas',arguments:{available:true,limit:1}}); assert.equal(result.isError??false,false); assert.deepEqual(result.structuredContent,{items:[row],nextCursor:null});
  const before=calls;
  const invalid=await client.callTool({name:'consultar_ferramentas',arguments:{limit:0}}); assert.equal(invalid.isError,true);
  try { const denied=await client.callTool({name:'admin_jobs',arguments:{}}); assert.equal(denied.isError,true); } catch(e) { assert.match(String(e),/tool|method/i); }
  assert.equal(calls,before);
  status=403; const err=await client.callTool({name:'consultar_ferramentas',arguments:{}}); assert.equal(err.isError,true); assert.match(JSON.stringify(err),/FORBIDDEN/); assert(!JSON.stringify(err).includes(token));
});
