import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { readConfig } from './config.js';
import { createCatalogServer } from './server.js';

async function main(): Promise<void> {
  const config = readConfig();
  await serveStdio(() => createCatalogServer(config));
}
main().catch(() => {
  console.error('ToolLoop MCP could not start. Check the local configuration.');
  process.exitCode=1;
});
