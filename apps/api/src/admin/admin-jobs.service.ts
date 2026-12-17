import { Injectable } from '@nestjs/common';
import { OutboxStatus } from '@toolloop/contracts';
import { PrismaService } from '@toolloop/database';

export interface JobsSummaryDto {
  counts: Record<OutboxStatus, number>;
}

@Injectable()
export class AdminJobsService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(): Promise<JobsSummaryDto> {
    const grouped = await this.prisma.outboxEvent.groupBy({
      by: ['status'],
      _count: {
        _all: true,
      },
    });

    const counts: Record<OutboxStatus, number> = {
      [OutboxStatus.PENDING]: 0,
      [OutboxStatus.PROCESSING]: 0,
      [OutboxStatus.PROCESSED]: 0,
      [OutboxStatus.DEAD]: 0,
    };

    for (const row of grouped) {
      counts[row.status as OutboxStatus] = row._count._all;
    }

    return { counts };
  }
}
