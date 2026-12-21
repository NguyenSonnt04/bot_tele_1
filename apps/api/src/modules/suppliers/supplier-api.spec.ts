import { afterEach, describe, expect, it, vi } from 'vitest';
import { CryptoService } from '../../common/crypto/crypto.service';
import { CLONZEN_ENDPOINT, SupplierApi } from './supplier-api';
import * as http from './public-supplier-http';

const crypto = new CryptoService();
const api = new SupplierApi(crypto);
const connection = {
  endpoint: CLONZEN_ENDPOINT, apiKeyEncrypted: crypto.encrypt('fixture-key'), isActive: true, walletId: 'clonzen',
};
const input = { requestKey: 'req-1', sku: 'sp_a', quantity: 2, orderCode: 'local', minMinutes: 0, maxCostVnd: 2500n };
const completed = {
  request_id: 'req-1', product_id: 'sp_a', quantity: 2, order_id: '482913',
  status: 'COMPLETED', amount: 4800, items: ['test-1', 'test-2'],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Supplier API formats', () => {
  it('uses the selected API format while retaining DNS checks on custom shops', async () => {
    const request = vi.spyOn(http, 'requestPublicSupplier')
      .mockResolvedValueOnce({ success: true, data: { balance: '12000', currency: 'VND' } })
      .mockResolvedValueOnce({ success: true, data: [{ id: 'sp_a', name: 'A', price: 2400, stock: 5 }] })
      .mockResolvedValueOnce({ success: true, data: [{ id: 8, name: 'B', price: 5000, stock: 2 }] })
      .mockResolvedValueOnce({ walletId: 'wallet-id', balanceVnd: 12000 });
    const custom = { ...connection, endpoint: 'https://shop.example.com/api', apiFormat: 'CLONZEN' as const };
    expect(await api.balance(custom)).toBe(12000n);
    expect(await api.catalog(custom)).toEqual([{ sku: 'sp_a', name: 'A', priceVnd: 2400n, stock: 5 }]);
    expect(await api.catalog({ ...custom, apiFormat: 'NASTELE' })).toEqual([{ sku: '8', name: 'B', priceVnd: 5000n, stock: 2 }]);
    expect(await api.wallet({ ...custom, apiFormat: 'GENERIC' })).toEqual({ id: 'wallet-id', balanceVnd: 12000n });
    expect(request.mock.calls.map(([url, headers]) => [url.pathname, headers])).toEqual([
      ['/api/balance', { 'X-Api-Key': 'fixture-key' }], ['/api/products', { 'X-Api-Key': 'fixture-key' }],
      ['/api/products', { 'X-Api-Key': 'fixture-key' }], ['/api/balance', { Authorization: 'Bearer fixture-key' }],
    ]);
  });

  it('rejects wrong credentials without reflecting upstream error details', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: 'fixture-key' }, { status: 401 })));
    await expect(api.wallet(connection)).rejects.toThrow(/^Shop nguồn từ chối API key\. Kiểm tra lại shop và API key\.$/);
  });

  it('only resubmits after a missing order and reuses the same request_id', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ success: true, data: completed }));
    vi.stubGlobal('fetch', fetch);
    expect(await api.buy(connection, input, true)).toMatchObject({ costVnd: 4800n, issue: null });
    expect(fetch.mock.calls[0][0]).toBe(CLONZEN_ENDPOINT + '/orders/req-1');
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ product_id: 'sp_a', quantity: 2, request_id: 'req-1' });
  });

  it('does not post again on lookup failure', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetch);
    await expect(api.buy(connection, input, true)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].method).toBe('GET');
  });

  it('withholds mismatched, refunded, duplicate and overpriced orders', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const patch of [{ request_id: 'other' }, { quantity: 1 }, { product_id: 'other' }]) {
      fetch.mockResolvedValueOnce(Response.json({ success: true, data: { ...completed, ...patch } }));
      await expect(api.buy(connection, input)).rejects.toThrow('không khớp');
    }
    for (const patch of [{ status: 'FAILED' }, { items: ['same', 'same'] }]) {
      fetch.mockResolvedValueOnce(Response.json({ success: true, data: { ...completed, ...patch } }));
      expect(await api.buy(connection, input)).toMatchObject({ canSaveItems: false, issue: expect.any(String) });
    }
    fetch.mockResolvedValueOnce(Response.json({ success: true, data: { ...completed, amount: 5100 } }));
    expect(await api.buy(connection, input)).toMatchObject({ costVnd: 5100n, issue: expect.stringContaining('Giá vốn') });
  });
});
