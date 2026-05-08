import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globalSetup: ['src/__tests__/globalSetup.ts'],
    pool: 'forks',
    forks: { singleFork: true },
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
