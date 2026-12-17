import { UserRole } from '@toolloop/contracts';
import { SEED_USER_IDS } from '@toolloop/database';
import { StaticEnvTokenVerifier } from '@toolloop/api/auth/static-env-token.verifier';

describe('StaticEnvTokenVerifier (Task 5)', () => {
  const validEnv = {
    NODE_ENV: 'test',
    DEMO_MEMBER_1_TOKEN: 'member-one-secret-token',
    DEMO_MEMBER_2_TOKEN: 'member-two-secret-token',
    DEMO_OPERATOR_TOKEN: 'operator-one-secret-token',
  };

  it('fails fast when NODE_ENV is production or any non-local environment', () => {
    expect(
      () => new StaticEnvTokenVerifier({ ...validEnv, NODE_ENV: 'production' }),
    ).toThrow(/development|test/i);

    expect(
      () => new StaticEnvTokenVerifier({ ...validEnv, NODE_ENV: 'staging' }),
    ).toThrow(/development|test/i);
  });

  it('fails fast when required demo tokens are missing or duplicated', () => {
    expect(
      () => new StaticEnvTokenVerifier({ ...validEnv, DEMO_OPERATOR_TOKEN: '' }),
    ).toThrow(/DEMO_OPERATOR_TOKEN/i);

    expect(
      () =>
        new StaticEnvTokenVerifier({
          ...validEnv,
          DEMO_MEMBER_2_TOKEN: validEnv.DEMO_MEMBER_1_TOKEN,
        }),
    ).toThrow(/unique|duplicate/i);
  });

  it('resolves expected actors for valid member and operator tokens', async () => {
    const verifier = new StaticEnvTokenVerifier(validEnv);

    await expect(verifier.verify(validEnv.DEMO_MEMBER_1_TOKEN)).resolves.toEqual({
      id: SEED_USER_IDS.MEMBER_1,
      role: UserRole.MEMBER,
    });
    await expect(verifier.verify(validEnv.DEMO_MEMBER_2_TOKEN)).resolves.toEqual({
      id: SEED_USER_IDS.MEMBER_2,
      role: UserRole.MEMBER,
    });
    await expect(verifier.verify(validEnv.DEMO_OPERATOR_TOKEN)).resolves.toEqual({
      id: SEED_USER_IDS.OPERATOR_1,
      role: UserRole.OPERATOR,
    });
  });

  it('returns null for unknown, empty, or partial tokens', async () => {
    const verifier = new StaticEnvTokenVerifier(validEnv);

    await expect(verifier.verify('')).resolves.toBeNull();
    await expect(verifier.verify('member-one-secret')).resolves.toBeNull();
    await expect(verifier.verify('wrong-token')).resolves.toBeNull();
  });
});
