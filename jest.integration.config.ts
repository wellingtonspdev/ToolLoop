import type { Config } from 'jest';

const config: Config = {
  displayName: 'integration',
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/tests/integration/**/*.spec.ts'],
  testTimeout: 30000,
  moduleNameMapper: {
    '^@toolloop/contracts$': '<rootDir>/packages/contracts/src/index.ts',
    '^@toolloop/database$': '<rootDir>/packages/database/src/index.ts',
    '^@toolloop/api/(.*)$': '<rootDir>/apps/api/src/$1',
    '^@toolloop/worker/(.*)$': '<rootDir>/apps/worker/src/$1',
  },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.base.json',
      },
    ],
  },
  clearMocks: true,
};

export default config;
