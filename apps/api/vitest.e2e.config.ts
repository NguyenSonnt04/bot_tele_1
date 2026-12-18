import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/test/**/*-e2e.spec.ts'],
    env: { INTERNAL_ADMIN_USERNAME: '', THUEAPIBANK_ACB_API_TOKEN: '', THUEAPIBANK_MOMO_AMOUNTS: 'false' },
  },
});
