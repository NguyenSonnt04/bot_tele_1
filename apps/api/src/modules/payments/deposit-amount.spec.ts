import { expect, it } from 'vitest';
import { formatUsdBalance, formatUsdtAmount, parseDepositAmount, parseUsdDepositVnd, vietQrPaymentDetails } from './payment-settings';

it('quotes USD inputs as the same number of USDT cents, crediting only whole VND', () => {
  for (const input of ['7.50', ' $7.5 ', '7.50 USD', '7.5 usdt']) {
    expect(parseUsdDepositVnd(input, 25_000)).toBe(187_500);
  }
  expect(parseUsdDepositVnd('0.04', 25_000)).toBe(1_000);
  expect(parseUsdDepositVnd('1.01', 25_123)).toBe(25_374);
  for (const rate of [23_999, 25_123, 26_000, 1_000_000_000]) {
    for (const input of ['0.05', '1.01', '2.30', '7.50', '99.99']) {
      expect(formatUsdtAmount(BigInt(parseUsdDepositVnd(input, rate)!), rate)).toBe(input);
    }
  }
  expect(formatUsdBalance(4_801_000n, 25_000)).toBe('$192.04');
  expect(formatUsdBalance(25_001n, 25_000)).toBe('$1.00');
});

it('rejects ambiguous amounts, invalid rates, out-of-range credits and changes to the requested cents', () => {
  for (const text of ['', '0', '-1', '.50', '0.03', '1.005', '1,000', '1e2', '5 VND', '400000000', '9'.repeat(500)]) {
    expect(parseUsdDepositVnd(text, 25_000)).toBeUndefined();
  }
  for (const rate of [0, -1, 1.5, NaN, Infinity]) expect(parseUsdDepositVnd('10', rate)).toBeUndefined();
  expect(parseUsdDepositVnd('1000.01', 1)).toBeUndefined();
});

it('keeps a legacy wallet memo out of an order QR without changing its code or balance', () => {
  const render = (transferNote: string) => vietQrPaymentDetails({
    orderCode: 'NT123456', status: 'PENDING_PAYMENT', reservedUntil: new Date(Date.now() + 60_000),
    totalVnd: 15000n, allocations: [{ allocatedVnd: 5000n }], productSnapshotJson: { checkout: { transferNote } },
  });
  expect(render('ghi chu Nap 124567')).toMatchObject({ transferContent: 'NT123456', dueVnd: 10000n });
  expect(render('NAPAS SHOP')).toMatchObject({ transferContent: 'NT123456 NAPAS SHOP', dueVnd: 10000n });
});

it('accepts whole VND amounts with or without consistent thousands separators', () => {
  for (const text of ['1234567', ' 1.234.567 ', '1,234,567', '1 234 567']) {
    expect(parseDepositAmount(text)).toBe(1234567);
  }
  expect(parseDepositAmount('82751')).toBe(82751);
});

it('rejects invalid input without rounding, truncating or stripping arbitrary characters', () => {
  for (const text of ['', '0', '999', '-500', '1e4', '50k', '1.01', '1,000.000', '1 23', '10000000000000']) {
    expect(parseDepositAmount(text)).toBeUndefined();
  }
  expect(parseDepositAmount('9999999999999')).toBe(9999999999999);
});
