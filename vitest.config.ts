import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/server.ts', 'src/openapi/generate.ts', 'src/**/*.d.ts'],
      reporter: ['text', 'lcov'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
        'src/authz/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
        'src/modules/auth/**': { lines: 100, functions: 100, branches: 100, statements: 100 },
      },
    },
  },
});
