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
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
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

const idempotencyHeaderDoc = {
  name: 'Idempotency-Key',
  required: true,
  description: 'Caller-supplied idempotency key (1..128 printable ASCII chars, e.g. UUID)',
};

@ApiTags('Loans')
@ApiBearerAuth()
@Controller('loans')
export class LoansController {
  constructor(private readonly loansService: LoansService) {}

  @Post()
  @Roles(UserRole.MEMBER)
  @ApiOperation({ summary: 'Reserve a physical tool unit (MEMBER)' })
  @ApiHeader(idempotencyHeaderDoc)
  @ApiResponse({ status: 201, description: 'Loan reserved (includes Location header)' })
  @ApiResponse({ status: 400, description: 'Validation or missing Idempotency-Key error' })
  @ApiResponse({ status: 404, description: 'Tool unit not found' })
  @ApiResponse({ status: 409, description: 'TOOL_UNAVAILABLE or IDEMPOTENCY_KEY_REUSED' })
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
  @ApiOperation({ summary: 'List loans (MEMBER sees own; OPERATOR sees all)' })
  @ApiResponse({ status: 200, description: 'Paginated loans list' })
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
  @ApiOperation({ summary: 'Get loan details and processed event receipts' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Loan details with receipts' })
  @ApiResponse({ status: 404, description: 'Loan not found or belongs to another member' })
  getLoanById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('id', uuidParamPipe) loanId: string,
  ): Promise<LoanDetailsDto> {
    return this.loansService.getLoanById({ actor, loanId });
  }

  @Post(':id/pickup')
  @Roles(UserRole.OPERATOR)
  @ApiOperation({ summary: 'Confirm physical tool pickup (OPERATOR)' })
  @ApiHeader(idempotencyHeaderDoc)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Loan transitioned to CHECKED_OUT' })
  @ApiResponse({ status: 404, description: 'Loan not found' })
  @ApiResponse({ status: 409, description: 'INVALID_LOAN_STATE or IDEMPOTENCY_KEY_REUSED' })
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
  @ApiOperation({ summary: 'Confirm physical tool return and release unit immediately (OPERATOR)' })
  @ApiHeader(idempotencyHeaderDoc)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Loan transitioned to RETURNED' })
  @ApiResponse({ status: 404, description: 'Loan not found' })
  @ApiResponse({ status: 409, description: 'INVALID_LOAN_STATE or IDEMPOTENCY_KEY_REUSED' })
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
  @ApiOperation({ summary: 'Cancel own reserved loan and release unit immediately (MEMBER)' })
  @ApiHeader(idempotencyHeaderDoc)
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Loan transitioned to CANCELED' })
  @ApiResponse({ status: 404, description: 'Loan not found or belongs to another member' })
  @ApiResponse({ status: 409, description: 'INVALID_LOAN_STATE or IDEMPOTENCY_KEY_REUSED' })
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
