import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UnauthenticatedDomainError } from '../common/domain-errors';
import type { AuthenticatedRequest } from './auth.types';
import { IS_PUBLIC_KEY } from './public.decorator';
import { TOKEN_VERIFIER, type TokenVerifier } from './token-verifier.port';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly tokenVerifier: TokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawHeader = request.headers.authorization;
    const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!headerValue) {
      throw new UnauthenticatedDomainError();
    }

    const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
    const token = match?.[1];
    if (!token) {
      throw new UnauthenticatedDomainError();
    }

    const actor = await this.tokenVerifier.verify(token);
    if (!actor) {
      throw new UnauthenticatedDomainError();
    }

    request.actor = actor;
    return true;
  }
}
