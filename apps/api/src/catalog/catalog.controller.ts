import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@toolloop/contracts';
import { Roles } from '../auth/roles.decorator';
import { CatalogService, type PaginatedToolsDto } from './catalog.service';
import { ListToolsQueryDto } from './dto/list-tools-query.dto';

@ApiTags('Catalog')
@ApiBearerAuth()
@Controller('tools')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Get()
  @Roles(UserRole.MEMBER, UserRole.OPERATOR)
  @ApiOperation({ summary: 'List physical tool units with derived availability' })
  @ApiResponse({ status: 200, description: 'Paginated tools catalog' })
  @ApiResponse({ status: 400, description: 'Validation error' })
  @ApiResponse({ status: 401, description: 'Unauthenticated' })
  listTools(@Query() query: ListToolsQueryDto): Promise<PaginatedToolsDto> {
    return this.catalogService.listTools({
      available: query.available,
      limit: query.limit,
      cursor: query.cursor,
    });
  }
}
