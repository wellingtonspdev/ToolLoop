import { Controller, Get, Query } from '@nestjs/common';
import { UserRole } from '@toolloop/contracts';
import { Roles } from '../auth/roles.decorator';
import { CatalogService, type PaginatedToolsDto } from './catalog.service';
import { ListToolsQueryDto } from './dto/list-tools-query.dto';

@Controller('tools')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Get()
  @Roles(UserRole.MEMBER, UserRole.OPERATOR)
  listTools(@Query() query: ListToolsQueryDto): Promise<PaginatedToolsDto> {
    return this.catalogService.listTools({
      available: query.available,
      limit: query.limit,
      cursor: query.cursor,
    });
  }
}
