import { Inject, Injectable, Logger } from '@nestjs/common';
import { OutboxWorkerRepository } from './outbox-worker.repository';
import { WORKER_CONFIG, type WorkerConfig } from './worker.config';

@Injectable()
export class LeaseReaperService {
  private readonly logger = new Logger(LeaseReaperService.name);

  constructor(
    private readonly outboxRepo: OutboxWorkerRepository,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  async reapExpiredMaxAttempts(): Promise<number> {
    const reapedIds = await this.outboxRepo.reapExpiredMaxAttempts(
      this.config.maxAttempts,
      this.config.batchSize,
    );

    for (const eventId of reapedIds) {
      this.logger.warn(
        JSON.stringify({
          service: 'worker',
          event: 'lease_reaped_dead',
          eventId,
          outboxStatus: 'DEAD',
          reason: 'LEASE_EXPIRED_MAX_ATTEMPTS',
        }),
      );
    }

    return reapedIds.length;
  }
}
