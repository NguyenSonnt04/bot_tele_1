import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { testTarget, verifyTestDirectory } from './verify-test-database';

describe('E2E database isolation', () => {
  it.each([undefined, 'postgresql://localhost:5433/test', 'postgresql://localhost:5432/test',
    'postgresql://localhost:5439/bot_telegram', 'postgresql://example.invalid:5439/bot_test',
    'postgresql://127.0.0.1:5432/test', 'postgresql://127.0.0.1:5433/test',
    'postgresql://localhost:55432/test', 'postgresql://[::1]:55432/test',
    'postgresql://127.0.0.1:55432/test?host=elsewhere'])('rejects an implicit or unsafe destination (%#)', value => {
    expect(() => testTarget(value)).toThrow('TEST_DATABASE_URL');
  });
  it('requires an explicit matching PostgreSQL cluster even with a correctly named database', () => {
    const dir = resolve('fixture');
    expect(() => verifyTestDirectory(dir)).toThrow('TEST_DATABASE_DIRECTORY');
    expect(() => verifyTestDirectory(dir, 'fixture')).toThrow('TEST_DATABASE_DIRECTORY');
    expect(() => verifyTestDirectory(dir, resolve('other'))).toThrow('TEST_DATABASE_DIRECTORY');
    expect(() => verifyTestDirectory(resolve('.PGDATA'), resolve('.PGDATA'))).toThrow('TEST_DATABASE_DIRECTORY');
    expect(() => verifyTestDirectory(dir, dir)).not.toThrow();
  });
  it('accepts a named isolated local database', () => {
    expect(testTarget('postgresql://127.0.0.1:55432/bot_e2e?schema=public').port).toBe('55432');
  });
});
