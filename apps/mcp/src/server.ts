import { McpServer } from '@modelcontextprotocol/server';
import { CatalogClient, CatalogError, catalogInput, catalogOutput } from './catalog.js';
import type { CatalogConfig } from './config.js';

export function createCatalogServer(config: CatalogConfig): McpServer {
  const client = new CatalogClient(config);
  const server = new McpServer({name:'toolloop-catalog',version:'0.1.0'});
  server.registerTool('consultar_ferramentas', {
    title:'Consultar ferramentas', description:'Consulta apenas o catálogo da oficina fictícia, com disponibilidade atual e paginação. Não reserva, altera nem administra ferramentas.',
    inputSchema:catalogInput, outputSchema:catalogOutput,
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
  }, async (args) => {
    try {
      const page = await client.list(args);
      return { content:[{type:'text',text:JSON.stringify(page)}],structuredContent:page };
    } catch(e) {
      const message = e instanceof CatalogError ? `${e.code}: ${e.message}` : 'UPSTREAM_ERROR: The local catalog API is unavailable.';
      return {content:[{type:'text',text:message}],isError:true};
    }
  });
  return server;
}
