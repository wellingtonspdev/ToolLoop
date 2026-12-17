import { randomUUID } from 'node:crypto';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ErrorCode, ErrorResponseBody, InvalidCursorError } from '@toolloop/contracts';
import { DomainHttpError } from './domain-errors';
import type { RequestWithContext } from './request-id.middleware';

interface HttpResponseLike {
  status(code: number): { json(body: ErrorResponseBody): void };
}

const TRANSIENT_DB_CODES = new Set([
  'P1001',
  'P1002',
  'P1017',
  'P2024',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  '57P01',
  '57P03',
  '08006',
  '08001',
]);

function isTransientDbError(exception: unknown): boolean {
  if (!exception || typeof exception !== 'object') {
    return false;
  }
  const code = (exception as { code?: unknown }).code;
  if (typeof code === 'string' && TRANSIENT_DB_CODES.has(code)) {
    return true;
  }
  const name = (exception as { name?: unknown }).name;
  return name === 'PrismaClientInitializationError';
}

function mapHttpStatusToErrorCode(status: number): ErrorCode {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return ErrorCode.VALIDATION_ERROR;
    case HttpStatus.UNAUTHORIZED:
      return ErrorCode.UNAUTHENTICATED;
    case HttpStatus.FORBIDDEN:
      return ErrorCode.FORBIDDEN;
    case HttpStatus.NOT_FOUND:
      return ErrorCode.NOT_FOUND;
    case HttpStatus.SERVICE_UNAVAILABLE:
      return ErrorCode.SERVICE_UNAVAILABLE;
    default:
      return ErrorCode.INTERNAL_ERROR;
  }
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<RequestWithContext>();
    const response = ctx.getResponse<HttpResponseLike>();
    const requestId = request.requestId ?? randomUUID();

    if (exception instanceof DomainHttpError) {
      response.status(exception.status).json({
        code: exception.code,
        message: exception.message,
        requestId,
      });
      return;
    }

    if (exception instanceof InvalidCursorError) {
      response.status(HttpStatus.BAD_REQUEST).json({
        code: ErrorCode.VALIDATION_ERROR,
        message: exception.message,
        requestId,
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();
      let message = exception.message;
      let code = mapHttpStatusToErrorCode(status);

      if (rawResponse && typeof rawResponse === 'object') {
        const record = rawResponse as { code?: unknown; message?: unknown };
        if (typeof record.code === 'string' && Object.values(ErrorCode).includes(record.code as ErrorCode)) {
          code = record.code as ErrorCode;
        }
        if (Array.isArray(record.message)) {
          message = record.message.join('; ');
        } else if (typeof record.message === 'string') {
          message = record.message;
        }
      }

      response.status(status).json({ code, message, requestId });
      return;
    }

    if (isTransientDbError(exception)) {
      this.logger.error(
        JSON.stringify({
          service: 'api',
          requestId,
          errorCode: ErrorCode.SERVICE_UNAVAILABLE,
          reason: 'database_unavailable',
        }),
      );
      response.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        code: ErrorCode.SERVICE_UNAVAILABLE,
        message: 'Database service is temporarily unavailable.',
        requestId,
      });
      return;
    }

    this.logger.error(
      JSON.stringify({
        service: 'api',
        requestId,
        errorCode: ErrorCode.INTERNAL_ERROR,
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      }),
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: ErrorCode.INTERNAL_ERROR,
      message: 'An unexpected internal error occurred.',
      requestId,
    });
  }
}
