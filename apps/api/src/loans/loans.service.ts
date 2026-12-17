import { Injectable } from '@nestjs/common';
import {
  computeRequestFingerprint,
  decodeLoanCursor,
  encodeLoanCursor,
  ErrorCode,
  LoanStatus,
  OutboxEventType,
  UserRole,
} from '@toolloop/contracts';
import { Prisma, type DbOutboxEventType, type EventReceipt, type Loan } from '@toolloop/database';
import type { AuthenticatedActor } from '../auth/auth.types';
import { ConflictDomainError, NotFoundDomainError } from '../common/domain-errors';
import {
  TransactionalIdempotencyRunner,
  type IdempotentRunResult,
} from '../idempotency/transactional-idempotency.runner';
import { LoansRepository } from './loans.repository';
import { OutboxRepository } from './outbox.repository';

export interface LoanDto {
  id: string;
  toolId: string;
  memberId: string;
  status: LoanStatus;
  createdAt: string;
  checkedOutAt: string | null;
  returnedAt: string | null;
  canceledAt: string | null;
}

export interface EventReceiptDto {
  eventId: string;
  loanId: string;
  type: OutboxEventType;
  processedAt: string;
}

export interface LoanDetailsDto extends LoanDto {
  receipts: EventReceiptDto[];
}

export interface PaginatedLoansDto {
  items: LoanDto[];
  nextCursor: string | null;
}

const DEFAULT_LIMIT = 20;

function mapDbEventType(type: DbOutboxEventType): OutboxEventType {
  return type === 'LOAN_CHECKED_OUT'
    ? OutboxEventType.LOAN_CHECKED_OUT
    : OutboxEventType.LOAN_RETURNED;
}

function serializeLoan(loan: Loan): LoanDto {
  return {
    id: loan.id,
    toolId: loan.toolId,
    memberId: loan.memberId,
    status: loan.status as LoanStatus,
    createdAt: loan.createdAt.toISOString(),
    checkedOutAt: loan.checkedOutAt ? loan.checkedOutAt.toISOString() : null,
    returnedAt: loan.returnedAt ? loan.returnedAt.toISOString() : null,
    canceledAt: loan.canceledAt ? loan.canceledAt.toISOString() : null,
  };
}

function serializeReceipt(receipt: EventReceipt): EventReceiptDto {
  return {
    eventId: receipt.eventId,
    loanId: receipt.loanId,
    type: mapDbEventType(receipt.type),
    processedAt: receipt.processedAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class LoansService {
  constructor(
    private readonly loansRepo: LoansRepository,
    private readonly outboxRepo: OutboxRepository,
    private readonly idempotencyRunner: TransactionalIdempotencyRunner,
  ) {}

  async createLoan(params: {
    actor: AuthenticatedActor;
    idempotencyKey: string;
    toolId: string;
  }): Promise<IdempotentRunResult<LoanDto>> {
    const fingerprint = computeRequestFingerprint('POST', '/v1/loans', {
      toolId: params.toolId,
    });

    return this.idempotencyRunner.run({
      actorId: params.actor.id,
      key: params.idempotencyKey,
      fingerprint,
      execute: async (tx) => {
        const tool = await this.loansRepo.findToolById(tx, params.toolId);
        if (!tool) {
          throw new NotFoundDomainError('Tool unit not found.');
        }

        let created: Loan;
        try {
          created = await this.loansRepo.createReserved(tx, {
            toolId: params.toolId,
            memberId: params.actor.id,
          });
        } catch (error: unknown) {
          if (isUniqueViolation(error)) {
            throw new ConflictDomainError(
              ErrorCode.TOOL_UNAVAILABLE,
              'Tool unit is currently unavailable.',
            );
          }
          throw error;
        }

        return {
          status: 201,
          headers: { Location: `/v1/loans/${created.id}` },
          body: serializeLoan(created),
        };
      },
    });
  }

  async listLoans(params: {
    actor: AuthenticatedActor;
    status?: LoanStatus;
    limit?: number;
    cursor?: string;
  }): Promise<PaginatedLoansDto> {
    const limit = params.limit ?? DEFAULT_LIMIT;
    const decodedCursor = params.cursor ? decodeLoanCursor(params.cursor) : undefined;
    const scopedMemberId =
      params.actor.role === UserRole.MEMBER ? params.actor.id : undefined;

    const { rows, hasMore } = await this.loansRepo.listLoans({
      memberId: scopedMemberId,
      status: params.status,
      limit,
      cursor: decodedCursor,
    });

    const items = rows.map(serializeLoan);
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last ? encodeLoanCursor({ createdAt: last.createdAt, id: last.id }) : null;

    return { items, nextCursor };
  }

  async getLoanById(params: {
    actor: AuthenticatedActor;
    loanId: string;
  }): Promise<LoanDetailsDto> {
    const loan = await this.loansRepo.findByIdWithReceipts(params.loanId);
    if (!loan) {
      throw new NotFoundDomainError('Loan not found.');
    }

    if (params.actor.role === UserRole.MEMBER && loan.memberId !== params.actor.id) {
      throw new NotFoundDomainError('Loan not found.');
    }

    return {
      ...serializeLoan(loan),
      receipts: loan.receipts.map(serializeReceipt),
    };
  }

  async pickupLoan(params: {
    actor: AuthenticatedActor;
    idempotencyKey: string;
    loanId: string;
    requestId: string;
  }): Promise<IdempotentRunResult<LoanDto>> {
    const fingerprint = computeRequestFingerprint('POST', `/v1/loans/${params.loanId}/pickup`, {});

    return this.idempotencyRunner.run({
      actorId: params.actor.id,
      key: params.idempotencyKey,
      fingerprint,
      execute: async (tx) => {
        const now = new Date();
        const updatedCount = await this.loansRepo.transitionStatus(tx, {
          id: params.loanId,
          expectedStatus: 'RESERVED',
          nextStatus: 'CHECKED_OUT',
          checkedOutAt: now,
        });

        if (updatedCount === 0) {
          const existing = await this.loansRepo.findByIdTx(tx, params.loanId);
          if (!existing) {
            throw new NotFoundDomainError('Loan not found.');
          }
          throw new ConflictDomainError(
            ErrorCode.INVALID_LOAN_STATE,
            `Cannot pick up loan in state ${existing.status}.`,
          );
        }

        const updated = await this.loansRepo.findByIdTx(tx, params.loanId);
        if (!updated) {
          throw new NotFoundDomainError('Loan not found.');
        }

        await this.outboxRepo.enqueue(tx, {
          loanId: updated.id,
          toolId: updated.toolId,
          type: OutboxEventType.LOAN_CHECKED_OUT,
          occurredAt: now,
          correlationId: params.requestId,
        });

        return {
          status: 200,
          body: serializeLoan(updated),
        };
      },
    });
  }

  async returnLoan(params: {
    actor: AuthenticatedActor;
    idempotencyKey: string;
    loanId: string;
    requestId: string;
  }): Promise<IdempotentRunResult<LoanDto>> {
    const fingerprint = computeRequestFingerprint('POST', `/v1/loans/${params.loanId}/return`, {});

    return this.idempotencyRunner.run({
      actorId: params.actor.id,
      key: params.idempotencyKey,
      fingerprint,
      execute: async (tx) => {
        const now = new Date();
        const updatedCount = await this.loansRepo.transitionStatus(tx, {
          id: params.loanId,
          expectedStatus: 'CHECKED_OUT',
          nextStatus: 'RETURNED',
          returnedAt: now,
        });

        if (updatedCount === 0) {
          const existing = await this.loansRepo.findByIdTx(tx, params.loanId);
          if (!existing) {
            throw new NotFoundDomainError('Loan not found.');
          }
          throw new ConflictDomainError(
            ErrorCode.INVALID_LOAN_STATE,
            `Cannot return loan in state ${existing.status}.`,
          );
        }

        const updated = await this.loansRepo.findByIdTx(tx, params.loanId);
        if (!updated) {
          throw new NotFoundDomainError('Loan not found.');
        }

        await this.outboxRepo.enqueue(tx, {
          loanId: updated.id,
          toolId: updated.toolId,
          type: OutboxEventType.LOAN_RETURNED,
          occurredAt: now,
          correlationId: params.requestId,
        });

        return {
          status: 200,
          body: serializeLoan(updated),
        };
      },
    });
  }

  async cancelLoan(params: {
    actor: AuthenticatedActor;
    idempotencyKey: string;
    loanId: string;
  }): Promise<IdempotentRunResult<LoanDto>> {
    const fingerprint = computeRequestFingerprint('POST', `/v1/loans/${params.loanId}/cancel`, {});

    return this.idempotencyRunner.run({
      actorId: params.actor.id,
      key: params.idempotencyKey,
      fingerprint,
      execute: async (tx) => {
        const existing = await this.loansRepo.findByIdTx(tx, params.loanId);
        if (!existing || existing.memberId !== params.actor.id) {
          throw new NotFoundDomainError('Loan not found.');
        }

        const now = new Date();
        const updatedCount = await this.loansRepo.transitionStatus(tx, {
          id: params.loanId,
          memberId: params.actor.id,
          expectedStatus: 'RESERVED',
          nextStatus: 'CANCELED',
          canceledAt: now,
        });

        if (updatedCount === 0) {
          throw new ConflictDomainError(
            ErrorCode.INVALID_LOAN_STATE,
            `Cannot cancel loan in state ${existing.status}.`,
          );
        }

        const updated = await this.loansRepo.findByIdTx(tx, params.loanId);
        if (!updated) {
          throw new NotFoundDomainError('Loan not found.');
        }

        return {
          status: 200,
          body: serializeLoan(updated),
        };
      },
    });
  }
}
