import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { UserRole } from '@toolloop/contracts';
import { SEED_USER_IDS } from '@toolloop/database';
import type { AuthenticatedActor } from './auth.types';
import type { TokenVerifier } from './token-verifier.port';

export const AUTH_ENV_TOKEN = Symbol('AUTH_ENV_TOKEN');

interface TokenBinding {
  digest: Buffer;
  actor: AuthenticatedActor;
}

const ALLOWED_LOCAL_ENVS = new Set(['development', 'test']);

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

@Injectable()
export class StaticEnvTokenVerifier implements TokenVerifier {
  private readonly bindings: TokenBinding[];

  constructor(
    @Optional() @Inject(AUTH_ENV_TOKEN) envSource: NodeJS.ProcessEnv = process.env,
  ) {
    const nodeEnv = (envSource.NODE_ENV ?? 'development').trim().toLowerCase();
    if (!ALLOWED_LOCAL_ENVS.has(nodeEnv)) {
      throw new Error(
        `StaticEnvTokenVerifier is only allowed in development or test environments (received NODE_ENV="${nodeEnv}").`,
      );
    }

    const specs: Array<{ envKey: string; actor: AuthenticatedActor }> = [
      {
        envKey: 'DEMO_MEMBER_1_TOKEN',
        actor: { id: SEED_USER_IDS.MEMBER_1, role: UserRole.MEMBER },
      },
      {
        envKey: 'DEMO_MEMBER_2_TOKEN',
        actor: { id: SEED_USER_IDS.MEMBER_2, role: UserRole.MEMBER },
      },
      {
        envKey: 'DEMO_OPERATOR_TOKEN',
        actor: { id: SEED_USER_IDS.OPERATOR_1, role: UserRole.OPERATOR },
      },
    ];

    const seenHexDigests = new Set<string>();
    this.bindings = specs.map(({ envKey, actor }) => {
      const rawToken = envSource[envKey]?.trim();
      if (!rawToken) {
        throw new Error(`Required local demo auth env variable ${envKey} is missing or empty.`);
      }

      const digest = sha256(rawToken);
      const hex = digest.toString('hex');
      if (seenHexDigests.has(hex)) {
        throw new Error(`Duplicate demo auth token detected for ${envKey}; all actor tokens must be unique.`);
      }
      seenHexDigests.add(hex);

      return { digest, actor };
    });
  }

  async verify(token: string): Promise<AuthenticatedActor | null> {
    if (!token) {
      return null;
    }

    const incomingDigest = sha256(token);
    let matchedActor: AuthenticatedActor | null = null;

    for (const binding of this.bindings) {
      if (timingSafeEqual(incomingDigest, binding.digest)) {
        matchedActor = binding.actor;
      }
    }

    return matchedActor;
  }
}
