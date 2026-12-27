# 07 — ToolLoop MCP: catálogo de ferramentas para assistentes de IA

O adaptador expõe **uma ferramenta, somente leitura**, através do Model Context Protocol (MCP). O objetivo é demonstrar integração de uma ferramenta para agentes com uma API REST transacional existente, validação, autenticação e testes; não é uma integração fiscal, um produto hospedado ou um serviço multi-tenant.

```mermaid
flowchart LR
  C[Cliente MCP / Inspector] <-->|JSON-RPC stdio| M[ToolLoop MCP · TypeScript + Zod]
  M -->|GET /v1/tools · Bearer local| A[API NestJS · AuthGuard]
  A --> D[(PostgreSQL · catálogo e empréstimos)]
  A -->|Página validada| M
```

## Interface

`consultar_ferramentas`:

| Entrada | Regra |
|---|---|
| `available` | boolean opcional; omitido lista todas as unidades |
| `limit` | inteiro entre 1 e 50; padrão 20 |
| `cursor` | cursor Base64URL opaco da resposta anterior; opcional |

A saída estruturada contém `items` (id, tag, name, category, available, createdAt) e `nextCursor` (string ou null). O texto também contém o JSON para clientes que não exibem conteúdo estruturado. A próxima página reaproveita o cursor; não há busca textual ou operações de escrita. O catálogo original deriva a disponibilidade de empréstimos ativos.

## Segurança e limites

- `apps/mcp` é um processo local lançado pelo host MCP. Sem listener público, sem conexão direta ao PostgreSQL e sem exposição de endpoints administrativos.
- A URL base é configurada pelo operador do processo e restrita a HTTP loopback (`127.0.0.1` ou `::1`). O destino é fixo: GET `/v1/tools`; redirecionamentos não são seguidos.
- O token de demonstração **MEMBER** deve vir de ambiente privado (`TOOLLOOP_MCP_TOKEN`), nunca de argumentos do modelo; não imprimir, versionar ou enviar tokens reais. Papéis e autorização continuam na API. O adaptador não comprova OAuth, isolamento multi-tenant ou autorização de produção.
- Configuração somente em desenvolvimento/teste; entradas desconhecidas e limites inválidos são rejeitados; resposta validada, no máximo 50 itens e 1 MiB, timeout entre 50 e 10.000 ms (padrão 3.000 ms). Mensagens controladas para 400, 401, 403, 429, falhas, timeout, JSON inválido. Corpos de erro e detalhes internos não são repassados.
- `readOnlyHint` informa o host, mas não substitui a restrição de método e rota. Operações administrativas e mutações não existem na lista de ferramentas.
- Não depende de crédito de LLM. A integração real foi testada por um cliente MCP e Inspector, não por chamadas à API do Claude. No ambiente de produção, seriam necessários identidade/autorização reais e análise de segurança separada.

## Executar localmente

1. Node.js 22+ e pnpm 10.27.0, conforme o repositório. Instale dependências e inicialize o banco de demonstração seguindo o README geral. Inicie a API local (ex. `pnpm --filter @toolloop/api start` após `pnpm build`).
2. Defina `TOOLLOOP_API_ORIGIN=http://127.0.0.1:3000`, `NODE_ENV=development`, e `TOOLLOOP_MCP_TOKEN` igual ao token **MEMBER** de demonstração existente no ambiente privado. A porta deve coincidir com a API. Não use token de operador nem dados reais.
3. `pnpm --filter @toolloop/mcp build`; depois `pnpm --filter @toolloop/mcp start`. O processo aguarda mensagens em stdin; stdout é reservado ao protocolo.
4. Configure um host MCP local: comando `node`, argumentos `["/caminho/absoluto/para/ToolLoop/apps/mcp/dist/index.js"]`, e as variáveis acima no local seguro do host. Não inclua valores secretos em configurações versionadas.

### Teste automático e Inspector

- `pnpm test:mcp`: fixture HTTP local e cliente stdio real exercitam contrato, autorização negada, timeout, redirect, paginação e tentativas de ferramentas não disponibilizadas.
- `pnpm smoke:mcp`: com API local iniciada e banco fictício sem dados de terceiros, valida descoberta e duas páginas distintas via MCP real.
- `pnpm test`: testes anteriores (21 unitários + 21 integração PostgreSQL) mais os sete testes MCP.
- Inspector CLI (Node 22.23.4+ ou 24.22.1+ para versão **2.21.0**) com token **somente de fixture**:

```sh
npx --yes @modelcontextprotocol/inspector@2.21.0 --cli node apps/mcp/dist/index.js \
  -e NODE_ENV=test -e TOOLLOOP_API_ORIGIN=http://127.0.0.1:3000 \
  -e TOOLLOOP_MCP_TOKEN=TOKEN_FICTICIO_CONFIGURADO_NA_API \
  --method tools/list --strict
npx --yes @modelcontextprotocol/inspector@2.21.0 --cli node apps/mcp/dist/index.js \
  -e NODE_ENV=test -e TOOLLOOP_API_ORIGIN=http://127.0.0.1:3000 \
  -e TOOLLOOP_MCP_TOKEN=TOKEN_FICTICIO_CONFIGURADO_NA_API \
  --method tools/call --tool-name consultar_ferramentas --tool-arg limit=1 available=true
```

O Inspector possui armazenamento próprio de segredos; siga as [instruções de segurança oficiais](https://github.com/modelcontextprotocol/inspector) e use somente dados de demonstração. A referência do servidor é o [SDK oficial TypeScript v2](https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server).

## Evidência de validação — 26/12/2026 (Brasília)

Em checkout isolado sobre `964b371`, Node 24.24.0, pnpm 10.27.0, PostgreSQL 16.16 efêmero com timezone America/Sao_Paulo, dados gerados pelo seed fictício: migração aplicada, lint/typecheck/build aprovados, **49/49** testes (21 unitários, 21 de integração, sete MCP). Smoke na API compilada comprovou duas páginas distintas; o MCP Inspector 2.21.0 descobriu exatamente uma ferramenta em modo estrito e executou uma consulta com `limit=1` e `available=true`. [Evidência sanitizada](mcp-demo-observed-2026-12-26.json). CI foi configurada, ainda não executada em GitHub Actions para este patch. Não houve publicação nem uso de credenciais reais.
