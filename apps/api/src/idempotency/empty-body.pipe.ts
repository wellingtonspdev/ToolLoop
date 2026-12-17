import { Injectable, PipeTransform } from '@nestjs/common';
import { ValidationDomainError } from '../common/domain-errors';

@Injectable()
export class EmptyBodyPipe implements PipeTransform<unknown, Record<string, never>> {
  transform(value: unknown): Record<string, never> {
    if (value === undefined || value === null) {
      return {};
    }

    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new ValidationDomainError('This endpoint does not accept a request body.');
    }

    if (Object.keys(value as Record<string, unknown>).length > 0) {
      throw new ValidationDomainError('This endpoint does not accept body properties.');
    }

    return {};
  }
}
