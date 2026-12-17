# ToolLoop MVP Implementation Plan

**Goal:** Implementar o monorepo ToolLoop (`apps/api`, `apps/worker`, `packages/contracts`, `packages/database`) com garantias transacionais em PostgreSQL, idempotência HTTP, Transactional Outbox com Lease/Reaper e cobertura integral da matriz de aceite `A1`–`A9`.

**Architecture:** Monólito modular HTTP em NestJS 11 + processo Worker headless NestJS separado compartilhando um único banco PostgreSQL 16 via Prisma 7 (`@prisma/adapter-pg` com `pg.Pool`). Fronteiras físicas impostas via `pnpm workspaces` e atomicidade garantida por `TransactionalIdempotencyRunner` (`pg_advisory_xact_lock` em `READ COMMITTED`), índice único parcial de empréstimos ativos e fila Outbox com `FOR UPDATE SKIP LOCKED` + fencing `lease_token`.

**Tech Stack:** Node.js 22 LTS, TypeScript 5.8 (`strict`), `pnpm 10`, NestJS 11, Prisma 7 (`prisma-client` CJS + `partialIndexes` + `@prisma/adapter-pg`), PostgreSQL 16, Docker Compose, Jest 29, Supertest, `@nestjs/swagger`, GitHub Actions.

---

### Task 1: Workspace Foundation, Tooling Boundaries & Docker Compose

**Files:**
- Create: `pnpm-workspace.yaml`
- Create: `package.json`
- Create: `tsconfig.base.json`
- Create: `eslint.config.mjs`
- Create: `docker-compose.yml`
- Create: `.env.example`
- Create: `scripts/setup-env.ts`

**Steps:**
1. Configurar `pnpm-workspace.yaml` com `packages: ['apps/*', 'packages/*']` e `catalog:` fixando versões compatíveis de `@nestjs/*`, `prisma`, `@prisma/client`, `@prisma/adapter-pg`, `pg`, `typescript`, `jest`, `ts-jest`, `supertest`, `class-validator`, `class-transformer` e `tsx`.
2. Configurar `eslint.config.mjs` proibindo imports cruzados entre `apps/api` e `apps/worker` e proibindo NestJS/Prisma dentro de `packages/contracts`.
3. Criar `docker-compose.yml` expondo `postgres` (`127.0.0.1:5432:5432`), `api` (`127.0.0.1:3000:3000`) e `worker` (sem portas publicadas).
4. Criar `scripts/setup-env.ts` gerando `.env` local (ignorado no Git) com tokens aleatórios de 32 bytes hex para `DEMO_MEMBER_1_TOKEN`, `DEMO_MEMBER_2_TOKEN` e `DEMO_OPERATOR_TOKEN`.
5. Verificar com `pnpm install` e `pnpm setup:env`, e comitar: `chore: initialize pnpm monorepo workspace and local compose`.

---

### Task 2: Shared Contracts & Deterministic Request Fingerprinting (`@toolloop/contracts`)

**Files:**
- Create: `packages/contracts/package.json`
- Create: `packages/contracts/tsconfig.json`
- Create: `packages/contracts/src/enums.ts`
- Create: `packages/contracts/src/errors.ts`
- Create: `packages/contracts/src/events.ts`
- Create: `packages/contracts/src/fingerprint.ts`
- Create: `packages/contracts/src/cursor.ts`
- Create: `packages/contracts/src/index.ts`
- Test: `tests/unit/contracts-fingerprint-cursor.spec.ts`

**Steps:**
1. Escrever testes unitários falhando para:
   - `computeRequestFingerprint(method, resolvedPath, body)`: ordenação recursiva determinística de chaves JSON, equivalência entre `undefined` e `{}` para rotas sem corpo, hashes distintos para rotas ou payloads distintos.
   - `encodeCursor` / `decodeCursor`: Base64URL opaco rejeitando JSON truncado ou campos ausentes.
   - Validação de `Idempotency-Key` (`^[\x21-\x7E]{1,128}$`).
2. Rodar `pnpm test:unit` e confirmar falha inicial.
3. Implementar `@toolloop/contracts` sem nenhuma dependência externa de runtime (apenas `node:crypto`).
4. Rodar `pnpm test:unit` e confirmar verde.
5. Comitar: `feat(contracts): add domain enums, error codes, event schemas, and canonical fingerprint`.

---

### Task 3: Database Package, Prisma 7 Schema, Partial Index Migration & Seed (`@toolloop/database`)

**Files:**
- Create: `packages/database/package.json`
- Create: `packages/database/tsconfig.json`
- Create: `packages/database/prisma.config.ts`
- Create: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/seed.ts`
- Create: `packages/database/src/prisma.service.ts`
- Create: `packages/database/src/prisma.module.ts`
- Create: `packages/database/src/index.ts`
- Test: `tests/integration/db-constraints.spec.ts`

**Steps:**
1. Configurar `schema.prisma` exatamente conforme `docs/02-data-model-and-invariants.md` (`provider = "prisma-client"`, `moduleFormat = "cjs"`, `previewFeatures = ["partialIndexes"]`).
2. Gerar migration inicial e anexar a constraint SQL `loans_timestamps_coherence_chk`.
3. Implementar `PrismaService` instanciando `pg.Pool({ connectionString, max: 20 })` + `new PrismaPg(pool)` com `onModuleInit` e `onModuleDestroy` fechando `this.$disconnect()` e `pool.end()`.
4. Implementar `seed.ts` idempotente (`upsert`) criando 2 `MEMBER`s fictícios, 1 `OPERATOR` fictício e 6 unidades físicas de ferramentas (`FUR-001`, `PAR-001`, `SER-001`, `ESQ-001`, `MAR-001`, `MUL-001`) com UUIDs fixos documentados.
5. Escrever e rodar `tests/integration/db-constraints.spec.ts` provando que o PostgreSQL bloqueia dois `loans` `RESERVED`/`CHECKED_OUT` para o mesmo `tool_id`, mas permite novo `RESERVED` após `RETURNED` ou `CANCELED`.
6. Comitar: `feat(database): add Prisma 7 schema, partial unique index, and deterministic seed`.

---

### Task 4: API Bootstrap, Structured JSON Logging, Error Filter & Health/Readiness (`A9`)

**Files:**
- Create: `apps/api/package.json`
- Create: `apps/api/tsconfig.json`
- Create: `apps/api/src/common/request-id.middleware.ts`
- Create: `apps/api/src/common/domain-errors.ts`
- Create: `apps/api/src/common/all-exceptions.filter.ts`
- Create: `apps/api/src/health/health.controller.ts`
- Create: `apps/api/src/health/health.module.ts`
- Create: `apps/api/src/app.module.ts`
- Create: `apps/api/src/main.ts`
- Test: `tests/integration/a9-readiness-and-clean-boot.spec.ts`

**Steps:**
1. Escrever teste `a9-readiness-and-clean-boot.spec.ts` validando `GET /healthz -> 200`, `GET /readyz -> 200` com banco ativo, `GET /readyz -> 503 SERVICE_UNAVAILABLE` quando a query ao banco falha/excede `1500ms`, e formato padrão `{"code","message","requestId"}` sem stack trace.
2. Configurar `createApiApp()` reutilizável entre `main.ts` e Supertest com `VersioningType.URI` (`defaultVersion: '1'`), `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, `ConsoleLogger({ json: true })`, `RequestIdMiddleware` e `AllExceptionsFilter`.
3. Marcar `HealthController` com `@Version(VERSION_NEUTRAL)`.
4. Rodar teste `A9` e confirmar verde.
5. Comitar: `feat(api): add versioned bootstrap, JSON logging, error filter, and readiness probe`.

---

### Task 5: Authentication & Role Authorization Guards (`A8` AuthZ)

**Files:**
- Create: `apps/api/src/auth/auth.types.ts`
- Create: `apps/api/src/auth/token-verifier.port.ts`
- Create: `apps/api/src/auth/static-env-token.verifier.ts`
- Create: `apps/api/src/auth/auth.guard.ts`
- Create: `apps/api/src/auth/roles.decorator.ts`
- Create: `apps/api/src/auth/roles.guard.ts`
- Create: `apps/api/src/auth/current-actor.decorator.ts`
- Create: `apps/api/src/auth/auth.module.ts`
- Test: `tests/unit/static-env-token-verifier.spec.ts`

**Steps:**
1. Escrever teste unitário garantindo que `StaticEnvTokenVerifier` lança erro fatal de inicialização se `NODE_ENV === 'production'`, compara tokens com `crypto.timingSafeEqual` (hash SHA-256 de tamanho fixo 32 bytes para evitar vazamento de comprimento) e resolve `{ id, role }`.
2. Implementar `AuthGuard` (`401 UNAUTHENTICATED`) e `RolesGuard` (`403 FORBIDDEN`) registrados globalmente na ordem exata (`APP_GUARD`).
3. Rodar testes unitários e confirmar verde.
4. Comitar: `feat(auth): add timing-safe local bearer auth and role guards with production fail-fast`.

---

### Task 6: Tools Catalog Endpoint with Derived Availability & Keyset Cursor

**Files:**
- Create: `apps/api/src/catalog/dto/list-tools-query.dto.ts`
- Create: `apps/api/src/catalog/catalog.repository.ts`
- Create: `apps/api/src/catalog/catalog.service.ts`
- Create: `apps/api/src/catalog/catalog.controller.ts`
- Create: `apps/api/src/catalog/catalog.module.ts`
- Test: `tests/integration/catalog-pagination.spec.ts`

**Steps:**
1. Escrever teste de integração para `GET /v1/tools`: paginação estável (`limit` default 20, max 50, `cursor` `(tag, id)`), filtro `available=true` e `available=false` refletindo empréstimos `RESERVED`/`CHECKED_OUT` em tempo real.
2. Implementar `CatalogModule` sem coluna mutável de disponibilidade (usando relação Prisma `loans: { none: { status: { in: ['RESERVED', 'CHECKED_OUT'] } } }`).
3. Rodar teste e confirmar verde.
4. Comitar: `feat(catalog): implement tools listing with derived availability and keyset pagination`.

---

### Task 7: Transactional Idempotency Engine & Pipes (`A3`, `A5`)

**Files:**
- Create: `apps/api/src/idempotency/idempotency-key.pipe.ts`
- Create: `apps/api/src/idempotency/empty-body.pipe.ts`
- Create: `apps/api/src/idempotency/idempotency.repository.ts`
- Create: `apps/api/src/idempotency/transactional-idempotency.runner.ts`
- Create: `apps/api/src/idempotency/idempotency.module.ts`

**Steps:**
1. Implementar `IdempotencyKeyPipe` (`400 IDEMPOTENCY_KEY_REQUIRED` quando ausente/vazia; `400 VALIDATION_ERROR` fora de ASCII imprimível `1..128`) e `EmptyBodyPipe` (`400 VALIDATION_ERROR` se body contiver chaves).
2. Implementar `TransactionalIdempotencyRunner` com `prisma.$transaction(..., { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5000, timeout: 10000 })` e `SELECT pg_advisory_xact_lock(hashtextextended(${lockScope}, 0))`.
3. Garantir que respostas de erro lançadas pelo callback abortem a transação antes de `idempotencyRepo.save`.
4. Comitar: `feat(idempotency): add advisory-locked transactional idempotency runner and validation pipes`.

---

### Task 8: Loans Lifecycle, Outbox Enqueue & Acceptance Tests `A1`–`A5`, `A8`

**Files:**
- Create: `apps/api/src/loans/dto/create-loan.dto.ts`
- Create: `apps/api/src/loans/dto/list-loans-query.dto.ts`
- Create: `apps/api/src/loans/loans.repository.ts`
- Create: `apps/api/src/loans/outbox.repository.ts`
- Create: `apps/api/src/loans/loans.service.ts`
- Create: `apps/api/src/loans/loans.controller.ts`
- Create: `apps/api/src/loans/loans.module.ts`
- Test: `tests/integration/a1-loan-lifecycle.spec.ts`
- Test: `tests/integration/a2-concurrent-reservations.spec.ts`
- Test: `tests/integration/a3-idempotency-concurrency-replay.spec.ts`
- Test: `tests/integration/a4-lost-return-retry.spec.ts`
- Test: `tests/integration/a5-atomic-rollback-on-fault.spec.ts`
- Test: `tests/integration/a8-authz-and-validation.spec.ts`

**Steps:**
1. Escrever os testes de integração `A2`, `A3`, `A4`, `A5` e `A8` contra PostgreSQL real (`app.listen(0, '127.0.0.1')` + `Promise.all`).
2. Implementar em `LoansService`:
   - `createLoan`: verifica existência de `Tool` (`404 NOT_FOUND`), insere `Loan` (`RESERVED`), captura `P2002` no índice parcial convertendo para `409 TOOL_UNAVAILABLE`, retorna `201` + `Location: /v1/loans/:id`.
   - `pickupLoan` (`OPERATOR`): update condicional `WHERE id = :id AND status = 'RESERVED'` (`0 rows` → diferencia `404` se inexistente vs `409 INVALID_LOAN_STATE`) + `OutboxRepository.enqueue(tx, 'loan.checked_out')`.
   - `returnLoan` (`OPERATOR`): update condicional `WHERE id = :id AND status = 'CHECKED_OUT'` + `OutboxRepository.enqueue(tx, 'loan.returned')`.
   - `cancelLoan` (`MEMBER` dono): busca `Loan` (`!loan || loan.memberId !== actor.id` → `404 NOT_FOUND` anti-enumeração), update condicional `WHERE id = :id AND status = 'RESERVED'` (`0 rows` → `409 INVALID_LOAN_STATE`), sem outbox.
   - `listLoans` & `getLoanById`: escopo por `memberId` para `MEMBER` (`404` em recurso alheio) e visão global para `OPERATOR`, incluindo `receipts` ordenados em `GET /v1/loans/:id`.
3. Rodar `A2`, `A3`, `A4`, `A5` (com `overrideProvider(OutboxRepository)`) e `A8`, confirmando todos verdes.
4. Comitar: `feat(loans): implement transactional loan commands, outbox enqueue, and A2-A5/A8 tests`.

---

### Task 9: Headless Outbox Worker, Lease Reaper, Fencing & Tests `A1`, `A6`, `A7`

**Files:**
- Create: `apps/worker/package.json`
- Create: `apps/worker/tsconfig.json`
- Create: `apps/worker/src/worker.config.ts`
- Create: `apps/worker/src/outbox-worker.repository.ts`
- Create: `apps/worker/src/receipt.processor.ts`
- Create: `apps/worker/src/lease-reaper.service.ts`
- Create: `apps/worker/src/outbox-poller.service.ts`
- Create: `apps/worker/src/worker.module.ts`
- Create: `apps/worker/src/main.ts`
- Test: `tests/integration/a6-worker-offline-and-retry.spec.ts`
- Test: `tests/integration/a7-lease-expiry-and-dead-letter.spec.ts`

**Steps:**
1. Escrever os testes `A6` e `A7` cobrindo: devolução com worker parado, retry com backoff após falha transitória injetada em `ReceiptProcessor`, zombie worker com `lease_token` substituído (`stale_lease_ignored`), esgotamento até `DEAD` e crash simulado na última tentativa recuperado pelo `LeaseReaperService`.
2. Implementar as 3 queries transacionais (`reapExpiredMaxAttempts`, `claimBatch` com `FOR UPDATE SKIP LOCKED` e `completeJob`/`failJob` com verificação `FOR UPDATE` do `lease_token`) conforme `docs/04-worker-outbox-and-observability.md`.
3. Completar e rodar `A1`, `A6` e `A7` até passarem integralmente.
4. Comitar: `feat(worker): add headless outbox worker with lease fencing, crash reaper, and A1/A6/A7 tests`.

---

### Task 10: Operator Job Metrics Endpoint (`/v1/admin/jobs/summary`)

**Files:**
- Create: `apps/api/src/admin/admin-jobs.controller.ts`
- Create: `apps/api/src/admin/admin-jobs.service.ts`
- Create: `apps/api/src/admin/admin.module.ts`

**Steps:**
1. Adicionar cobertura de `/v1/admin/jobs/summary` em `A7` e `A8` (`403` para `MEMBER`, `200` para `OPERATOR` retornando sempre as 4 chaves `PENDING`, `PROCESSING`, `PROCESSED`, `DEAD` zeradas por default, sem expor payloads).
2. Implementar `AdminModule` agregando `groupBy({ by: ['status'], _count: true })` em `outbox_events`.
3. Rodar suíte completa `A1`–`A9` e confirmar verde.
4. Comitar: `feat(admin): add operator outbox summary metrics endpoint`.

---

### Task 11: OpenAPI Documentation (`/docs`) & GitHub Actions CI

**Files:**
- Modify: `apps/api/src/main.ts` (adicionar `SwaggerModule` com Bearer Auth e header `Idempotency-Key`)
- Create: `.github/workflows/ci.yml`
- Create: `Dockerfile`

**Steps:**
1. Anotar DTOs e controllers com `@ApiTags`, `@ApiBearerAuth`, `@ApiHeader({ name: 'Idempotency-Key' })` e `@ApiResponse` alinhados ao contrato real.
2. Criar `Dockerfile` multi-stage para `apps/api` e `apps/worker` compatível com `docker-compose.yml`.
3. Criar `.github/workflows/ci.yml` com container `postgres:16-alpine`, `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm db:migrate:deploy`, `pnpm db:seed`, `pnpm test:unit` e `pnpm test:integration` (`--runInBand`).
4. Comitar: `ci: add OpenAPI docs, multi-stage Dockerfile, and PostgreSQL CI workflow`.

---

### Task 12: Clean-Room End-to-End Verification & Final README Demo Audit

**Files:**
- Modify: `README.md` (conferir comandos finais, exemplos cURL reproduzíveis e tempos do roteiro de 60–90s)

**Steps:**
1. Derrubar volumes locais (`docker compose down -v`), subir ambiente limpo (`pnpm setup:env && docker compose up -d --build`), rodar `migrate deploy` + `seed` e executar o roteiro completo de 60–90s (`stop worker` → replay `return` → `start worker`).
2. Rodar `pnpm lint && pnpm typecheck && pnpm test` garantindo 100% dos testes `A1`–`A9` verdes sem handles abertos.
3. Comitar: `docs: finalize reproducible 60-90s demo runbook and OpenAPI examples`.
