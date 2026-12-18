import { createHmac } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { binanceReference, matchBinanceEntry, verifyBinanceReference } from './binance-history';
import { BinanceMethod, validateRoutes } from './binance-routes';
import { isBinanceReady, paymentSettings } from './payment-settings';

const address = '0x' + 'a'.repeat(40);
const hash = 'b'.repeat(64);
const now = Date.now();
function order(method: BinanceMethod) {
  return {
    botId: 42n, createdAt: new Date(now - 5000), reservedUntil: new Date(now + 60000),
    productSnapshotJson: { checkout: { binance: { method, usdtAmount: '1.10', payId: '12345678', walletAddress: address } } },
  };
}
const deposit = {
  amount: '1.10000000', address, coin: 'USDT', network: 'BSC', txId: '0x' + hash,
  status: 1, travelRuleStatus: 0, insertTime: now, id: '998877665544332211',
};
const pay = {
  amount: '1.10', transactionTime: now, transactionId: 'M_P_1234', currency: 'USDT',
  receiverInfo: { binanceId: '12345678' }, orderType: 'C2C',
};

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('does not publish legacy Pay IDs and keeps the old wallet inactive until reviewed', () => {
  const settings = paymentSettings({
    binanceEnabled: true, binancePayId: '12345678', binanceWalletAddress: address,
    binanceNetwork: 'ERC20', usdtRateVnd: 25000,
  }, 10);
  expect(isBinanceReady(settings)).toBe(false);
  expect(settings.binanceRoutes.map(r => r.destination)).toEqual(['', '', '', address]);
});

it('rejects bad network, invalid checksum, duplicate methods, zero addresses and string booleans', () => {
  const uid = { method: 'UID', destination: '12345678', enabled: true };
  for (const invalid of [
    { method: 'other' }, { destination: '0' }, { method: 'TRX', destination: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSF' },
    { method: 'ETH', destination: '0x' + '0'.repeat(40) }, { enabled: 'false' },
  ]) expect(() => validateRoutes([{ ...uid, ...invalid }])).toThrow();
  expect(() => validateRoutes([uid, uid])).toThrow();
  expect(validateRoutes([{ ...uid, secret: 'omit' }])).toEqual([uid]);
});

it('normalizes hash prefixes and matches only exact settled deposits in the right network and time window', () => {
  expect(binanceReference('ETH', '0x' + hash.toUpperCase())).toBe(hash);
  expect(matchBinanceEntry(order('BSC'), hash, [deposit])?.depositId).toBe(deposit.id);
  expect(matchBinanceEntry(order('BSC'), hash, [deposit, deposit])).toBeUndefined();
  for (const bad of [
    { status: 0 }, { status: 6 }, { travelRuleStatus: 1 }, { txId: 'different' }, { coin: 'USDC' },
    { amount: '1.10000001' }, { amount: '-1.10' }, { network: 'ETH' }, { address: 'other' },
    { addressTag: 'EXTRA' }, { insertTime: now - 6000 },
  ]) expect(matchBinanceEntry(order('BSC'), hash, [{ ...deposit, ...bad }])).toBeUndefined();
});

it('rejects outgoing, refunded and unrelated transfers to a different UID', () => {
  expect(matchBinanceEntry(order('UID'), pay.transactionId, [pay])?.occurredAt.getTime()).toBe(now);
  for (const bad of [{ amount: '-1.10' }, { orderType: 'PAY_REFUND' }, { receiverInfo: { binanceId: '999' } }]) {
    expect(matchBinanceEntry(order('UID'), pay.transactionId, [{ ...pay, ...bad }])).toBeUndefined();
  }
});

it.each(['UID', 'BSC'] as const)('signs the correct read-only endpoint for %s and fails closed', async method => {
  vi.stubEnv('BINANCE_API_KEY_42', 'read-only-key');
  vi.stubEnv('BINANCE_API_SECRET_42', 'test-secret');
  vi.stubEnv('BINANCE_API_KEY_43', '');
  const mock = vi.fn(async (url: string, init: RequestInit) => {
    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://api.binance.com');
    expect(parsed.pathname).toBe(method === 'UID' ? '/sapi/v1/pay/transactions' : '/sapi/v1/capital/deposit/hisrec');
    expect(init.headers).toEqual({ 'X-MBX-APIKEY': 'read-only-key' });
    const [payload, signature] = parsed.search.slice(1).split('&signature=');
    expect(createHmac('sha256', 'test-secret').update(payload).digest('hex')).toBe(signature);
    return Response.json(method === 'UID' ? { code: '000000', data: [pay] } : [deposit]);
  });
  vi.stubGlobal('fetch', mock);
  const reference = method === 'UID' ? pay.transactionId : hash;
  await expect(verifyBinanceReference(order(method), reference)).resolves.toMatchObject({ occurredAt: new Date(now) });
  mock.mockResolvedValueOnce(new Response('secret', { status: 403 }));
  await expect(verifyBinanceReference(order(method), reference)).rejects.toThrow('Không thể xác thực');
  await expect(verifyBinanceReference({ ...order(method), botId: 43n }, reference)).rejects.toThrow('Thiếu khóa');
  expect(mock).toHaveBeenCalledTimes(2);
});
