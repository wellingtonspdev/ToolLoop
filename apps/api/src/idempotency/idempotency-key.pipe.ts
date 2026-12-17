import { createParamDecorator, ExecutionContext, Injectable, PipeTransform } from '@nestjs/common';
import { isValidIdempotencyKey } from '@toolloop/contracts';
import type { RequestWithContext } from '../common/request-id.middleware';
import {
  IdempotencyKeyRequiredError,
  ValidationDomainError,
} from '../common/domain-errors';

export const IdempotencyKeyHeader = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): unknown => {
    const request = ctx.switchToHttp().getRequest<RequestWithContext>();
    return request.headers['idempotency-key'];
  },
);

@Injectable()
export class IdempotencyKeyPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    const raw = Array.isArray(value) ? value[0] : value;

    if (raw === undefined || raw === null) {
      throw new IdempotencyKeyRequiredError();
    }

    if (typeof raw !== 'string') {
      throw new ValidationDomainError('Idempotency-Key header must be a string.');
    }

    if (raw.trim().length === 0) {
      throw new IdempotencyKeyRequiredError();
    }

    if (!isValidIdempotencyKey(raw)) {
      throw new ValidationDomainError(
        'Idempotency-Key must be 1 to 128 printable ASCII characters without whitespace.',
      );
    }

    return raw;
  }
}
