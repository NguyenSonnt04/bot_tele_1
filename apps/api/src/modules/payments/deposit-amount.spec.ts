import { expect, it } from 'vitest';
import { parseDepositAmount } from './payment-settings';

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
