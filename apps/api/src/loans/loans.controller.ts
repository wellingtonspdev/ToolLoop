import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { UserRole } from '@toolloop/contracts';
import type { AuthenticatedActor, AuthenticatedRequest } from '../auth/auth.types';
import { CurrentActor } from '../auth/current-actor.decorator';
import { Roles } from '../auth/roles.decorator';
import { ValidationDomainError } from '../common/domain-errors';
import { EmptyBodyPipe } from '../idempotency/empty-body.pipe';
import { IdempotencyKeyHeader, IdempotencyKeyPipe } from '../idempotency/idempotency-key.pipe';
import { CreateLoanDto } from './dto/create-loan.dto';
import { ListLoansQueryDto } from './dto/list-loans-query.dto';
import {
  LoansService,
  type LoanDetailsDto,
  type PaginatedLoansDto,
} from './loans.service';

interface ExpressResponseLike {
  status(code: number): ExpressResponseLike;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
}

const uuidParamPipe = new ParseUUIDPipe({
  exceptionFactory: () => new ValidationDomainError('Route parameter id must be a valid UUID.'),
});

function sendIdempotentResponse<T>(
  res: ExpressResponseLike,
  result: { status: number; headers: Record<string, string>; body: T },
): void {
  for (const [headerName, headerValue] of Object.entries(result.headers)) {
    res.setHeader(headerName, headerValue);
  }
  res.status(result.status).json(result.body);
}

@Controller('loans')
export class LoansController {
  constructor(private readonly loansService: LoansService) {}

  @Post()
  @Roles(UserRole.MEMBER)
  async createLoan(
    @CurrentActor() actor: AuthenticatedActor,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Body() dto: CreateLoanDto,
    @Res() res: ExpressResponseLike,
  ): Promise<void> {
    const result = await this.loansService.createLoan({
      actor,
      idempotencyKey,
      toolId: dto.toolId,
    });
    sendIdempotentResponse(res, result);
  }

  @Get()
  @Roles(UserRole.MEMBER, UserRole.OPERATOR)
  listLoans(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListLoansQueryDto,
  ): Promise<PaginatedLoansDto> {
    return this.loansService.listLoans({
      actor,
      status: query.status,
      limit: query.limit,
      cursor: query.cursor,
    });
  }

  @Get(':id')
  @Roles(UserRole.MEMBER, UserRole.OPERATOR)
  getLoanById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('id', uuidParamPipe) loanId: string,
  ): Promise<LoanDetailsDto> {
    return this.loansService.getLoanById({ actor, loanId });
  }

  @Post(':id/pickup')
  @Roles(UserRole.OPERATOR)
  async pickupLoan(
    @CurrentActor() actor: AuthenticatedActor,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Param('id', uuidParamPipe) loanId: string,
    @Body(EmptyBodyPipe) _body: Record<string, never>,
    @Req() req: AuthenticatedRequest,
    @Res() res: ExpressResponseLike,
  ): Promise<void> {
    const result = await this.loansService.pickupLoan({
      actor,
      idempotencyKey,
      loanId,
      requestId: req.requestId ?? 'unknown',
    });
    sendIdempotentResponse(res, result);
  }

  @Post(':id/return')
  @Roles(UserRole.OPERATOR)
  async returnLoan(
    @CurrentActor() actor: AuthenticatedActor,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Param('id', uuidParamPipe) loanId: string,
    @Body(EmptyBodyPipe) _body: Record<string, never>,
    @Req() req: AuthenticatedRequest,
    @Res() res: ExpressResponseLike,
  ): Promise<void> {
    const result = await this.loansService.returnLoan({
      actor,
      idempotencyKey,
      loanId,
      requestId: req.requestId ?? 'unknown',
    });
    sendIdempotentResponse(res, result);
  }

  @Post(':id/cancel')
  @Roles(UserRole.MEMBER)
  async cancelLoan(
    @CurrentActor() actor: AuthenticatedActor,
    @IdempotencyKeyHeader(IdempotencyKeyPipe) idempotencyKey: string,
    @Param('id', uuidParamPipe) loanId: string,
    @Body(EmptyBodyPipe) _body: Record<string, never>,
    @Res() res: ExpressResponseLike,
  ): Promise<void> {
    const result = await this.loansService.cancelLoan({
      actor,
      idempotencyKey,
      loanId,
    });
    sendIdempotentResponse(res, result);
  }
}
