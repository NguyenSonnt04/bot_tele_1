import { defineConfig } from 'vitest/config';

import { randomBytes } from 'node:crypto';
import { testTarget } from './src/test/verify-test-database';

// Never fall back to DATABASE_URL from the development environment.
const target = testTarget(process.env.TEST_DATABASE_URL);
process.env.DATABASE_URL = target.href;
for (const name of Object.keys(process.env)) {
  if (/^BINANCE_API_(KEY|SECRET)_/i.test(name)) delete process.env[name];
}

export default defineConfig({
  envDir: false,
  test: {
    globalSetup: ['./src/test/setup-e2e.ts'],
    fileParallelism: false,
    include: ['src/test/**/*-e2e.spec.ts'],
    env: {
      NODE_ENV: 'test', DATABASE_URL: target.href,
      APP_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      APP_HASH_PEPPER: randomBytes(32).toString('hex'),
      JWT_SECRET: randomBytes(32).toString('hex'),
      INTERNAL_ADMIN_USERNAME: '', THUEAPIBANK_ACB_API_TOKEN: '', THUEAPIBANK_MOMO_AMOUNTS: 'false',
      THUEAPIBANK_WEBHOOK_SECRET: '', THUEAPIBANK_WEBHOOK_CHANNEL_ID: '', THUEAPIBANK_CHANNEL_ID: '',
      SUPPLIER_API_ENDPOINTS: '', PARTNER_API_ENDPOINT: '', PARTNER_API_DOCS_URL: '',
    },
  },
});
