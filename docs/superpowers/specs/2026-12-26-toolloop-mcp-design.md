# ToolLoop MCP — design aprovado

## Objetivo
Demonstrar um servidor MCP funcional que reutiliza o catálogo da API transacional fictícia ToolLoop. O cliente de IA consulta unidades físicas e disponibilidade sem acesso direto ao banco de dados.

## Alternativas
- Servidor independente sem backend: rápido, mas não prova integração REST real.
- Adaptador em workspace `apps/mcp` (escolhido): reutiliza API, autenticação e testes; não altera regras de empréstimo.
- Expor operações administrativas e mutações: fora do escopo, mais risco e não necessário para demonstrar o protocolo.

## Requisitos e fronteiras
- Node.js >=22, TypeScript ESM, SDK oficial MCP v2, Zod, pnpm. Transporte stdio local; nunca disponibilizar porta MCP pública.
- A única ferramenta `consultar_ferramentas` recebe `available?: boolean`, `limit?: integer 1..50` (padrão 20) e `cursor?: string` opaco. Usa apenas GET `/v1/tools`, retorna `items` e `nextCursor` estruturados. O cursor não é interpretado. Não promete busca textual, mutações nem multi-tenant.
- URL e token são configuração do processo, nunca argumentos do modelo. Apenas HTTP loopback, sem redirecionamentos. Token de demonstração MEMBER, conforme configuração do operador local; não aceita identidade ou credenciais no payload. API continua responsável pelos papéis.
- Timeout finito, erro seguro para validação, 400, 401/403, falha upstream, timeout e JSON inválido. Não incluir credenciais, corpos de erro brutos, stack ou PII em respostas. Resposta somente com dados de catálogo permitidos.
- Testes de protocolo stdio reais, fixture sintética para falhas e smoke contra API real local quando disponível. Documentação de execução/Inspector e CI com verificações. Nenhuma nova hospedagem, LLM pago ou integração externa.
- Não alterar schema, API, worker, banco existente ou credenciais.
