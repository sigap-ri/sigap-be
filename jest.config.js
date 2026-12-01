// Uji unit (src/**/*.spec.ts) + e2e (test/e2e/*.e2e-spec.ts). Postgres asli (embedded-postgres) dinyalakan sekali per
// run oleh test/setup/global-setup.ts; setiap file uji mendapat database sendiri dari template yang sudah dimigrasi.
const swc = ['@swc/jest', {
  jsc: {
    parser: { syntax: 'typescript', decorators: true },
    transform: { legacyDecorator: true, decoratorMetadata: true },
    target: 'es2023',
  },
  // ignoreDynamic: `import()` tetap impor asli (dipakai global setup untuk paket ESM embedded-postgres).
  module: { type: 'commonjs', ignoreDynamic: true },
}];

/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  testMatch: ['**/*.spec.ts', '**/*.e2e-spec.ts'],
  transform: { '^.+\\.(ts|js)$': swc },
  // Kysely hanya ESM; diubah ke CommonJS oleh swc agar bisa dimuat runtime Jest.
  transformIgnorePatterns: ['/node_modules/(?!kysely/)'],
  globalSetup: '<rootDir>/test/setup/global-setup.ts',
  globalTeardown: '<rootDir>/test/setup/global-teardown.ts',
  setupFiles: ['reflect-metadata'],
  testTimeout: 30000,
  collectCoverageFrom: ['src/**/*.ts', '!src/cli/**', '!src/main.ts', '!src/db/types.ts', '!src/db/embedded-postgres.ts', '!src/**/*.spec.ts'],
  coverageThreshold: { global: { lines: 85 } },
  coverageReporters: ['text-summary', 'lcov'],
};
