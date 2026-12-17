# 03 — Contrato HTTP `/v1`, Máquina de Estados e Idempotência Transacional

## 1. Máquina de Estados UML (`Loan`)

```mermaid
stateDiagram-v2
    [*] --> RESERVED : POST /v1/loans (MEMBER)
    RESERVED --> CHECKED_OUT : POST /v1/loans/:id/pickup (OPERATOR) [Outbox loan.checked_out]
    RESERVED --> CANCELED : POST /v1/loans/:id/cancel (MEMBER dono) [Libera unidade]
    CHECKED_OUT --> RETURNED : POST /v1/loans/:id/return (OPERATOR) [Outbox loan.returned + Libera unidade]
    CANCELED --> [*]
    RETURNED --> [*]
```

Não existe reabertura de empréstimo, devolução direto de `RESERVED`, cancelamento após `CHECKED_OUT`, nem reserva feita por `OPERATOR`. Transições inválidas com nova `Idempotency-Key` retornam `409 INVALID_LOAN_STATE`.

## 2. Diagrama UML de Sequência — Devolução Duplicada e Concorrência de Chave (A3/A4)

```mermaid
sequenceDiagram
    autonumber
    actor Op as OPERATOR
    participant API as apps/api (NestJS 11)
    participant PG as PostgreSQL 16

    Op->>API: POST /v1/loans/:id/return (Idempotency-Key: K1)
    API->>PG: BEGIN (READ COMMITTED)
    API->>PG: SELECT pg_advisory_xact_lock(hash(actorId, K1))
    API->>PG: SELECT idempotency_records WHERE actor_id & key = K1 (miss)
    API->>PG: UPDATE loans SET status='RETURNED', returned_at=NOW() WHERE id=:id AND status='CHECKED_OUT'
    API->>PG: INSERT INTO outbox_events (loan.returned, v1, PENDING)
    API->>PG: INSERT INTO idempotency_records (K1, fingerprint, 200, body)
    API->>PG: COMMIT
    API--xOp: 200 OK (resposta perdida na rede)

    Op->>API: POST /v1/loans/:id/return (Idempotency-Key: K1 - Replay)
    API->>PG: BEGIN + pg_advisory_xact_lock(hash(actorId, K1))
    API->>PG: SELECT idempotency_records (HIT + mesmo fingerprint)
    API->>PG: COMMIT (zero mutacao extra, zero outbox duplicada)
    API-->>Op: 200 OK (mesmo corpo gravado)

    Op->>API: POST /v1/loans/:id/return (Idempotency-Key: K2 - Nova chave)
    API->>PG: BEGIN + pg_advisory_xact_lock(hash(actorId, K2))
    API->>PG: SELECT idempotency_records (miss)
    API->>PG: UPDATE loans WHERE id=:id AND status='CHECKED_OUT' (0 rows)
    API->>PG: ROLLBACK (nao consome K2)
    API-->>Op: 409 INVALID_LOAN_STATE
```

## 3. Endpoints HTTP

- **Formato:** JSON UTF-8, UUIDs v4, datas ISO 8601 UTC.
- **Paginação:** `limit` padrão `20`, máximo `50`; `cursor` opaco Base64URL (`{ tag, id }` em `tools`, `{ createdAt, id }` em `loans`). Cursor malformado → `400 VALIDATION_ERROR`.

| Método & Rota | Papel Permitido | `Idempotency-Key` | Resposta de Sucesso |
| --- | --- | --- | --- |
| `GET /v1/tools` | `MEMBER`, `OPERATOR` | Não | `200` `{ items, nextCursor }` (filtro opcional `?available=true\|false`) |
| `POST /v1/loans` | `MEMBER` | Sim | `201` + header `Location: /v1/loans/:id` (body `{"toolId":"<uuid>"}`) |
| `GET /v1/loans` | `MEMBER` (próprios), `OPERATOR` (todos) | Não | `200` `{ items, nextCursor }` (filtro opcional `?status=...`) |
| `GET /v1/loans/:id` | `MEMBER` dono, `OPERATOR` | Não | `200` empréstimo + `receipts` (`404` se pertencer a outro membro) |
| `POST /v1/loans/:id/pickup` | `OPERATOR` | Sim | `200` empréstimo `CHECKED_OUT` (sem body) |
| `POST /v1/loans/:id/return` | `OPERATOR` | Sim | `200` empréstimo `RETURNED` (sem body) |
| `POST /v1/loans/:id/cancel` | `MEMBER` dono | Sim | `200` empréstimo `CANCELED` (sem body; `404` se alheio) |
| `GET /v1/admin/jobs/summary` | `OPERATOR` | Não | `200` `{"counts":{"PENDING":0,"PROCESSING":0,"PROCESSED":0,"DEAD":0}}` |
| `GET /healthz` | Sem auth | Não | `200` `{"status":"ok"}` |
| `GET /readyz` | Sem auth | Não | `200` `{"status":"ready"}` ou `503` (timeout `1500ms` no Postgres) |

## 4. Ordem Estrita do Pipeline HTTP e Erros

1. `RequestIdMiddleware`: Propaga `x-request-id` válido ou gera UUID novo.
2. `AuthGuard`: Valida Bearer token (`timingSafeEqual`) → falha retorna `401 UNAUTHENTICATED`.
3. `RolesGuard`: Verifica papel exigido na rota → falha retorna `403 FORBIDDEN`.
4. `Pipes`:
   - `IdempotencyKeyPipe` (em mutações): ausente/vazio → `400 IDEMPOTENCY_KEY_REQUIRED`; fora de `^[\x21-\x7E]{1,128}$` → `400 VALIDATION_ERROR`.
   - `EmptyBodyPipe` (em `/pickup`, `/return`, `/cancel`): rejeita qualquer chave enviada no JSON → `400 VALIDATION_ERROR`.
   - `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })` + `ParseUUIDPipe` → `400 VALIDATION_ERROR`.
5. `TransactionalIdempotencyRunner`:
   - Calcula `fingerprint = SHA256(METHOD + "\n" + RESOLVED_PATH + "\n" + CANONICAL_JSON)`.
   - Abre `prisma.$transaction(..., { isolationLevel: ReadCommitted, maxWait: 5000, timeout: 10000 })`.
   - Executa `SELECT pg_advisory_xact_lock(hashtextextended(actorId || ':' || key, 0))`.
   - Se `IdempotencyRecord` existir: compara `fingerprint` (`!==` → `409 IDEMPOTENCY_KEY_REUSED`, `===` → replay de status, headers estáveis e body).
   - Se não existir: executa regra de domínio + `OutboxEvent` (quando aplicável) + grava `IdempotencyRecord` e comita.
   - Qualquer erro `404`/`409`/`503` reverte a transação inteira sem consumir a chave.
6. `AllExceptionsFilter`: Formata `{"code": "<CODE>", "message": "<MSG>", "requestId": "<ID>"}` sem stack traces.

## 5. Pseudocódigo da Fronteira Transacional (`TransactionalIdempotencyRunner`)

```typescript
async run<T>(input: {
  actorId: string;
  key: string;
  fingerprint: string;
  execute: (tx: DbTx) => Promise<{ status: number; headers?: Record<string, string>; body: T }>;
}) {
  return this.prisma.$transaction(
    async (tx) => {
      const lockScope = `${input.actorId}:${input.key}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockScope}, 0))`;

      const existing = await this.idempotencyRepo.find(tx, input.actorId, input.key);
      if (existing) {
        if (existing.fingerprint !== input.fingerprint) {
          throw new DomainConflictError(
            'IDEMPOTENCY_KEY_REUSED',
            'Chave reutilizada em operacao distinta.',
          );
        }
        return {
          status: existing.httpStatus,
          headers: existing.responseHeaders as Record<string, string>,
          body: existing.responseBody as T,
          replayed: true,
        };
      }

      // Qualquer erro 404/409/P2002 lancado aqui aborta e reverte a transacao sem gravar a chave
      const result = await input.execute(tx);

      await this.idempotencyRepo.save(tx, {
        actorId: input.actorId,
        key: input.key,
        fingerprint: input.fingerprint,
        httpStatus: result.status,
        responseHeaders: result.headers ?? {},
        responseBody: result.body,
      });

      return { ...result, replayed: false };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5000,
      timeout: 10000,
    },
  );
}
```
