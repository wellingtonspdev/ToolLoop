import { Controller, Get } from '@nestjs/common';
import { UserRole } from '@toolloop/contracts';
import { Roles } from '../auth/roles.decorator';
import { AdminJobsService, type JobsSummaryDto } from './admin-jobs.service';

@Controller('admin/jobs')
export class AdminJobsController {
  constructor(private readonly adminJobsService: AdminJobsService) {}

  @Get('summary')
  @Roles(UserRole.OPERATOR)
  getSummary(): Promise<JobsSummaryDto> {
    return this.adminJobsService.getSummary();
  }
}
