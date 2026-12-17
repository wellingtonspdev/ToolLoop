import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { LeaseReaperService } from './lease-reaper.service';
import {
  OutboxWorkerRepository,
  type ClaimedOutboxEvent,
} from './outbox-worker.repository';
import { ReceiptProcessor } from './receipt.processor';
import { WORKER_CONFIG, type WorkerConfig } from './worker.config';

function extractErrorCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim().length > 0) {
      return code.trim();
    }
  }
  return 'WORKER_PROCESSING_ERROR';
}

@Injectable()
export class OutboxPollerService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(OutboxPollerService.name);
  private stopping = false;
  private timer: NodeJS.Timeout | null = null;
  private activeCycle: Promise<number> | null = null;

  constructor(
    private readonly reaper: LeaseReaperService,
    private readonly outboxRepo: OutboxWorkerRepository,
    private readonly receiptProcessor: ReceiptProcessor,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.autoStart) {
      this.scheduleNextTick(0);
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.activeCycle) {
      await this.activeCycle;
    }
  }

  private scheduleNextTick(delayMs: number): void {
    if (this.stopping) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.activeCycle = this.runSingleCycle()
        .catch((error: unknown) => {
          this.logger.error(
            JSON.stringify({
              service: 'worker',
              event: 'poll_cycle_error',
              errorCode: extractErrorCode(error),
            }),
          );
          return 0;
        })
        .finally(() => {
          this.activeCycle = null;
          this.scheduleNextTick(this.config.pollIntervalMs);
        });
    }, delayMs);
    this.timer.unref();
  }

  async runSingleCycle(): Promise<number> {
    await this.reaper.reapExpiredMaxAttempts();

    const claimed = await this.outboxRepo.claimBatch(
      this.config.maxAttempts,
      this.config.batchSize,
      this.config.leaseMs,
    );

    for (const event of claimed) {
      await this.handleClaimedEvent(event);
    }

    return claimed.length;
  }

  private async handleClaimedEvent(event: ClaimedOutboxEvent): Promise<void> {
    try {
      await this.receiptProcessor.process(event);
      const outcome = await this.outboxRepo.completeWithFencing(event);

      if (outcome === 'STALE_LEASE') {
        this.logger.warn(
          JSON.stringify({
            service: 'worker',
            event: 'stale_lease_ignored',
            eventId: event.eventId,
            eventType: event.type,
            correlationId: event.correlationId,
            attempt: event.attempts,
          }),
        );
        return;
      }

      this.logger.log(
        JSON.stringify({
          service: 'worker',
          event: 'outbox_event_processed',
          eventId: event.eventId,
          eventType: event.type,
          correlationId: event.correlationId,
          attempt: event.attempts,
          outboxStatus: 'PROCESSED',
        }),
      );
    } catch (error: unknown) {
      const errorCode = extractErrorCode(error);
      const outcome = await this.outboxRepo.failWithFencing(
        event,
        errorCode,
        this.config.maxAttempts,
        this.config.backoffMs,
      );

      if (outcome === 'STALE_LEASE') {
        this.logger.warn(
          JSON.stringify({
            service: 'worker',
            event: 'stale_lease_ignored',
            eventId: event.eventId,
            eventType: event.type,
            correlationId: event.correlationId,
            attempt: event.attempts,
          }),
        );
        return;
      }

      this.logger.warn(
        JSON.stringify({
          service: 'worker',
          event: outcome === 'DEAD' ? 'outbox_event_dead' : 'outbox_event_retrying',
          eventId: event.eventId,
          eventType: event.type,
          correlationId: event.correlationId,
          attempt: event.attempts,
          outboxStatus: outcome === 'DEAD' ? 'DEAD' : 'PENDING',
          errorCode,
        }),
      );
    }
  }
}
