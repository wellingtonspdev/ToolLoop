# ToolLoop — API Transacional de Empréstimo de Ferramentas

> **Status:** Arquitetura e especificação técnica consolidadas (pré-implementação MVP).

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

## 4. Documentação Técnica Detalhada

- [01 — Stack Verificada, Monorepo e ADRs](./docs/01-stack-and-monorepo.md)
- [02 — Modelo de Dados, Índices Parciais e Invariantes SQL](./docs/02-data-model-and-invariants.md)
- [03 — Contrato HTTP `/v1`, Máquina de Estados e Idempotência](./docs/03-http-contract-and-idempotency.md)
- [04 — Worker Assíncrono, Lease/Reaper (`SKIP LOCKED`) e Observabilidade](./docs/04-worker-outbox-and-observability.md)
- [05 — Matriz de Testes de Aceite (A1–A9), CI e Roteiro de Demo](./docs/05-testing-matrix-and-demo.md)
- [Plano de Implementação TDD (12 Tasks Atômicas)](./docs/plans/2026-12-17-toolloop-implementation-plan.md)
