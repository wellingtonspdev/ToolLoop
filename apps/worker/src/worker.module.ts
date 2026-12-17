import { resolve } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@toolloop/database';
import { LeaseReaperService } from './lease-reaper.service';
import { OutboxPollerService } from './outbox-poller.service';
import { OutboxWorkerRepository } from './outbox-worker.repository';
import { ReceiptProcessor } from './receipt.processor';
import { loadWorkerConfigFromEnv, WORKER_CONFIG } from './worker.config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [resolve(__dirname, '../../../.env'), '.env'],
    }),
    PrismaModule,
  ],
  providers: [
    {
      provide: WORKER_CONFIG,
      useFactory: () => loadWorkerConfigFromEnv(),
    },
    OutboxWorkerRepository,
    ReceiptProcessor,
    LeaseReaperService,
    OutboxPollerService,
  ],
  exports: [
    OutboxWorkerRepository,
    ReceiptProcessor,
    LeaseReaperService,
    OutboxPollerService,
  ],
})
export class WorkerModule {}
