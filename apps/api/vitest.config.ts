import { defineConfig } from 'vitest/config';
import { randomBytes } from 'node:crypto';

export default defineConfig({
  envDir: false,
  test: {
    env: {
      APP_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      APP_HASH_PEPPER: randomBytes(32).toString('hex'),
      JWT_SECRET: randomBytes(32).toString('hex'),
    },
    include: ['src/**/*.spec.ts'],
    exclude: ['src/test/**/*-e2e.spec.ts', 'node_modules/**'],
  },
});
