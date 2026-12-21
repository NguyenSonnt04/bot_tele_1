import { describe, expect, it, vi } from 'vitest';
import { RoboticVn } from './roboticvn';

const variant = {
  id: 'var_1', title: 'Single', manual_upgrade: false, prices: { vnd: 1000 }, in_stock: true, available_quantity: 8,
};
const quote = {
  product_id: 'prod_1', variant_id: 'var_1', currency_code: 'vnd', quantity: 2,
  available_quantity: 8, unit_price: 1000, total: 2000, can_purchase: true, realtime: true,
};

describe('RoboticVN v2', () => {
  it('does not spend USD or accept a malformed VND balance', async () => {
    const request = vi.fn().mockResolvedValueOnce({ data: { usd: 100 } }).mockResolvedValueOnce({ data: { vnd: -1 } });
    const api = new RoboticVn(request);
    expect(await api.wallet()).toEqual({ id: 'roboticvn', balanceVnd: 0n });
    await expect(api.wallet()).rejects.toThrow();
  });

  it('paginates summaries and only loads the selected product’s VND variants', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ data: [{ id: 'prod_1', title: 'A' }], meta: { count: 2, limit: 100, offset: 0 } })
      .mockResolvedValueOnce({ data: [{ id: 'prod_2', title: 'B' }], meta: { count: 2, limit: 100, offset: 1 } })
      .mockResolvedValueOnce({ data: { id: 'prod_1', variants: [variant, { ...variant, id: 'usd', prices: { usd: 1 } }] } });
    const api = new RoboticVn(request);
    expect(await api.products()).toEqual([{ id: 'prod_1', name: 'A' }, { id: 'prod_2', name: 'B' }]);
    expect(await api.variants('prod_1')).toEqual([{ sku: 'prod_1:var_1', name: 'Single', stock: 8, priceVnd: 1000n }]);
    await expect(api.variants('../wallet')).rejects.toThrow();
    expect(request.mock.calls.map(([path]) => path)).toEqual(['/products?limit=100&offset=0', '/products?limit=100&offset=1', '/products/prod_1']);
  });

  it('requires a matching real-time VND quote within the cost limit', async () => {
    for (const patch of [{ product_id: 'other' }, { variant_id: 'other' }, { currency_code: 'usd' }, { quantity: 1 }, { realtime: false }]) {
      const api = new RoboticVn(vi.fn().mockResolvedValueOnce({ data: { id: 'prod_1', variants: [variant] } })
        .mockResolvedValueOnce({ data: { ...quote, ...patch } }));
      await expect(api.availability('prod_1:var_1', 1000n, 2, async () => 5000n)).rejects.toThrow('Báo giá');
    }
    for (const patch of [{ total: 2100 }, { unit_price: 1100 }, { can_purchase: false }]) {
      const api = new RoboticVn(vi.fn().mockResolvedValueOnce({ data: { id: 'prod_1', variants: [variant] } })
        .mockResolvedValueOnce({ data: { ...quote, ...patch } }));
      expect(await api.availability('prod_1:var_1', 1000n, 2, async () => 5000n)).toBe(0);
    }
  });

  it('withholds unpaid orders and delivery rows from a different item', async () => {
    const order = { id: 'o', payment_status: 'paid', currency_code: 'vnd', total: 1000,
      items: [{ id: 'i', variant_id: 'var_1', quantity: 1 }] };
    const request = vi.fn().mockResolvedValueOnce({ data: { ...order, payment_status: 'pending' } })
      .mockResolvedValueOnce({ data: order }).mockResolvedValueOnce({ delivered_accounts: [{ item_id: 'wrong', account: 'fixture' }] });
    const api = new RoboticVn(request);
    await expect(api.delivery('o', 'prod_1:var_1', 1)).rejects.toThrow('thanh toán');
    expect(request).toHaveBeenCalledTimes(1);
    await expect(api.delivery('o', 'prod_1:var_1', 1)).rejects.toThrow('không khớp');
  });
});
