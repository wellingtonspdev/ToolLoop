import { Injectable } from '@nestjs/common';
import type { ClaimedOutboxEvent } from './outbox-worker.repository';

@Injectable()
export class ReceiptProcessor {
  async process(event: ClaimedOutboxEvent): Promise<void> {
    if (!event.eventId || !event.loanId) {
      const error = new Error('Malformed outbox event metadata.') as Error & { code: string };
      error.code = 'INVALID_EVENT_PAYLOAD';
      throw error;
    }
  }
}
