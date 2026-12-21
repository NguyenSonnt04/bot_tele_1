import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import { PaymentsService } from './payments.service';
import { domesticProviders } from './payment-settings';

function setup(channel: { active: boolean; provider: string } | null) {
  const tx = {
    adminUser: { findFirst: vi.fn().mockResolvedValue({ id: 3n }) },
    $queryRaw: vi.fn().mockResolvedValueOnce([{ id: 7n }]).mockResolvedValueOnce(channel ? [channel] : []),
    order: { findFirst: vi.fn().mockResolvedValue(null) },
    paymentTransaction: { findFirst: vi.fn().mockResolvedValue(null) },
    walletDeposit: { findFirst: vi.fn().mockResolvedValue(null) },
    paymentChannel: { delete: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const service = new PaymentsService(
    { $transaction: (run: (db: typeof tx) => unknown) => run(tx) } as never, {} as never, {} as never, {} as never,
  );
  return { tx, remove: () => service.removeBank(7n, 41n, 3n) };
}

it.each(domesticProviders)('deletes an unused, paused %s account and records the provider', async provider => {
  const { tx, remove } = setup({ provider, active: false });
  await expect(remove()).resolves.toEqual({ success: true });
  const [sql, channelId, botId, providers] = tx.$queryRaw.mock.calls[1];
  expect(sql.join('')).toMatch(/bot_id = .*provider::text IN .*FOR UPDATE/s);
  expect([channelId, botId, providers.values]).toEqual([41n, 7n, domesticProviders]);
  expect(tx.paymentChannel.delete).toHaveBeenCalledWith({ where: { id: 41n } });
  expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
    botId: 7n, actorId: 3n, targetId: '41', metadataRedacted: { provider },
  }) });
});

it.each(['order', 'paymentTransaction', 'walletDeposit'] as const)('protects linked %s records', async relation => {
  const { tx, remove } = setup({ provider: 'THUEAPIBANK', active: false });
  tx[relation].findFirst.mockResolvedValueOnce({ id: 1n });
  await expect(remove()).rejects.toBeInstanceOf(ConflictException);
  expect(tx.paymentChannel.delete).not.toHaveBeenCalled();
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});

it('rejects active accounts, unknown channels and unauthorized callers', async () => {
  const active = setup({ provider: 'THUEAPIBANK', active: true });
  await expect(active.remove()).rejects.toBeInstanceOf(ConflictException);
  expect(active.tx.paymentChannel.delete).not.toHaveBeenCalled();
  await expect(setup(null).remove()).rejects.toBeInstanceOf(NotFoundException);
  const denied = setup({ provider: 'SEPAY', active: false });
  denied.tx.adminUser.findFirst.mockResolvedValueOnce(null);
  await expect(denied.remove()).rejects.toBeInstanceOf(ForbiddenException);
  expect(denied.tx.$queryRaw).not.toHaveBeenCalled();
});
