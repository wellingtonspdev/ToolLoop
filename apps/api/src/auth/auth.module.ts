import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthGuard } from './auth.guard';
import { RolesGuard } from './roles.guard';
import { StaticEnvTokenVerifier } from './static-env-token.verifier';
import { TOKEN_VERIFIER } from './token-verifier.port';

@Module({
  providers: [
    StaticEnvTokenVerifier,
    {
      provide: TOKEN_VERIFIER,
      useExisting: StaticEnvTokenVerifier,
    },
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
  exports: [TOKEN_VERIFIER],
})
export class AuthModule {}
