# 06 — Revisão técnica e fronteira de publicação (24/12/2026)

## Escopo e rastreabilidade

O MVP representa uma oficina comunitária fictícia. A documentação de estados, dados, contratos, worker e testes está nas seções [01](01-stack-and-monorepo.md), [02](02-data-model-and-invariants.md), [03](03-http-contract-and-idempotency.md), [04](04-worker-outbox-and-observability.md) e [05](05-testing-matrix-and-demo.md). O projeto não replica qualquer aplicação comercial. Não inclui experiência de produção simulada.

| Requisito | Implementação e verificação |
| --- | --- |
| Catálogo e filtro de disponibilidade | Unidade física, cursor estável, disponibilidade derivada por ausência de loan ativo; testes de paginação. |
| Reserva, retirada, devolução, cancelamento | `LoansService`; transições condicionais no repositório, máquina de estados e CHECK de datas no banco; A1/A8 e `db-constraints`. |
| Exclusão mútua de reservas | Índice SQL parcial `loans_active_tool_uidx` sobre unidade ativa; A2 com requisições simultâneas. |
| Idempotência por ator e chave | SHA256 de método, rota resolvida e JSON canônico; transação ReadCommitted + advisory lock, replay do status/body/Location, conflito em fingerprint diferente; A3/A4. |
| Atomicidade | Loan, registro de chave e evento da outbox na mesma transação, rollback em falha simulada; A5. |
| Disponibilidade sem consumidor | A devolução conclui na API; worker reprocessa após falha, sem impedir liberação da unidade; A6. |
| Lease, fencing e dead letter | Claim `SKIP LOCKED`, token por lease, recuperação e reaper de lease final; A7. |
| Autorização e revisão de dados | Papéis MEMBER/OPERATOR, identidade de seed, consultas restritas, 400/401/403/404; A8. |
| Health, readiness e OpenAPI | `/healthz`, `/readyz`, `/docs` e `/docs-json`; A9. |

## Revisão do problema de fuso horário

O PostgreSQL 18.1 local foi inicializado com `TimeZone=America/Sao_Paulo` em um cluster isolado, sem tocar bancos existentes. Antes da correção, a inspeção por SQL observou `available_at` cerca de três horas no futuro em relação a `now()` (por exemplo, `19:47:38-03` versus `16:48:06-03`). Como o claim filtra `available_at <= NOW()`, as reservas/devoluções emitiam eventos, mas estes não eram consumidos. Os testes A1, A6 e A7 falharam de forma coerente: zero recibos ou tentativas, e lease não adquirido.

O pool do `PrismaService` (compartilhado por API e worker) passa `options: '-c timezone=UTC'` a cada conexão; o seed faz o mesmo. Nenhuma mudança foi aplicada ao timezone global, schema ou dados dos bancos existentes. A regressão de A1 verifica explicitamente sessão UTC, `available_at` próximo do relógio do banco e ambos os recibos do ciclo de empréstimo. O caso falhou antes da opção UTC (esperado UTC, recebido America/Sao_Paulo), depois passou sem aumentar timeout. A CI PG16 configura apenas o banco de teste efêmero com timezone padrão America/Sao_Paulo, para exercitar a mesma situação.

```mermaid
flowchart LR
  A[POST /loans/:id/return] --> B[API NestJS]
  B --> C[(PostgreSQL: sessão UTC)]
  C -->|commit loan + outbox + chave| D[200 RETURNED]
  C -->|claim quando available_at <= NOW| E[Worker separado: sessão UTC]
  E -->|fencing token + recibo único| C
```

## Acesso de demonstração x produção

O backend não está publicado como serviço público. A configuração do GitHub não tinha homepage de deploy, Pages habilitado ou deployments ao revisar. O modo nativo agora ouve `127.0.0.1` por padrão. O container usa bind interno `0.0.0.0`, mas portas do Compose permanecem ligadas somente ao loopback. A autenticação estática é deliberadamente restrita ao ambiente local de desenvolvimento/teste, e a configuração de produção falha fechado. Não publique portas administrativas nem conecte este modo a usuários reais.

A vitrine pode apresentar publicamente arquitetura, exemplos HTTP, código-fonte e uma demonstração gravada com dados sintéticos. Isso não exige manter banco, API ou worker na internet. Um serviço real precisaria de provedor de autenticação com autorização por usuário, TLS, gerenciamento de segredos, isolamento de dados, rate limiting, política de retenção de idempotência, observabilidade operacional e procedimentos para eventos mortos. Nenhum desses compromissos está incluído no MVP.
## Evidência observada em 24/12/2026

Ambiente de revisão isolado: Node.js 24.22.0, PostgreSQL 18.1 instalado localmente com default America/Sao_Paulo e sessões PostgreSQL de aplicação UTC, migração executada sobre bancos vazios e seed fictício. O ambiente alvo do projeto continua Node.js 22 / PostgreSQL 16 (`Docker Compose` e CI). A execução Docker não foi repetida nesta revisão porque o daemon estava parado; `docker compose config -q` validou a configuração (exit 0). A CI PG16 deve confirmar a revisão no runner Linux após publicação.

- Red/green A1: sem fix, sessão America/Sao_Paulo; com fix, teste passa e dois recibos persistidos.
- `pnpm test`: 21 testes unitários + 21 de integração (11 suítes de integração), 42/42 aprovados.
- `pnpm lint`, `pnpm typecheck`, `pnpm build`: exit 0.
- Smoke do ponto de entrada compilado: `/readyz` e `/docs-json` 200, duas reservas HTTP concorrentes 201/409 `TOOL_UNAVAILABLE`, replay 201 com mesmo empréstimo e Location, retirada/devolução/replay 200, nova chave de devolução 409 `INVALID_LOAN_STATE`. Com worker parado, unidade disponível enquanto 2 eventos permanecem `PENDING`; após iniciar o worker, 2 `PROCESSED`, 0 `PENDING` e dois recibos distintos. Membro obtém 403 no endpoint administrativo. A igualdade dos campos/valores do replay foi confirmada por `assert.deepEqual`; a ordem textual das chaves JSON não é garantida pelo armazenamento JSONB.

[Resultados HTTP observados (JSON sanitizado)](demo-observed-2026-12-24.json). O arquivo é evidência de uma execução local gravada, sem bearer tokens, UUIDs ou dados de terceiros; não é endpoint ao vivo.
### Typecheck em checkout limpo

Os pacotes workspace contracts e database exportam tipos pelos arquivos dist/index.d.ts. O comando raiz pnpm typecheck compila essas duas dependências primeiro (inclusive a geração Prisma), e então executa o typecheck estrito de todos os workspaces. Isso evita dependência de artefatos de build locais ignorados pelo Git.
