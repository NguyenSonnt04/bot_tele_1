import { ConflictException } from '@nestjs/common';
import { afterEach, expect, it, vi } from 'vitest';
import { OrdersService } from '../orders/orders.service';
import { formatUsdtAmount, isBinanceReady, paymentSettings } from './payment-settings';

const settings = { binanceEnabled: true, binanceRoutes: [{ method: 'UID', destination: '1234', enabled: true }], usdtRateVnd: 25_000 };
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('rounds up only fractional USDT cents, even beyond safe JS integers', () => {
  expect(formatUsdtAmount(27_500n, 25_000)).toBe('1.10');
  expect(formatUsdtAmount(27_501n, 25_000)).toBe('1.11');
  expect(formatUsdtAmount(1n, 25_000)).toBe('0.01');
  expect(formatUsdtAmount(10_000_000_000_000_001n, 25_000)).toBe('400000000000.01');
  expect(isBinanceReady(paymentSettings({ ...settings, usdtRateVnd: 1.5 }, 10))).toBe(false);
});

const params = { botId: 1n, botUserId: 2n, productId: 3n, quantity: 1, binance: 'UID' as const };
const valid = {
  id: 3n, stockMode: 'INFINITE', priceVnd: 27_500n, settingsJson: null, supplierMaxCostVnd: null,
  infiniteContentEncrypted: 'content', maxQuantityPerOrder: 1,
};

function checkout(changes: object = {}, product: object = {}, uid = 1234) {
  vi.stubEnv('BINANCE_API_KEY_1', 'test-key');
  vi.stubEnv('BINANCE_API_SECRET_1', 'test-secret');
  const fetchAccount = vi.fn(async () => Response.json({ uid, canDeposit: true }));
  vi.stubGlobal('fetch', fetchAccount);
  const db = {
    $transaction: vi.fn((run: (tx: unknown) => unknown) => run(db)),
    $queryRaw: vi.fn().mockResolvedValueOnce([{ settings: { ...settings, ...changes } }]).mockResolvedValue([{ id: 2n, groupId: null }]),
    bot: { findFirst: vi.fn().mockResolvedValue({ paymentSettingsJson: settings }) },
    botUser: { findUnique: vi.fn().mockResolvedValue({ id: 2n, groupId: null }) },
    product: { findFirst: vi.fn().mockResolvedValueOnce(valid).mockResolvedValueOnce({ ...valid, ...product }) },
    order: { create: vi.fn() },
  };
  const crypto = { decrypt: () => JSON.stringify({ owner: '1', key: 'rotated-key', secret: 'rotated-secret' }) };
  const service = new OrdersService(db as never, crypto as never, {} as never, { get: () => undefined } as never);
  return { db, service, fetchAccount };
}

it.each([
  { priceVnd: 27_500n, infiniteContentEncrypted: null },
  { priceVnd: 0n }, { priceVnd: 29_000n },
])('rechecks category, price and goods under lock before issuing a Binance invoice', async invalid => {
  const { db, service } = checkout({}, invalid);
  await expect(service.createAndReserve(params)).rejects.toThrow(ConflictException);
  expect(db.product.findFirst).toHaveBeenCalledTimes(2);
  for (const [query] of db.product.findFirst.mock.calls) {
    expect(query.where.OR).toEqual([{ categoryId: null }, { category: { isActive: true } }]);
  }
  expect(db.order.create).not.toHaveBeenCalled();
});

it.each([
  { binanceCredentialsEncrypted: 'rotated' }, { usdtRateVnd: 24_900 }, { binanceEnabled: false },
  { binanceRoutes: [{ method: 'UID', destination: '9876', enabled: true }] },
])('rejects a changed Binance configuration after checking the destination and before reserving stock: %j', async changes => {
  const { db, service, fetchAccount } = checkout(changes);
  await expect(service.createAndReserve(params)).rejects.toThrow('Cấu hình Binance vừa thay đổi');
  expect(fetchAccount).toHaveBeenCalledTimes(1);
  expect(fetchAccount.mock.invocationCallOrder[0]).toBeLessThan(db.$transaction.mock.invocationCallOrder[0]);
  expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  expect(db.order.create).not.toHaveBeenCalled();
});

it('does not start a transaction when the UID belongs to a different account', async () => {
  const { db, service } = checkout({}, {}, 9876);
  await expect(service.createAndReserve(params)).rejects.toThrow('nơi nhận');
  expect(db.$transaction).not.toHaveBeenCalled();
  expect(db.order.create).not.toHaveBeenCalled();
});
