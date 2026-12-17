import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../idempotency/idempotency.module';
import { LoansController } from './loans.controller';
import { LoansRepository } from './loans.repository';
import { LoansService } from './loans.service';
import { OutboxRepository } from './outbox.repository';

@Module({
  imports: [IdempotencyModule],
  controllers: [LoansController],
  providers: [LoansRepository, OutboxRepository, LoansService],
  exports: [LoansRepository, OutboxRepository, LoansService],
})
export class LoansModule {}
