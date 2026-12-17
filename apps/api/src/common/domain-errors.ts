import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@toolloop/contracts';

export class DomainHttpError extends Error {
  constructor(
    public readonly status: HttpStatus,
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainHttpError';
  }
}

export class ValidationDomainError extends DomainHttpError {
  constructor(message = 'Invalid request input.') {
    super(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, message);
  }
}

export class IdempotencyKeyRequiredError extends DomainHttpError {
  constructor(message = 'Header Idempotency-Key is required for this operation.') {
    super(HttpStatus.BAD_REQUEST, ErrorCode.IDEMPOTENCY_KEY_REQUIRED, message);
  }
}

export class UnauthenticatedDomainError extends DomainHttpError {
  constructor(message = 'Authentication credentials are missing or invalid.') {
    super(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHENTICATED, message);
  }
}

export class ForbiddenDomainError extends DomainHttpError {
  constructor(message = 'Authenticated actor does not have permission for this operation.') {
    super(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN, message);
  }
}

export class NotFoundDomainError extends DomainHttpError {
  constructor(message = 'Resource not found.') {
    super(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, message);
  }
}

export class ConflictDomainError extends DomainHttpError {
  constructor(
    code:
      | typeof ErrorCode.TOOL_UNAVAILABLE
      | typeof ErrorCode.INVALID_LOAN_STATE
      | typeof ErrorCode.IDEMPOTENCY_KEY_REUSED,
    message: string,
  ) {
    super(HttpStatus.CONFLICT, code, message);
  }
}

export class ServiceUnavailableDomainError extends DomainHttpError {
  constructor(message = 'Database service is temporarily unavailable.') {
    super(HttpStatus.SERVICE_UNAVAILABLE, ErrorCode.SERVICE_UNAVAILABLE, message);
  }
}
