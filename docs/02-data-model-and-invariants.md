# 02 — Modelo de Dados, Índices Parciais e Invariantes SQL

## 1. Diagrama UML Entidade-Relacionamento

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

## 2. Schema Prisma 7 (`packages/database/prisma/schema.prisma`)

```prisma
generator client {
  provider        = "prisma-client"
  output          = "../src/generated/prisma"
  moduleFormat    = "cjs"
  previewFeatures = ["partialIndexes"]
}

datasource db {
  provider = "postgresql"
}

enum UserRole {
  MEMBER
  OPERATOR
}

enum LoanStatus {
  RESERVED
  CHECKED_OUT
  RETURNED
  CANCELED
}

enum OutboxEventType {
  LOAN_CHECKED_OUT @map("loan.checked_out")
  LOAN_RETURNED    @map("loan.returned")
}

enum OutboxStatus {
  PENDING
  PROCESSING
  PROCESSED
  DEAD
}

model User {
  id                 String              @id @default(uuid()) @db.Uuid
  name               String              @db.VarChar(120)
  role               UserRole
  createdAt          DateTime            @default(now()) @map("created_at") @db.Timestamptz(6)
  loans              Loan[]
  idempotencyRecords IdempotencyRecord[]

  @@map("users")
}

model Tool {
  id        String   @id @default(uuid()) @db.Uuid
  tag       String   @unique @db.VarChar(32)
  name      String   @db.VarChar(120)
  category  String   @db.VarChar(64)
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  loans     Loan[]

  @@index([tag(sort: Asc), id(sort: Asc)], map: "tools_cursor_idx")
  @@map("tools")
}

model Loan {
  id           String         @id @default(uuid()) @db.Uuid
  toolId       String         @map("tool_id") @db.Uuid
  memberId     String         @map("member_id") @db.Uuid
  status       LoanStatus
  createdAt    DateTime       @default(now()) @map("created_at") @db.Timestamptz(6)
  checkedOutAt DateTime?      @map("checked_out_at") @db.Timestamptz(6)
  returnedAt   DateTime?      @map("returned_at") @db.Timestamptz(6)
  canceledAt   DateTime?      @map("canceled_at") @db.Timestamptz(6)
  tool         Tool           @relation(fields: [toolId], references: [id], onDelete: Restrict)
  member       User           @relation(fields: [memberId], references: [id], onDelete: Restrict)
  outboxEvents OutboxEvent[]
  receipts     EventReceipt[]

  @@unique([toolId], map: "loans_active_tool_uidx", where: raw("status IN ('RESERVED', 'CHECKED_OUT')"))
  @@index([memberId, createdAt(sort: Desc), id(sort: Desc)], map: "loans_member_cursor_idx")
  @@index([status, createdAt(sort: Desc), id(sort: Desc)], map: "loans_status_cursor_idx")
  @@index([createdAt(sort: Desc), id(sort: Desc)], map: "loans_all_cursor_idx")
  @@map("loans")
}

model IdempotencyRecord {
  actorId         String   @map("actor_id") @db.Uuid
  key             String   @db.VarChar(128)
  fingerprint     String   @db.Char(64)
  httpStatus      Int      @map("http_status")
  responseHeaders Json     @map("response_headers")
  responseBody    Json     @map("response_body")
  createdAt       DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  actor           User     @relation(fields: [actorId], references: [id], onDelete: Restrict)

  @@id([actorId, key])
  @@map("idempotency_records")
}

model OutboxEvent {
  eventId       String          @id @default(uuid()) @map("event_id") @db.Uuid
  loanId        String          @map("loan_id") @db.Uuid
  type          OutboxEventType
  version       Int             @default(1)
  payload       Json
  correlationId String          @map("correlation_id") @db.VarChar(128)
  status        OutboxStatus    @default(PENDING)
  attempts      Int             @default(0)
  availableAt   DateTime        @default(now()) @map("available_at") @db.Timestamptz(6)
  leaseUntil    DateTime?       @map("lease_until") @db.Timestamptz(6)
  leaseToken    String?         @map("lease_token") @db.Uuid
  lastErrorCode String?         @map("last_error_code") @db.VarChar(64)
  createdAt     DateTime        @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt     DateTime        @updatedAt @map("updated_at") @db.Timestamptz(6)
  loan          Loan            @relation(fields: [loanId], references: [id], onDelete: Restrict)
  receipt       EventReceipt?

  @@unique([loanId, type], map: "outbox_loan_event_type_uidx")
  @@index([status, availableAt], map: "outbox_pending_poll_idx")
  @@index([status, leaseUntil], map: "outbox_processing_lease_idx")
  @@map("outbox_events")
}

model EventReceipt {
  eventId     String          @id @map("event_id") @db.Uuid
  loanId      String          @map("loan_id") @db.Uuid
  type        OutboxEventType
  processedAt DateTime        @default(now()) @map("processed_at") @db.Timestamptz(6)
  event       OutboxEvent     @relation(fields: [eventId], references: [eventId], onDelete: Restrict)
  loan        Loan            @relation(fields: [loanId], references: [id], onDelete: Restrict)

  @@index([loanId, processedAt], map: "receipts_loan_idx")
  @@map("event_receipts")
}
```

## 3. Configuração Prisma 7 (`packages/database/prisma.config.ts`)

```typescript
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
```

## 4. Constraint SQL Complementar na Migration Inicial

```sql
ALTER TABLE "loans"
ADD CONSTRAINT "loans_timestamps_coherence_chk" CHECK (
  (status = 'RESERVED'    AND checked_out_at IS NULL     AND returned_at IS NULL     AND canceled_at IS NULL) OR
  (status = 'CHECKED_OUT' AND checked_out_at IS NOT NULL AND returned_at IS NULL     AND canceled_at IS NULL) OR
  (status = 'RETURNED'    AND checked_out_at IS NOT NULL AND returned_at IS NOT NULL AND canceled_at IS NULL) OR
  (status = 'CANCELED'    AND checked_out_at IS NULL     AND returned_at IS NULL     AND canceled_at IS NOT NULL)
);
```

## 5. Invariantes Garantidas pelo Banco

1. **Único empréstimo ativo por unidade (`loans_active_tool_uidx`):** Qualquer corrida de duas reservas na mesma ferramenta comita apenas uma e lança `23505` (`P2002`) na outra, convertida para `409 TOOL_UNAVAILABLE`.
2. **Disponibilidade derivada:** `available` nunca é armazenado como coluna mutável em `tools`; é calculado via `NOT EXISTS` sobre empréstimos `RESERVED`/`CHECKED_OUT`, ficando imediatamente consistente sem depender do worker.
3. **Unicidade de evento de domínio (`outbox_loan_event_type_uidx`):** Cada `loan_id` emite no máximo um `loan.checked_out` e um `loan.returned`.
4. **Unicidade física de efeito do worker (`event_receipts_pkey`):** `event_id` é PK em `event_receipts`, tornando estruturalmente impossível gravar dois recibos para o mesmo evento.
