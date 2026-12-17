import { Injectable } from '@nestjs/common';
import type { ToolCursor } from '@toolloop/contracts';
import { Prisma, PrismaService } from '@toolloop/database';

export interface ToolCatalogRow {
  id: string;
  tag: string;
  name: string;
  category: string;
  available: boolean;
  createdAt: Date;
}

const ACTIVE_LOAN_STATUSES: Array<'RESERVED' | 'CHECKED_OUT'> = ['RESERVED', 'CHECKED_OUT'];

@Injectable()
export class CatalogRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listTools(params: {
    available?: boolean;
    limit: number;
    cursor?: ToolCursor;
  }): Promise<{ rows: ToolCatalogRow[]; hasMore: boolean }> {
    const andClauses: Prisma.ToolWhereInput[] = [];

    if (params.available === true) {
      andClauses.push({
        loans: { none: { status: { in: ACTIVE_LOAN_STATUSES } } },
      });
    } else if (params.available === false) {
      andClauses.push({
        loans: { some: { status: { in: ACTIVE_LOAN_STATUSES } } },
      });
    }

    if (params.cursor) {
      andClauses.push({
        OR: [
          { tag: { gt: params.cursor.tag } },
          { tag: params.cursor.tag, id: { gt: params.cursor.id } },
        ],
      });
    }

    const fetched = await this.prisma.tool.findMany({
      where: andClauses.length > 0 ? { AND: andClauses } : undefined,
      orderBy: [{ tag: 'asc' }, { id: 'asc' }],
      take: params.limit + 1,
      include: {
        loans: {
          where: { status: { in: ACTIVE_LOAN_STATUSES } },
          select: { id: true },
          take: 1,
        },
      },
    });

    const hasMore = fetched.length > params.limit;
    const slice = hasMore ? fetched.slice(0, params.limit) : fetched;

    const rows: ToolCatalogRow[] = slice.map((tool) => ({
      id: tool.id,
      tag: tool.tag,
      name: tool.name,
      category: tool.category,
      available: tool.loans.length === 0,
      createdAt: tool.createdAt,
    }));

    return { rows, hasMore };
  }
}
