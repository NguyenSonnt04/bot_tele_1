import { AccountStatus, AdminRole } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AccountsService } from './accounts.service';

const crypto = new CryptoService();

function fixture(status: AccountStatus, role: AdminRole) {
  const row = {
    id: 4n, productId: 3n, botId: 2n, status, credentialEncrypted: crypto.encrypt('opaque-key'),
    searchHint: 'opaque-key',
  };
  const lock = vi.fn().mockResolvedValue([{ ...row, stockMode: 'ACCOUNT_POOL' }]);
  const tx = {
    $queryRaw: lock,
    auditLog: { createMany: vi.fn() },
    product: { findUnique: vi.fn().mockResolvedValue({ id: 3n, botId: 2n }) },
    productAccount: {
      findUnique: vi.fn().mockResolvedValue(row),
      findFirst: vi.fn().mockResolvedValue({ id: 7n }),
      findMany: vi.fn().mockResolvedValue([row]),
      count: vi.fn().mockResolvedValue(1),
    },
    adminUser: {
      findFirst: vi.fn(({ where }) => where.OR[1].permissions.some.role.in.includes(role) ? { id: 1n } : null),
    },
  };
  const db = { ...tx, $transaction: (callback: (t: typeof tx) => unknown) => callback(tx) };
  return { tx, service: new AccountsService(db as unknown as PrismaService, crypto, {} as never, {} as never) };
}

describe('inventory privacy and integrity', () => {
  it.each(['AVAILABLE', 'RESERVED', 'SOLD', 'WARRANTY_REPLACED', 'DEFECTIVE'] as const)(
    'checks permissions before decrypting %s', async status => {
      const stock = status === 'AVAILABLE' || status === 'RESERVED';
      for (const role of ['INVENTORY', 'OWNER', 'SUPPORT', 'ACCOUNTANT'] as const) {
        const { tx, service } = fixture(status, role);
        if (role === 'OWNER' || role === (stock ? 'INVENTORY' : 'SUPPORT')) {
          await expect(service.reveal(4n, 1n)).resolves.toMatchObject({ credential: 'opaque-key' });
          expect(tx.auditLog.createMany).toHaveBeenCalledOnce();
        } else {
          await expect(service.reveal(4n, 1n)).rejects.toMatchObject({ status: 403 });
          expect(tx.auditLog.createMany).not.toHaveBeenCalled();
        }
      }
    },
  );

  it('refuses the whole reveal if a selected account is outside the current role', async () => {
    for (const role of ['INVENTORY', 'SUPPORT'] as const) {
      const { tx, service } = fixture('AVAILABLE', role);
      const identifiers = { productId: 3n, botId: 2n };
      tx.$queryRaw.mockResolvedValueOnce([
        { ...identifiers, id: 4n, status: 'AVAILABLE' },
        { ...identifiers, id: 5n, status: 'SOLD' },
      ]);
      await expect(service.revealMany(3n, [4n, 5n], 1n)).rejects.toMatchObject({ status: 403 });
      expect(tx.auditLog.createMany).not.toHaveBeenCalled();
    }
  });

  it('keeps opaque credentials out of search hints and inventory responses', async () => {
    const { service } = fixture('SOLD', 'INVENTORY');
    const { items } = await service.listForProduct(1n, { productId: 3n });
    expect(items[0]).not.toHaveProperty('searchHint');
    expect(items[0]).toMatchObject({ maskedCredential: '******', canReveal: false });
    expect(crypto.extractSearchHint('opaque-key')).toBe('');
    expect(crypto.extractSearchHint('https://example.org/download/key')).toBe('');
    expect(crypto.maskCredential('user\tsecret@example.org')).not.toContain('secret');
  });

  it('checks duplicates after locking the same product for import and edit', async () => {
    const { tx, service } = fixture('AVAILABLE', 'INVENTORY');
    await expect(service.addSingle(3n, { credential: 'existing' }, 1n)).rejects.toMatchObject({ status: 400 });
    await expect(service.updateCredential(4n, 'existing', 1n)).rejects.toMatchObject({ status: 400 });
    for (const i of [0, 1]) {
      expect(tx.$queryRaw.mock.invocationCallOrder[i]).toBeLessThan(tx.productAccount.findFirst.mock.invocationCallOrder[i]);
    }
  });

  it('prevents staff without history access from probing sold logins through expanded comparisons', async () => {
    const { tx, service } = fixture('SOLD', 'INVENTORY');
    await expect(service.addSingle(3n, { credential: 'fixture', duplicateCriterion: 'LOGIN' }, 1n))
      .rejects.toMatchObject({ status: 403 });
    await expect(service.addBulk(3n, { rawText: 'fixture', duplicateCaseSensitive: false }, 1n))
      .rejects.toMatchObject({ status: 403 });
    expect(tx.productAccount.findMany).not.toHaveBeenCalled();
  });
});
