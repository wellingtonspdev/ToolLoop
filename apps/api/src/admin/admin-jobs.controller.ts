import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@toolloop/contracts';
import { Roles } from '../auth/roles.decorator';
import { AdminJobsService, type JobsSummaryDto } from './admin-jobs.service';

@ApiTags('Admin')
@ApiBearerAuth()
@Controller('admin/jobs')
export class AdminJobsController {
  constructor(private readonly adminJobsService: AdminJobsService) {}

  @Get('summary')
  @Roles(UserRole.OPERATOR)
  @ApiOperation({ summary: 'Get outbox job counts by status without payloads (OPERATOR)' })
  @ApiResponse({ status: 200, description: 'Outbox counts by state' })
  @ApiResponse({ status: 403, description: 'Forbidden for non-operator roles' })
  getSummary(): Promise<JobsSummaryDto> {
    return this.adminJobsService.getSummary();
  }
}
