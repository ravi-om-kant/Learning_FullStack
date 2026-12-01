import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['./tests/globalSetup.ts'],
    setupFiles: ['./tests/setup.ts'],
    // All test files share one PostgreSQL test database, so run them one at a time.
    fileParallelism: false,
    // Worker threads shut down cleanly after the database and HTTP clients are closed.
    pool: 'threads',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
