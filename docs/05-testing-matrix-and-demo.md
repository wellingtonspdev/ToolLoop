# 05 — Matriz de Testes de Aceite (A1–A9), CI e Roteiro de Demo

## 1. Diretrizes de Teste em Banco Real

- Todos os testes de integração/concorrência (`A1`–`A9`) rodam contra **PostgreSQL 16 real** (nunca SQLite ou mocks de Prisma).
- O driver `@prisma/adapter-pg` utiliza `new Pool({ connectionString, max: 20 })` e a API de teste faz `await app.listen(0, '127.0.0.1')` para que chamadas em `Promise.all` disputem locks em conexões TCP e sessões PostgreSQL distintas.
- A suíte de integração roda com `jest --config jest.integration.config.ts --runInBand` para evitar colisão de `TRUNCATE` entre arquivos de teste mantendo paralelismo real dentro de cada cenário.
- Falhas internas (`A5`, `A6`, `A7`) são simuladas exclusivamente por injeção de dependência (`Test.createTestingModule(...).overrideProvider(...)`), sem endpoints ou flags de sabotagem em runtime.

## 2. Matriz A1–A9 Mapeada

| ID | Arquivo de Teste | Cenário e Asserções Obrigatórias |
| --- | --- | --- |
| **A1** | `tests/integration/a1-loan-lifecycle.spec.ts` | Reserva → retirada → devolução; datas preenchidas; ferramenta volta a `available=true`; exatamente 1 recibo `loan.checked_out` e 1 `loan.returned`. |
| **A2** | `tests/integration/a2-concurrent-reservations.spec.ts` | Duas reservas simultâneas (`Promise.all`) para o mesmo `toolId` com chaves distintas: uma `201`, outra `409 TOOL_UNAVAILABLE`, 1 única linha ativa em `loans`, chave do `409` não persistida. |
| **A3** | `tests/integration/a3-idempotency-concurrency-replay.spec.ts` | Duas requisições simultâneas com mesma `Idempotency-Key` e mesmo payload → ambas `201` com mesmo `loan.id` e 1 mutação; replay após mudança de estado devolve resposta original; mesma chave com outro payload/rota → `409 IDEMPOTENCY_KEY_REUSED`. |
| **A4** | `tests/integration/a4-lost-return-retry.spec.ts` | `POST /v1/loans/:id/return` repetido com mesma chave `K1` → mesmo `200` e 1 único `OutboxEvent` (`loan.returned`); tentativa com nova chave `K2` → `409 INVALID_LOAN_STATE`. |
| **A5** | `tests/integration/a5-atomic-rollback-on-fault.spec.ts` | `overrideProvider(OutboxRepository)` lança erro após mutação do `Loan`: rollback reverte `Loan`, `OutboxEvent` e `IdempotencyRecord`; retry com mesma chave após normalizar comita 1 única vez. |
| **A6** | `tests/integration/a6-worker-offline-and-retry.spec.ts` | Worker desligado durante devolução: API retorna `200`, libera ferramenta imediatamente no catálogo e mantém evento `PENDING`. Worker religa, falha 1 vez com erro transitório injetado, aplica backoff e persiste 1 único `EventReceipt`. |
| **A7** | `tests/integration/a7-lease-expiry-and-dead-letter.spec.ts` | Subcaso 1: Worker 1 trava além de `lease_until`, Worker 2 assume e conclui, Worker 1 acorda com `lease_token` antigo e não sobrescreve nem duplica recibo. Subcaso 2: falhas até esgotar tentativas (incluindo crash na última tentativa recuperado pelo `LeaseReaperService`) marcam `DEAD` em `GET /v1/admin/jobs/summary`. |
| **A8** | `tests/integration/a8-authz-and-validation.spec.ts` | Sem token `401`; papel incorreto `403`; empréstimo de outro membro `404` (consulta e cancelamento); payload com campo desconhecido ou `Idempotency-Key` ausente/inválida `400`; zero efeito colateral no banco. |
| **A9** | `tests/integration/a9-readiness-and-clean-boot.spec.ts` | Banco inacessível/timeout → `/healthz` `200` e `/readyz` `503 SERVICE_UNAVAILABLE`; validação em CI partindo de banco vazio (`migrate deploy` + `seed` + `A1`–`A9`). |

## 3. Roteiro de Demonstração Local (60–90s)

1. `pnpm setup:env && docker compose up -d --build`
2. `pnpm db:migrate && pnpm db:seed`
3. Reservar ferramenta como `MEMBER_1` (`POST /v1/loans` com `Idempotency-Key: demo-res-1`) → `201 RESERVED`.
4. Confirmar retirada como `OPERATOR` (`POST /v1/loans/:id/pickup` com `Idempotency-Key: demo-pick-1`) → `200 CHECKED_OUT`.
5. Pausar worker: `docker compose stop worker`.
6. Devolver ferramenta (`POST /v1/loans/:id/return` com `Idempotency-Key: demo-ret-1`) e repetir a mesma chamada → ambas `200 RETURNED`.
7. Consultar `GET /v1/tools?available=true` (ferramenta já disponível) e `GET /v1/admin/jobs/summary` (`PENDING: 1, PROCESSED: 1`).
8. Religar worker: `docker compose start worker`.
9. Consultar `GET /v1/loans/:id` e `GET /v1/admin/jobs/summary` (`PENDING: 0, PROCESSED: 2` e exatamente 2 recibos únicos).
