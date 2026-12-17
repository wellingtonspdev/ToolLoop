import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { UnauthenticatedDomainError } from '../common/domain-errors';
import type { AuthenticatedActor, AuthenticatedRequest } from './auth.types';

export const CurrentActor = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedActor => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.actor) {
      throw new UnauthenticatedDomainError();
    }
    return request.actor;
  },
);
