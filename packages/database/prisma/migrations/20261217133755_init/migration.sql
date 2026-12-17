-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('MEMBER', 'OPERATOR');

-- CreateEnum
CREATE TYPE "LoanStatus" AS ENUM ('RESERVED', 'CHECKED_OUT', 'RETURNED', 'CANCELED');

-- CreateEnum
CREATE TYPE "OutboxEventType" AS ENUM ('loan.checked_out', 'loan.returned');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'DEAD');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "role" "UserRole" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tools" (
    "id" UUID NOT NULL,
    "tag" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loans" (
    "id" UUID NOT NULL,
    "tool_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "status" "LoanStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checked_out_at" TIMESTAMPTZ(6),
    "returned_at" TIMESTAMPTZ(6),
    "canceled_at" TIMESTAMPTZ(6),

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "actor_id" UUID NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "http_status" INTEGER NOT NULL,
    "response_headers" JSONB NOT NULL,
    "response_body" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("actor_id","key")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "event_id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "type" "OutboxEventType" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB NOT NULL,
    "correlation_id" VARCHAR(128) NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(6),
    "lease_token" UUID,
    "last_error_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "event_receipts" (
    "event_id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "type" "OutboxEventType" NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_receipts_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tools_tag_key" ON "tools"("tag");

-- CreateIndex
CREATE INDEX "tools_cursor_idx" ON "tools"("tag" ASC, "id" ASC);

-- CreateIndex
CREATE INDEX "loans_member_cursor_idx" ON "loans"("member_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "loans_status_cursor_idx" ON "loans"("status", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "loans_all_cursor_idx" ON "loans"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "loans_active_tool_uidx" ON "loans"("tool_id") WHERE (status IN ('RESERVED', 'CHECKED_OUT'));

-- CreateIndex
CREATE INDEX "outbox_pending_poll_idx" ON "outbox_events"("status", "available_at");

-- CreateIndex
CREATE INDEX "outbox_processing_lease_idx" ON "outbox_events"("status", "lease_until");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_loan_event_type_uidx" ON "outbox_events"("loan_id", "type");

-- CreateIndex
CREATE INDEX "receipts_loan_idx" ON "event_receipts"("loan_id", "processed_at");

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_tool_id_fkey" FOREIGN KEY ("tool_id") REFERENCES "tools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_receipts" ADD CONSTRAINT "event_receipts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "outbox_events"("event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_receipts" ADD CONSTRAINT "event_receipts_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddCheckConstraint
ALTER TABLE "loans"
ADD CONSTRAINT "loans_timestamps_coherence_chk" CHECK (
  (status = 'RESERVED'    AND checked_out_at IS NULL     AND returned_at IS NULL     AND canceled_at IS NULL) OR
  (status = 'CHECKED_OUT' AND checked_out_at IS NOT NULL AND returned_at IS NULL     AND canceled_at IS NULL) OR
  (status = 'RETURNED'    AND checked_out_at IS NOT NULL AND returned_at IS NOT NULL AND canceled_at IS NULL) OR
  (status = 'CANCELED'    AND checked_out_at IS NULL     AND returned_at IS NULL     AND canceled_at IS NOT NULL)
);
