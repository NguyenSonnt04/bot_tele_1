import { defineConfig } from 'vitest/config';

import { config } from 'dotenv';
import { resolve } from 'node:path';
import { testTarget } from './src/test/verify-test-database';

// Never fall back to DATABASE_URL from the development environment.
const target = testTarget(process.env.TEST_DATABASE_URL);
process.env.DATABASE_URL = target.href;
config({ path: resolve(__dirname, '../../.env'), override: false, quiet: true });

export default defineConfig({
  test: {
    globalSetup: ['./src/test/verify-test-database.ts'],
    fileParallelism: false,
    include: ['src/test/**/*-e2e.spec.ts'],
    env: { DATABASE_URL: target.href, INTERNAL_ADMIN_USERNAME: '', THUEAPIBANK_ACB_API_TOKEN: '', THUEAPIBANK_MOMO_AMOUNTS: 'false' },
  },
});
