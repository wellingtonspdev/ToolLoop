# ToolLoop — API Transacional de Empréstimo de Ferramentas

> **Status:** MVP implementado para demonstração local, com ambiente Docker Compose e CI PostgreSQL 16; não é serviço de produção.

**ToolLoop** é um backend modular para gerenciamento de empréstimos de ferramentas físicas unitárias em uma oficina comunitária. O foco de engenharia do projeto não é um CRUD convencional: ele demonstra **consistência transacional em PostgreSQL, prevenção de condições de corrida sob concorrência real, idempotência HTTP determinística e processamento assíncrono resiliente via Transactional Outbox com Lease e Fencing Token**.

---

## Executive Summary (EN)

**ToolLoop** is a reliability-focused backend system built with **Node.js 22 LTS, TypeScript (strict), NestJS 11, Prisma 7 (`@prisma/adapter-pg`), and PostgreSQL 16** in a `pnpm` monorepo (`apps/api`, `apps/worker`, `packages/contracts`, `packages/database`).

Key engineering guarantees:
1. **Zero Double-Booking:** Enforced at the database level via a PostgreSQL partial unique index on active loans (`RESERVED`, `CHECKED_OUT`) per physical tool unit.
2. **Deterministic HTTP Idempotency:** Mutations (`reserve`, `pickup`, `return`, `cancel`) execute inside a single `READ COMMITTED` ACID transaction coordinated with `pg_advisory_xact_lock`, atomically committing domain state, idempotency response records, and outbox events. Failed mutations (`4xx`/`5xx`) roll back completely without consuming keys.
3. **Resilient Outbox Worker:** A headless NestJS worker claims batches via `FOR UPDATE SKIP LOCKED` with time-bounded leases and fencing tokens (`lease_token`), retries transient failures with backoff, converts crashed max-attempt leases to `DEAD` via an explicit reaper step, and guarantees **at most one persisted `EventReceipt` per domain event** even if the worker stalls or crashes mid-flight.

---

## 1. Arquitetura de Componentes e Pacotes (UML 2.x)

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

---

## 2. Modelo Entidade-Relacionamento (UML ER)

```mermaid
erDiagram
    USERS ||--o{ LOANS : "member_id"
    USERS ||--o{ IDEMPOTENCY_RECORDS : "actor_id"
    TOOLS ||--o{ LOANS : "tool_id"
    LOANS ||--o{ OUTBOX_EVENTS : "loan_id"
    LOANS ||--o{ EVENT_RECEIPTS : "loan_id"
    OUTBOX_EVENTS ||--o| EVENT_RECEIPTS : "event_id (1:1)"

    USERS {
        uuid id PK
        varchar name
        enum role "MEMBER | OPERATOR"
        timestamptz created_at
    }
    TOOLS {
        uuid id PK
        varchar tag UK
        varchar name
        varchar category
        timestamptz created_at
    }
    LOANS {
        uuid id PK
        uuid tool_id FK "Partial UK active"
        uuid member_id FK
        enum status "RESERVED | CHECKED_OUT | RETURNED | CANCELED"
        timestamptz created_at
        timestamptz checked_out_at
        timestamptz returned_at
        timestamptz canceled_at
    }
    IDEMPOTENCY_RECORDS {
        uuid actor_id PK, FK
        varchar key PK
        char fingerprint
        int http_status
        jsonb response_headers
        jsonb response_body
        timestamptz created_at
    }
    OUTBOX_EVENTS {
        uuid event_id PK
        uuid loan_id FK
        enum type "LOAN_CHECKED_OUT | LOAN_RETURNED"
        int version
        jsonb payload
        varchar correlation_id
        enum status "PENDING | PROCESSING | PROCESSED | DEAD"
        int attempts
        timestamptz available_at
        timestamptz lease_until
        uuid lease_token
        varchar last_error_code
        timestamptz created_at
        timestamptz updated_at
    }
    EVENT_RECEIPTS {
        uuid event_id PK, FK
        uuid loan_id FK
        enum type "LOAN_CHECKED_OUT | LOAN_RETURNED"
        timestamptz processed_at
    }
```

---

## 3. Roteiro de Demonstração de Resiliência (60–90s)

```mermaid
sequenceDiagram
    autonumber
    actor M as MEMBER
    actor O as OPERATOR
    participant API as apps/api
    participant PG as PostgreSQL 16
    participant W as apps/worker

    Note over M,W: 1. Ambiente limpo com seed + worker ativo
    M->>API: POST /v1/loans (toolId, Key: K-res)
    API-->>M: 201 Created (RESERVED)
    O->>API: POST /v1/loans/:id/pickup (Key: K-pick)
    API-->>O: 200 OK (CHECKED_OUT)
    W->>PG: Processa loan.checked_out -> grava recibo 1

    Note over W: 2. docker compose stop worker
    O->>API: POST /v1/loans/:id/return (Key: K-ret)
    API-->>O: 200 OK (RETURNED + unidade livre imediatamente)
    O->>API: POST /v1/loans/:id/return (Key: K-ret - Replay)
    API-->>O: 200 OK (mesma resposta; 1 unico evento PENDING)
    M->>API: GET /v1/tools?available=true
    API-->>M: 200 OK (unidade ja disponivel!)
    O->>API: GET /v1/admin/jobs/summary
    API-->>O: 200 OK (PENDING: 1, PROCESSED: 1)

    Note over W: 3. docker compose start worker
    W->>PG: Consome evento pendente -> grava recibo 2
    O->>API: GET /v1/loans/:id
    API-->>O: 200 OK (RETURNED + exatamente 2 recibos)
```

---

## 4. Como Rodar Localmente (Clean-Room)

> Demonstração local: a API usa 127.0.0.1 como bind nativo por padrão. No container, HOST=0.0.0.0 permite receber tráfego interno, mas o Compose publica as portas apenas em loopback do host. Não exponha os endpoints de demo na internet. NODE_ENV=production é deliberadamente recusado pelo verificador de tokens estáticos. A configuração de produção requer autenticação real e infraestrutura adequada. A API e o worker fixam o fuso da sessão PostgreSQL em UTC para manter datas, disponibilidade e retries consistentes em máquinas com fusos locais diferentes.

### Pré-requisitos
- Node.js 22+ LTS e `pnpm 10`
- Docker e Docker Compose

### Bootstrap Rápido
```bash
pnpm install
pnpm setup:env
docker compose up -d --build
pnpm db:migrate:deploy
pnpm db:seed
```

- **API HTTP:** `http://127.0.0.1:3000`
- **Swagger / OpenAPI UI:** `http://127.0.0.1:3000/docs` (`GET /docs-json` para o schema JSON)
- **Probes:** `GET /healthz` e `GET /readyz`

> Se a porta `5432` já estiver ocupada no host, defina `POSTGRES_PORT=5433` antes de rodar `pnpm setup:env --force`.

### Verificação Completa (Lint, Typecheck, Build e Matriz `A1`–`A9`)
```bash
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

---

## 5. Comandos Reproduzíveis da Demo de 60–90s

Use um banco de demonstração descartável, com seed fictício. Os comandos abaixo são para bash. Para repetir a demo, selecione outra unidade disponível e novas chaves. Carregue os tokens gerados no `.env` local (nunca versionados) e execute o fluxo abaixo para provar idempotência sob replay e recuperação do worker offline:

```bash
# 1. Carregar tokens locais gerados por `pnpm setup:env`
set -a && source .env && set +a
TOOL_ID="20000000-0000-4000-8000-000000000001" # FUR-001

# 2. Reservar unidade física como MEMBER_1 (201 Created + Location)
LOAN_ID=$(curl -sS -X POST http://127.0.0.1:3000/v1/loans \
  -H "Authorization: Bearer $DEMO_MEMBER_1_TOKEN" \
  -H "Idempotency-Key: demo-res-1" \
  -H "Content-Type: application/json" \
  -d "{\"toolId\":\"$TOOL_ID\"}" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.id);")

# 3. Confirmar retirada como OPERATOR (200 CHECKED_OUT + evento loan.checked_out)
curl -sS -X POST "http://127.0.0.1:3000/v1/loans/$LOAN_ID/pickup" \
  -H "Authorization: Bearer $DEMO_OPERATOR_TOKEN" \
  -H "Idempotency-Key: demo-pick-1"

# 4. Antes de pausar, aguarde o recibo loan.checked_out em GET /v1/loans/:id;
# então pause o worker para simular indisponibilidade do consumidor
docker compose stop worker

# 5. Devolver a unidade e repetir a MESMA requisição (simula resposta perdida na rede)
curl -sS -X POST "http://127.0.0.1:3000/v1/loans/$LOAN_ID/return" \
  -H "Authorization: Bearer $DEMO_OPERATOR_TOKEN" \
  -H "Idempotency-Key: demo-ret-1"

curl -sS -X POST "http://127.0.0.1:3000/v1/loans/$LOAN_ID/return" \
  -H "Authorization: Bearer $DEMO_OPERATOR_TOKEN" \
  -H "Idempotency-Key: demo-ret-1"

# 6. Confirmar unidade já disponível no catálogo e exatamente 1 job PENDING na outbox
curl -sS "http://127.0.0.1:3000/v1/tools?available=true" \
  -H "Authorization: Bearer $DEMO_MEMBER_1_TOKEN"

curl -sS "http://127.0.0.1:3000/v1/admin/jobs/summary" \
  -H "Authorization: Bearer $DEMO_OPERATOR_TOKEN"

# 7. Religar o worker e confirmar exatamente 2 recibos únicos (checked_out e returned)
docker compose start worker
# Consulte novamente até aparecerem os dois recibos (o tempo depende do ambiente).

curl -sS "http://127.0.0.1:3000/v1/loans/$LOAN_ID" \
  -H "Authorization: Bearer $DEMO_OPERATOR_TOKEN"

curl -sS "http://127.0.0.1:3000/v1/admin/jobs/summary" \
  -H "Authorization: Bearer $DEMO_OPERATOR_TOKEN"
```

---

## 6. Escopo, Limites e Próximos Passos

- **O que é demonstrado localmente:** atomicidade ACID (`Loan` + `IdempotencyRecord` + `OutboxEvent`), prevenção física de corrida via índice parcial no PostgreSQL, serialização por `pg_advisory_xact_lock`, worker headless com `FOR UPDATE SKIP LOCKED`, fencing `lease_token`, reaper de último lease vencido e suíte `A1`–`A9` contra banco real.
- **Limites intencionais do MVP:** autenticação local por bearer estático (bloqueada fora de `development`/`test` por *fail-fast*), sem entrega externa de notificações (a garantia observável é **um `EventReceipt` persistido por evento**, não delivery distribuído *exactly-once*), sem multi-tenant nem infraestrutura em nuvem.
- **Extensões naturais futuras:** provedor JWT/OIDC atrás da interface `TokenVerifier`, retenção/TTL de chaves de idempotência, adaptador de fila gerenciada (ex.: SQS + Lambda / EventBridge) e replay operacional auditado para eventos `DEAD`.

---

## 7. Documentação Técnica Detalhada

- [01 — Stack Verificada, Monorepo e ADRs](./docs/01-stack-and-monorepo.md)
- [02 — Modelo de Dados, Índices Parciais e Invariantes SQL](./docs/02-data-model-and-invariants.md)
- [03 — Contrato HTTP `/v1`, Máquina de Estados e Idempotência](./docs/03-http-contract-and-idempotency.md)
- [04 — Worker Assíncrono, Lease/Reaper (`SKIP LOCKED`) e Observabilidade](./docs/04-worker-outbox-and-observability.md)
- [05 — Matriz de Testes de Aceite (A1–A9), CI e Roteiro de Demo](./docs/05-testing-matrix-and-demo.md)
- [Plano de Implementação TDD (12 Tasks Atômicas)](./docs/plans/2026-12-17-toolloop-implementation-plan.md)

- [06 — Revisão técnica e fronteira de publicação](./docs/06-review-and-deployment.md)

## Integração MCP (demonstração local)

O workspace `apps/mcp` expõe `consultar_ferramentas` como ferramenta de somente leitura para clientes MCP (stdio), reutilizando a API REST e seus papéis. Inclui schemas de entrada/saída, timeouts, paginação, testes de protocolo e smoke contra a API fictícia. Nenhuma mutação ou endpoint público adicional. Veja [guia MCP](docs/07-mcp-catalog.md) e [evidência sanitizada](docs/mcp-demo-observed-2026-12-26.json).
