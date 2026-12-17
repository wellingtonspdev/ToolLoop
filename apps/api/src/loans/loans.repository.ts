import { Injectable } from '@nestjs/common';
import type { LoanCursor } from '@toolloop/contracts';
import type { DbLoanStatus, EventReceipt, Loan, Prisma, Tool } from '@toolloop/database';
import { PrismaService } from '@toolloop/database';

export type LoanWithReceipts = Loan & { receipts: EventReceipt[] };

@Injectable()
export class LoansRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findToolById(tx: Prisma.TransactionClient, toolId: string): Promise<Tool | null> {
    return tx.tool.findUnique({ where: { id: toolId } });
  }

  async createReserved(
    tx: Prisma.TransactionClient,
    input: { toolId: string; memberId: string },
  ): Promise<Loan> {
    return tx.loan.create({
      data: {
        toolId: input.toolId,
        memberId: input.memberId,
        status: 'RESERVED',
      },
    });
  }

  async findByIdTx(tx: Prisma.TransactionClient, id: string): Promise<Loan | null> {
    return tx.loan.findUnique({ where: { id } });
  }

  async transitionStatus(
    tx: Prisma.TransactionClient,
    params: {
      id: string;
      expectedStatus: DbLoanStatus;
      nextStatus: DbLoanStatus;
      memberId?: string;
      checkedOutAt?: Date;
      returnedAt?: Date;
      canceledAt?: Date;
    },
  ): Promise<number> {
    const result = await tx.loan.updateMany({
      where: {
        id: params.id,
        status: params.expectedStatus,
        ...(params.memberId ? { memberId: params.memberId } : {}),
      },
      data: {
        status: params.nextStatus,
        ...(params.checkedOutAt ? { checkedOutAt: params.checkedOutAt } : {}),
        ...(params.returnedAt ? { returnedAt: params.returnedAt } : {}),
        ...(params.canceledAt ? { canceledAt: params.canceledAt } : {}),
      },
    });
    return result.count;
  }

  async findByIdWithReceipts(id: string): Promise<LoanWithReceipts | null> {
    return this.prisma.loan.findUnique({
      where: { id },
      include: {
        receipts: {
          orderBy: { processedAt: 'asc' },
        },
      },
    });
  }

  async listLoans(params: {
    memberId?: string;
    status?: DbLoanStatus;
    limit: number;
    cursor?: LoanCursor;
  }): Promise<{ rows: Loan[]; hasMore: boolean }> {
    const andClauses: Prisma.LoanWhereInput[] = [];

    if (params.memberId) {
      andClauses.push({ memberId: params.memberId });
    }
    if (params.status) {
      andClauses.push({ status: params.status });
    }
    if (params.cursor) {
      const cursorDate = new Date(params.cursor.createdAt);
      andClauses.push({
        OR: [
          { createdAt: { lt: cursorDate } },
          { createdAt: cursorDate, id: { lt: params.cursor.id } },
        ],
      });
    }

    const fetched = await this.prisma.loan.findMany({
      where: andClauses.length > 0 ? { AND: andClauses } : undefined,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: params.limit + 1,
    });

    const hasMore = fetched.length > params.limit;
    const rows = hasMore ? fetched.slice(0, params.limit) : fetched;
    return { rows, hasMore };
  }
}
