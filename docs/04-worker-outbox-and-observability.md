# 04 — Worker Assíncrono, Lease/Reaper (`SKIP LOCKED`) e Observabilidade

## 1. Máquina de Estados UML da Outbox (`OutboxEvent`)

```mermaid
stateDiagram-v2
    [*] --> PENDING : Commit transacional na API (attempts = 0)
    PENDING --> PROCESSING : Claim FOR UPDATE SKIP LOCKED (attempts + 1, lease_token)
    PROCESSING --> PROCESSED : Mesma tx valida lease_token + insere EventReceipt
    PROCESSING --> PENDING : Erro transitorio (attempts < maxAttempts) + backoff (2s, 5s, 15s)
    PROCESSING --> PROCESSING : Lease vencido (attempts < maxAttempts) -> Novo claim
    PROCESSING --> DEAD : Erro capturado na tentativa final (attempts >= maxAttempts)
    PROCESSING --> DEAD : Reaper pos-crash (lease_until <= NOW e attempts >= maxAttempts)
    PROCESSED --> [*]
    DEAD --> [*]
```

## 2. Diagrama UML de Sequência — Recuperação de Lease Vencido e Fencing Token (A6/A7)

```mermaid
sequenceDiagram
    autonumber
    participant W1 as Worker 1 (Travado)
    participant PG as PostgreSQL 16
    participant W2 as Worker 2 (Ativo)

    W1->>PG: Claim batch (SKIP LOCKED) -> token=T1, attempts=1, lease_until=t+30s
    Note over W1: Pausa longa ultrapassa t+30s
    W2->>PG: Reaper step (converte vencidos com attempts >= maxAttempts para DEAD)
    W2->>PG: Claim batch (lease_until <= NOW) -> token=T2, attempts=2, lease_until=t+60s
    W2->>PG: BEGIN -> SELECT FOR UPDATE (token==T2) -> INSERT event_receipts + status=PROCESSED -> COMMIT
    W1->>PG: Acorda atrasado -> SELECT FOR UPDATE -> ve token=T2 != T1 -> No-Op (stale_lease_ignored)
```

## 3. Contratos dos Eventos v1 (`packages/contracts`)

Nenhum payload inclui tokens, nomes de usuários ou dados sensíveis:

```json
{
  "eventId": "d290f1ee-6c54-4b01-90e6-d701748f0851",
  "loanId": "0f8fad5b-d9cb-469f-a165-70867728950e",
  "toolId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  "type": "loan.checked_out",
  "version": 1,
  "occurredAt": "2026-12-17T12:00:00.000Z",
  "correlationId": "req-9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"
}
```
*(Tipos válidos no MVP: `loan.checked_out` e `loan.returned`, ambos `version: 1`.)*

## 4. Operações SQL Atômicas do Worker

### 4.1 Passo Reaper (Último Lease Vencido Pós-Crash → `DEAD`)

```sql
WITH dead_candidates AS (
  SELECT event_id
  FROM outbox_events
  WHERE status = 'PROCESSING'
    AND lease_until <= NOW()
    AND attempts >= $1
  ORDER BY lease_until ASC, event_id ASC
  FOR UPDATE SKIP LOCKED
  LIMIT $2
)
UPDATE outbox_events oe
SET status = 'DEAD',
    lease_token = NULL,
    lease_until = NULL,
    last_error_code = 'LEASE_EXPIRED_MAX_ATTEMPTS',
    updated_at = NOW()
FROM dead_candidates dc
WHERE oe.event_id = dc.event_id
RETURNING oe.event_id;
```

### 4.2 Passo Claim (`FOR UPDATE SKIP LOCKED`)

```sql
WITH claimable AS (
  SELECT event_id
  FROM outbox_events
  WHERE attempts < $1
    AND (
      (status = 'PENDING' AND available_at <= NOW())
      OR (status = 'PROCESSING' AND lease_until <= NOW())
    )
  ORDER BY available_at ASC, event_id ASC
  FOR UPDATE SKIP LOCKED
  LIMIT $2
)
UPDATE outbox_events oe
SET status = 'PROCESSING',
    attempts = oe.attempts + 1,
    lease_token = gen_random_uuid(),
    lease_until = NOW() + ($3 * INTERVAL '1 millisecond'),
    updated_at = NOW()
FROM claimable c
WHERE oe.event_id = c.event_id
RETURNING oe.*;
```

### 4.3 Passo Complete / Fail com Validação de `lease_token`

- **Sucesso (`completeJob`):** Nova transação → `SELECT status, lease_token FROM outbox_events WHERE event_id = $1 FOR UPDATE`. Se `status !== 'PROCESSING' || lease_token !== $myToken`, aborta sem efeito e emite log `stale_lease_ignored`. Caso contrário, insere `EventReceipt` e atualiza `status = 'PROCESSED'`, limpando `lease_token` e `lease_until`.
- **Falha (`failJob`):** Sob `SELECT ... FOR UPDATE` validando `status = 'PROCESSING' AND lease_token = $myToken`, se `attempts >= maxAttempts` transiciona para `DEAD`; caso contrário volta para `PENDING` com `available_at = NOW() + backoffMs` (`2000ms`, `5000ms`, `15000ms`, configurável nos testes) e grava `last_error_code` (zero stack trace ou segredo).

## 5. Observabilidade e Graceful Shutdown

- **Worker Bootstrap:** `NestFactory.createApplicationContext(WorkerModule, { logger: new ConsoleLogger({ json: true }) })` com `app.enableShutdownHooks()`. No `BeforeApplicationShutdown`, interrompe o timer de polling e aguarda o lote ativo finalizar antes de encerrar o pool PostgreSQL.
- **Campos de Log JSON:** `timestamp`, `level`, `service` (`api` | `worker`), `correlationId`/`requestId`, `route`/`durationMs` (API) e `eventId`/`eventType`/`attempt`/`outboxStatus` (Worker). Proibido logar header `Authorization`, tokens ou corpos completos.
- **Sondas:** `/healthz` retorna `200` imediato; `/readyz` executa `SELECT 1` com timeout rígido de `1500ms` (retornando `503 SERVICE_UNAVAILABLE` em indisponibilidade transitória do PostgreSQL).
