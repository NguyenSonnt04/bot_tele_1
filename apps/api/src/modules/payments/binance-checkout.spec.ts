import { ConflictException } from '@nestjs/common';
import { afterEach, expect, it, vi } from 'vitest';
import { OrdersService } from '../orders/orders.service';
import { formatUsdtAmount, isBinanceReady, paymentSettings } from './payment-settings';

const settings = { binanceEnabled: true, binanceRoutes: [{ method: 'UID', destination: '1234', enabled: true }], usdtRateVnd: 25_000 };
afterEach(() => vi.unstubAllEnvs());

it('rounds up only fractional USDT cents, even beyond safe JS integers', () => {
  expect(formatUsdtAmount(27_500n, 25_000)).toBe('1.10');
  expect(formatUsdtAmount(27_501n, 25_000)).toBe('1.11');
  expect(formatUsdtAmount(1n, 25_000)).toBe('0.01');
  expect(formatUsdtAmount(10_000_000_000_000_001n, 25_000)).toBe('400000000000.01');
  expect(isBinanceReady(paymentSettings({ ...settings, usdtRateVnd: 1.5 }, 10))).toBe(false);
});

it.each([
  { priceVnd: 27_500n, infiniteContentEncrypted: null },
  { priceVnd: 0n, infiniteContentEncrypted: 'content' },
])('rechecks category, price and goods under lock before issuing a Binance invoice', async invalid => {
  vi.stubEnv('BINANCE_API_KEY_1', 'test-key');
  vi.stubEnv('BINANCE_API_SECRET_1', 'test-secret');
  const valid = { id: 3n, stockMode: 'INFINITE', priceVnd: 27_500n, infiniteContentEncrypted: 'content', maxQuantityPerOrder: 1 };
  const db = {
    $transaction: (run: (tx: unknown) => unknown) => run(db),
    $queryRaw: vi.fn().mockResolvedValueOnce([{ settings }]).mockResolvedValue([{ id: 2n }]),
    botUser: { findUnique: vi.fn().mockResolvedValue({ id: 2n }) },
    product: { findFirst: vi.fn().mockResolvedValueOnce(valid).mockResolvedValueOnce({ ...valid, ...invalid }) },
    order: { create: vi.fn() },
  };
  const service = new OrdersService(db as never, {} as never, {} as never, { get: () => undefined } as never);
  await expect(service.createAndReserve({
    botId: 1n, botUserId: 2n, productId: 3n, quantity: 1, binance: 'UID',
  })).rejects.toThrow(ConflictException);
  expect(db.product.findFirst).toHaveBeenCalledTimes(2);
  for (const [query] of db.product.findFirst.mock.calls) {
    expect(query.where.OR).toEqual([{ categoryId: null }, { category: { isActive: true } }]);
  }
  expect(db.order.create).not.toHaveBeenCalled();
});
