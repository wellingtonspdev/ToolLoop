import { Injectable } from '@nestjs/common';
import { decodeToolCursor, encodeToolCursor } from '@toolloop/contracts';
import { CatalogRepository } from './catalog.repository';

export interface ToolDto {
  id: string;
  tag: string;
  name: string;
  category: string;
  available: boolean;
  createdAt: string;
}

export interface PaginatedToolsDto {
  items: ToolDto[];
  nextCursor: string | null;
}

const DEFAULT_LIMIT = 20;

@Injectable()
export class CatalogService {
  constructor(private readonly catalogRepo: CatalogRepository) {}

  async listTools(params: {
    available?: boolean;
    limit?: number;
    cursor?: string;
  }): Promise<PaginatedToolsDto> {
    const limit = params.limit ?? DEFAULT_LIMIT;
    const decodedCursor = params.cursor ? decodeToolCursor(params.cursor) : undefined;

    const { rows, hasMore } = await this.catalogRepo.listTools({
      available: params.available,
      limit,
      cursor: decodedCursor,
    });

    const items: ToolDto[] = rows.map((row) => ({
      id: row.id,
      tag: row.tag,
      name: row.name,
      category: row.category,
      available: row.available,
      createdAt: row.createdAt.toISOString(),
    }));

    const lastItem = items[items.length - 1];
    const nextCursor =
      hasMore && lastItem ? encodeToolCursor({ tag: lastItem.tag, id: lastItem.id }) : null;

    return { items, nextCursor };
  }
}
