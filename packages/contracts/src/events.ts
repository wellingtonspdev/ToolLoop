import type { OutboxEventType } from './enums';

export const OUTBOX_EVENT_VERSION = 1 as const;

export interface LoanOutboxPayloadV1 {
  eventId: string;
  loanId: string;
  toolId: string;
  type: OutboxEventType;
  version: typeof OUTBOX_EVENT_VERSION;
  occurredAt: string;
  correlationId: string;
}
