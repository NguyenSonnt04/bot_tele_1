import { describe, expect, it } from 'vitest';
import { testTarget } from './verify-test-database';

describe('E2E database isolation', () => {
  it.each([undefined, 'postgresql://localhost:5433/test', 'postgresql://localhost:5432/test',
    'postgresql://localhost:5439/bot_telegram', 'postgresql://example.invalid:5439/bot_test',
    'postgresql://127.0.0.1:55432/test?host=elsewhere'])('rejects an implicit or unsafe destination (%#)', value => {
    expect(() => testTarget(value)).toThrow('TEST_DATABASE_URL');
  });
  it('accepts a named isolated local database', () => {
    expect(testTarget('postgresql://127.0.0.1:55432/bot_e2e?schema=public').port).toBe('55432');
  });
});
