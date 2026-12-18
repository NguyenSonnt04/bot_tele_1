import { describe, expect, it } from 'vitest';
import { salePrice, saleTerms } from '@bot/shared';

const start = '2026-12-01T00:00:00+07:00';
const end = '2026-12-02T00:00:00+07:00';
const product = { priceVnd: 100000n, settingsJson: {
  minQuantity: 3,
  flash: { start, end, price: { vnd: 80000 } },
  groupPrices: [{ groupId: 2, price: { vnd: 75000 } }, { groupId: 3, price: { vnd: 90000 } }],
  wholesale: [{ quantity: 10, price: { vnd: 85000 } }, { quantity: 5, price: { vnd: 70000 } }],
} };

describe('Sale quotes', () => {
  it('starts a sale at the opening instant and ends it at closing, in the configured time zone', () => {
    expect(salePrice(saleTerms(product, null, Date.parse(start) - 1))).toBe(100000n);
    expect(salePrice(saleTerms(product, null, Date.parse(start)))).toBe(80000n);
    expect(salePrice(saleTerms(product, null, Date.parse(end)))).toBe(100000n);
  });
  it('keeps the lowest eligible unit price without stacking or leaking other groups', () => {
    const terms = saleTerms(product, 2n, Date.parse(start));
    expect(terms.minQuantity).toBe(3);
    expect(salePrice(terms, 3)).toBe(75000n);
    expect(salePrice(terms, 5)).toBe(70000n);
    expect(salePrice(terms, 10)).toBe(70000n);
    expect(JSON.stringify(terms)).not.toContain('90000');
    expect(salePrice(saleTerms(product, 3n, Date.parse(start)))).toBe(80000n);
  });
  it('keeps legacy prices precise with no settings', () => {
    const terms = saleTerms({ priceVnd: 9007199254740993n, settingsJson: null });
    expect(terms.minQuantity).toBe(1);
    expect(salePrice(terms)).toBe(9007199254740993n);
  });
});
