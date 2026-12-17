import { Controller, Get, Version, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '@toolloop/database';
import { Public } from '../auth/public.decorator';
import { ServiceUnavailableDomainError } from '../common/domain-errors';

const DEFAULT_READYZ_TIMEOUT_MS = 1500;

@ApiTags('Health')
@Public()
@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('healthz')
  @Version(VERSION_NEUTRAL)
  @ApiOperation({ summary: 'Process liveness probe' })
  @ApiResponse({ status: 200, description: 'Process is alive' })
  getHealthz(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('readyz')
  @Version(VERSION_NEUTRAL)
  @ApiOperation({ summary: 'Database readiness probe with timeout' })
  @ApiResponse({ status: 200, description: 'Database is reachable' })
  @ApiResponse({ status: 503, description: 'Database is unavailable or timed out' })
  async getReadyz(): Promise<{ status: 'ready' }> {
    const configured = Number(process.env.READYZ_TIMEOUT_MS ?? DEFAULT_READYZ_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_READYZ_TIMEOUT_MS;

    let timeoutHandle: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            reject(new ServiceUnavailableDomainError('Database readiness check timed out.'));
          }, timeoutMs);
          timeoutHandle.unref();
        }),
      ]);
      return { status: 'ready' };
    } catch (error: unknown) {
      if (error instanceof ServiceUnavailableDomainError) {
        throw error;
      }
      throw new ServiceUnavailableDomainError('Database readiness check failed.');
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }
}
