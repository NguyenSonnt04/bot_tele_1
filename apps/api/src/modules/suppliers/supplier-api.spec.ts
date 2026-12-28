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
  it('holds a successful-looking generic receipt with contradictory order data', async () => {
    const request = vi.spyOn(http, 'requestPublicSupplier');
    const shop = { ...connection, endpoint: 'https://shop.example.com/api', apiFormat: 'GENERIC' as const };
    const receipt = { orderId: 'upstream-1', costVnd: 4800, items: completed.items.map(content => ({ content })) };
    for (const mismatch of [
      { success: false }, { status: 'FAILED' }, { currency: 'USD' }, { sku: 'wrong' }, { quantity: 1 }, { idempotencyKey: 'other' },
      { customerReference: 'other' }, { walletId: 'other' }, { items: receipt.items.map(item => ({ ...item, sku: 'other' })) },
    ]) {
      request.mockResolvedValueOnce({ ...receipt, ...mismatch });
      expect(await api.buy(shop, input)).toMatchObject({
        upstreamOrderId: 'upstream-1', costVnd: 4800n, canSaveItems: false, issue: expect.any(String),
      });
    }
    request.mockResolvedValueOnce(receipt);
    expect(await api.buy(shop, input)).toMatchObject({ canSaveItems: true, issue: null });
  });

  it('never releases a different Nastele product even when the number of accounts matches', async () => {
    const request = vi.spyOn(http, 'requestPublicSupplier');
    const shop = { ...connection, endpoint: 'https://shop.example.com/api', apiFormat: 'NASTELE' as const };
    for (const row of [{ productId: 43, quantity: 2 }, { productId: 42, quantity: 3 }, { qty: 3 }, { status: 'CANCELLED' }]) {
      request.mockResolvedValueOnce({ success: true, data: {
        orderId: 123, totalAmount: 4800, items: [{ ...row, accounts: completed.items }],
      } });
      expect(await api.buy(shop, { ...input, sku: '42' })).toMatchObject({
        upstreamOrderId: '123', costVnd: 4800n, canSaveItems: false, issue: expect.any(String),
      });
    }
  });

  it('holds explicit Nastele failures inside a successful envelope and preserves optional metadata', async () => {
    const request = vi.spyOn(http, 'requestPublicSupplier');
    const shop = { ...connection, endpoint: 'https://shop.example.com/api', apiFormat: 'NASTELE' as const };
    const data = { orderId: 123, totalAmount: 4800, items: [{ productId: 42, qty: 2, accounts: completed.items }] };
    for (const patch of [{ status: 'FAILED' }, { status: 'cancelled' }, { status: 'pending' }, { currency: 'USD' },
      { qty: 1 }, { quantity: 1 }, { productId: 43 }, { success: false }]) {
      request.mockResolvedValueOnce({ success: true, data: { ...data, ...patch } });
      expect(await api.buy(shop, { ...input, sku: '42' })).toMatchObject({
        upstreamOrderId: '123', costVnd: 4800n, items: [], canSaveItems: false, issue: expect.any(String),
      });
    }
    for (const patch of [{}, { qty: 2, currency: 'VND', status: 'completed' }, { status: 'delivered' }]) {
      request.mockResolvedValueOnce({ success: true, data: { ...data, ...patch } });
      expect(await api.buy(shop, { ...input, sku: '42' })).toMatchObject({ issue: null, canSaveItems: true });
    }
  });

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

  it('does not treat a missing Clonzen order as permission to buy again', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ success: true, data: completed }));
    vi.stubGlobal('fetch', fetch);
    await expect(api.buy(connection, input, true)).rejects.toThrow('đối soát');
    expect(fetch.mock.calls[0][0]).toBe(CLONZEN_ENDPOINT + '/orders/req-1');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].method).toBe('GET');
  });

  it.each(['GENERIC', 'PARTNER'] as const)('recovers %s only via a matching, read-only lookup', async apiFormat => {
    const request = vi.spyOn(http, 'requestPublicSupplier');
    const shop = { ...connection, endpoint: 'https://shop.example.com/api', apiFormat };
    const receipt = {
      orderId: 'original', status: 'COMPLETED', costVnd: 4800, sku: input.sku, quantity: 2,
      idempotencyKey: input.requestKey, items: completed.items.map(content => ({ content })),
    };
    request.mockResolvedValueOnce(receipt);
    expect(await api.buy(shop, input, true)).toMatchObject({ upstreamOrderId: 'original', issue: null, canSaveItems: true });
    for (const patch of [{ idempotencyKey: 'other' }, { sku: 'other' }, { quantity: 1 },
      { idempotencyKey: undefined }, { sku: undefined }, { quantity: undefined }, { status: undefined }]) {
      request.mockResolvedValueOnce({ ...receipt, ...patch });
      await expect(api.buy(shop, input, true)).rejects.toThrow('đối soát');
    }
    for (const status of [404, 405, 501]) {
      request.mockRejectedValueOnce(new http.SupplierHttpError(status));
      await expect(api.buy(shop, input, true)).rejects.toThrow('đối soát');
    }
    expect(request).toHaveBeenCalledTimes(11);
    for (const [url, , body] of request.mock.calls) {
      expect(url.pathname).toBe('/api/orders/by-key/req-1');
      expect(body).toBeUndefined();
    }
  });

  it('refuses a direct Nastele retry without dispatching a request', async () => {
    const request = vi.spyOn(http, 'requestPublicSupplier');
    const shop = { ...connection, endpoint: 'https://shop.example.com/api', apiFormat: 'NASTELE' as const };
    await expect(api.buy(shop, { ...input, sku: '42' }, true)).rejects.toThrow('đối soát');
    expect(request).not.toHaveBeenCalled();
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
