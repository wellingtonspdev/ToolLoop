# 01 — Arquitetura Base, Stack Verificada e Monorepo

## 1. Visão de Componentes e Fronteiras de Pacotes (UML 2.x)

`apps/api` e `apps/worker` são processos independentes e nunca importam código um do outro. Ambos consomem apenas `@toolloop/contracts` (TypeScript puro) e `@toolloop/database` (Prisma 7 + PostgreSQL).

```mermaid
classDiagram
    direction TB

    class ApiApp {
        <<application>>
        +AuthModule
        +HealthModule
        +CatalogModule
        +LoansModule
        +IdempotencyRunner
        +AdminJobsModule
    }

    class WorkerApp {
        <<worker>>
        +LeaseReaperService
        +OutboxPollerService
        +ReceiptProcessor
    }

    class ContractsPkg {
        <<package>>
        +LoanStatus
        +ErrorCode
        +OutboxEventV1
        +CanonicalFingerprint
    }

    class DatabasePkg {
        <<package>>
        +PrismaService
        +PrismaPgAdapter
        +MigrationsAndSeed
    }

    class PostgreSQL16 {
        <<database>>
        +PartialUniqueIndex
        +AdvisoryXactLock
        +SkipLockedQueue
    }

    ApiApp --> ContractsPkg : valida contratos e fingerprint
    ApiApp --> DatabasePkg : transacao ACID unica
    WorkerApp --> ContractsPkg : consome schemas v1
    WorkerApp --> DatabasePkg : claim lease e grava recibo
    DatabasePkg --> ContractsPkg : compartilha enums
    DatabasePkg --> PostgreSQL16 : TCP via PrismaPg
```

## 2. Topologia de Runtime Local (`127.0.0.1` only)

```mermaid
flowchart LR
    Member["MEMBER (Bearer Token)"] -->|"HTTP 127.0.0.1:3000 (/v1)"| API["apps/api (NestJS 11)"]
    Operator["OPERATOR (Bearer Token)"] -->|"HTTP 127.0.0.1:3000 (/v1)"| API
    Probe["Liveness / Readiness"] -->|"GET /healthz, /readyz"| API
    API -->|"ACID Tx: Loan + Outbox + Idempotency"| PG[("PostgreSQL 16 (127.0.0.1:5432)")]
    Worker["apps/worker (Headless Context)"] -->|"FOR UPDATE SKIP LOCKED + Lease"| PG
```

## 3. Stack Tecnológica Verificada

| Camada | Tecnologia | Configuração Oficial Aplicada |
| --- | --- | --- |
| Runtime & Workspace | Node.js 22 LTS + `pnpm 10` | `pnpm-workspace.yaml` com `catalog:` centralizando versões e `workspace:*` entre pacotes locais. |
| API & Worker | NestJS 11 + TypeScript 5.8 (`strict: true`) | `VersioningType.URI` (`defaultVersion: '1'`, `VERSION_NEUTRAL` em `/healthz` e `/readyz`), `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, `@nestjs/swagger` em `/docs` e `ConsoleLogger({ json: true })` nativo. Worker sem HTTP via `NestFactory.createApplicationContext` + `enableShutdownHooks()`. |
| ORM & Driver | Prisma 7 + `@prisma/adapter-pg` + `pg` | Generator `prisma-client` com `output = "../src/generated/prisma"`, `moduleFormat = "cjs"`, `previewFeatures = ["partialIndexes"]` e `prisma.config.ts` (`defineConfig` + `seed: "tsx prisma/seed.ts"`). |
| Banco & Testes | PostgreSQL 16 + Jest + Supertest | Testes de concorrência e falha (`A1`–`A9`) executados com `--runInBand` contra PostgreSQL real usando `pg.Pool({ max: 20 })`. |

## 4. Árvore de Diretórios Alvo

```text
ToolLoop/
├── pnpm-workspace.yaml
├── package.json
├── tsconfig.base.json
├── eslint.config.mjs
├── docker-compose.yml
├── .env.example
├── scripts/
│   └── setup-env.ts
├── packages/
│   ├── contracts/
│   │   ├── package.json
│   │   └── src/
│   │       ├── enums.ts
│   │       ├── errors.ts
│   │       ├── events.ts
│   │       ├── fingerprint.ts
│   │       ├── cursor.ts
│   │       └── index.ts
│   └── database/
│       ├── package.json
│       ├── prisma.config.ts
│       ├── prisma/
│       │   ├── schema.prisma
│       │   ├── migrations/
│       │   └── seed.ts
│       └── src/
│           ├── prisma.service.ts
│           ├── prisma.module.ts
│           └── index.ts
├── apps/
│   ├── api/
│   │   ├── package.json
│   │   └── src/
│   │       ├── main.ts
│   │       ├── app.module.ts
│   │       ├── common/
│   │       ├── auth/
│   │       ├── health/
│   │       ├── idempotency/
│   │       ├── catalog/
│   │       ├── loans/
│   │       └── admin/
│   └── worker/
│       ├── package.json
│       └── src/
│           ├── main.ts
│           ├── worker.module.ts
│           ├── worker.config.ts
│           ├── lease-reaper.service.ts
│           ├── outbox-poller.service.ts
│           ├── outbox-worker.repository.ts
│           └── receipt.processor.ts
├── tests/
│   ├── unit/
│   └── integration/
└── docs/
```

## 5. Architecture Decision Log (ADRs)

- **D1 — Monorepo com `pnpm workspaces`:** Escolhido sobre `package.json` único para garantir fronteiras físicas reais de dependências (`apps/worker` não acessa pacotes HTTP/Swagger; `packages/contracts` permanece livre de NestJS/Prisma).
- **D2 — Autenticação Local Segura:** Bearer tokens aleatórios por ator gerados localmente em `.env` (não versionado) via `pnpm setup:env`, comparados com `crypto.timingSafeEqual` e bloqueados por *fail-fast* se `NODE_ENV` estiver fora de `development` ou `test`. Verificador isolado por interface para suportar JWT futuro sem alterar controllers.
- **D3 — Coordenador Transacional Explícito (`TransactionalIdempotencyRunner`):** Escolhido sobre interceptors RxJS/`AsyncLocalStorage` e sobre stored procedures PL/pgSQL para manter fronteiras ACID explícitas em TypeScript e permitir injeção cirúrgica de falhas via DI nos testes `A5`, `A6` e `A7`.
- **D4 — Prisma 7 com `prisma-client` (`moduleFormat = "cjs"`) e `partialIndexes`:** Elimina binários Rust em containers, evita problemas de hoisting em monorepo `pnpm` e declara o índice parcial de empréstimo ativo diretamente no schema sem *schema drift*.
- **D5 — Ciclo do Worker em 3 Transações Curtas:** Separa `reaper` (leases vencidos na tentativa máxima → `DEAD`), `claim` (`FOR UPDATE SKIP LOCKED` com `lease_token`) e `complete/fail` (fencing por `lease_token` + `EventReceipt` único).
