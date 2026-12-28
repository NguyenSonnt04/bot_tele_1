import { createHmac } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { binanceReference, checkBinancePermissions, matchBinanceEntry, verifyBinanceDestination, verifyBinanceReference } from './binance-history';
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

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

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

const keys = { key: 'read-only-key', secret: 'test-secret' };
const saturated = Array.from({ length: 100 }, (_, i) => ({ ...pay, transactionId: 'OTHER_' + i }));

it('searches both halves of a full Pay page without crossing the original invoice deadline', async () => {
  const old = { ...order('UID'), reservedUntil: new Date(now - 2) };
  const from = old.createdAt.getTime();
  const to = old.reservedUntil.getTime();
  const mid = from + Math.floor((to - from) / 2);
  const seen: number[][] = [];
  const history = [...saturated.map((item, i) => ({ ...item, transactionTime: from + i * 34 })),
    { ...pay, transactionTime: mid + 1 }];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const query = new URL(url).searchParams;
    const start = Number(query.get('startTime'));
    const end = Number(query.get('endTime'));
    seen.push([start, end]);
    const data = history.filter(r => r.transactionTime >= start && r.transactionTime <= end).slice(0, 100);
    return Response.json({ code: '000000', data });
  }));
  await expect(verifyBinanceReference(old, pay.transactionId, keys)).resolves.toEqual({
    occurredAt: new Date(mid + 1), depositId: null,
  });
  expect(seen).toEqual([[from, to], [from, mid], [mid + 1, to]]);
});

it('does not assume uniqueness from an incomplete, ambiguous or saturated Pay response', async () => {
  const mock = vi.fn(async () => Response.json({ code: '000000', data: [pay, ...saturated.slice(1)] }));
  vi.stubGlobal('fetch', mock);
  await expect(verifyBinanceReference(order('UID'), pay.transactionId, keys)).rejects.toThrow('chưa đầy đủ');
  expect(mock.mock.calls.length).toBeLessThanOrEqual(7);
  mock.mockClear();
  const instant = { ...order('UID'), createdAt: new Date(now), reservedUntil: new Date(now) };
  await expect(verifyBinanceReference(instant, pay.transactionId, keys)).rejects.toThrow('chưa đầy đủ');
  expect(mock).toHaveBeenCalledTimes(1);
  mock.mockResolvedValueOnce(Response.json({ code: '000000', data: saturated }))
    .mockResolvedValueOnce(Response.json({ code: '000000', data: [{ ...pay, transactionTime: now - 4000 }] }))
    .mockResolvedValueOnce(Response.json({ code: '000000', data: [pay] }));
  await expect(verifyBinanceReference({ ...order('UID'), reservedUntil: new Date(now) }, pay.transactionId, keys))
    .rejects.toThrow('đúng một khoản');
});

it('stops when the total history budget expires even if a slow request returns data', async () => {
  let elapsed = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
  const mock = vi.fn(async () => {
    elapsed += 6500;
    return Response.json({ code: '000000', data: elapsed === 6500 ? saturated : [pay] });
  });
  vi.stubGlobal('fetch', mock);
  await expect(verifyBinanceReference(order('UID'), pay.transactionId, keys)).rejects.toThrow('chưa đầy đủ');
  expect(mock).toHaveBeenCalledTimes(2);
});

it.each(['ETH', 'TRX'] as const)('looks up the exact %s deposit with its original time range and network-specific hash', async method => {
  const old = { ...order(method), reservedUntil: new Date(now - 10) };
  const wallet = method === 'TRX' ? 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' : address;
  old.productSnapshotJson.checkout.binance.walletAddress = wallet;
  const txId = (method === 'TRX' ? '' : '0x') + hash;
  const row = { ...deposit, network: method, address: wallet, insertTime: now - 10, txId };
  const mock = vi.fn(async (_url: string) => Response.json([row]));
  vi.stubGlobal('fetch', mock);
  await expect(verifyBinanceReference(old, hash, keys)).resolves.toEqual({ occurredAt: old.reservedUntil, depositId: deposit.id });
  const params = new URL(mock.mock.calls[0][0]).searchParams;
  expect(params.get('txId')).toBe(txId);
  expect(params.get('endTime')).toBe(String(old.reservedUntil.getTime()));
  expect(matchBinanceEntry(old, hash, [{ ...row, insertTime: now - 9 }])).toBeUndefined();
  expect(matchBinanceEntry(old, hash, [{ ...row, address: wallet.toUpperCase() }])?.depositId)
    .toBe(method === 'ETH' ? deposit.id : undefined);
});

it('fails closed on malformed response types, zero invoices and invalid windows', async () => {
  for (const bad of [{ id: 123 }, { id: '   ' }, { address: 43 }, { addressTag: false }, { amount: 1.1 }]) {
    expect(matchBinanceEntry(order('BSC'), hash, [{ ...deposit, ...bad } as typeof deposit])).toBeUndefined();
  }
  for (const binanceId of [['12345678'], 9007199254740992, null]) {
    const row = { ...pay, receiverInfo: { binanceId } } as unknown as typeof pay;
    expect(matchBinanceEntry(order('UID'), pay.transactionId, [row])).toBeUndefined();
  }
  const invalid = order('UID');
  invalid.productSnapshotJson.checkout.binance.usdtAmount = '0.00';
  expect(matchBinanceEntry(invalid, pay.transactionId, [{ ...pay, amount: '0' }])).toBeUndefined();
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  await expect(verifyBinanceReference({ ...invalid, reservedUntil: new Date(0) }, pay.transactionId, keys))
    .rejects.toThrow('thời hạn');
  expect(mock).not.toHaveBeenCalled();
});

it('rejects malformed privilege flags instead of assuming read-only access', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ enableReading: true, enableWithdrawals: 'true' })));
  await expect(checkBinancePermissions(keys)).rejects.toThrow('quyền đọc');
});

it.each([-1022, -2014, -2015])('reports Binance code %i without leaking upstream details or retrying', async code => {
  const mock = vi.fn(async () => Response.json({ code, msg: keys.secret }, { status: 401 }));
  vi.stubGlobal('fetch', mock);
  const error = await checkBinancePermissions(keys).catch(e => e);
  expect(error.message).toContain(String(code));
  expect(error.message).not.toContain(keys.secret);
  expect(mock).toHaveBeenCalledTimes(1);
});

it('re-signs once using public Binance time within the same timeout and reuses the clock', async () => {
  const serverTime = Date.now() + 13_800;
  const mock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ enableReading: true }))
    .mockResolvedValueOnce(Response.json({ code: -1021 }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ serverTime }));
  vi.stubGlobal('fetch', mock);
  await checkBinancePermissions(keys);
  await checkBinancePermissions(keys);
  expect(mock).toHaveBeenCalledTimes(4);
  const [first, sync, retry, next] = mock.mock.calls;
  expect(sync[0]).toBe('https://api.binance.com/api/v3/time');
  expect(sync[1].headers).toBeUndefined();
  expect(sync[1].signal).toBe(first[1].signal);
  expect(retry[1].signal).toBe(first[1].signal);
  expect(retry[0]).not.toBe(first[0]);
  for (const [url] of [retry, next]) {
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/sapi/v1/account/apiRestrictions');
    expect(Number(parsed.searchParams.get('timestamp'))).toBeGreaterThanOrEqual(serverTime);
    expect(parsed.searchParams.get('recvWindow')).toBe('5000');
    const [payload, signature] = parsed.search.slice(1).split('&signature=');
    expect(signature).toBe(createHmac('sha256', keys.secret).update(payload).digest('hex'));
  }
});

it('stops after a second timestamp rejection and rejects invalid clock samples', async () => {
  const rejected = () => Response.json({ code: -1021 }, { status: 400 });
  const mock = vi.fn(async () => rejected())
    .mockResolvedValueOnce(rejected()).mockResolvedValueOnce(Response.json({ serverTime: Date.now() }))
    .mockResolvedValueOnce(rejected()).mockResolvedValueOnce(rejected())
    .mockResolvedValueOnce(Response.json({ serverTime: 'invalid' }));
  vi.stubGlobal('fetch', mock);
  await expect(checkBinancePermissions(keys)).rejects.toThrow('-1021');
  expect(mock).toHaveBeenCalledTimes(3);
  await expect(checkBinancePermissions(keys)).rejects.toThrow('-1021');
  expect(mock).toHaveBeenCalledTimes(5);
});

it('verifies the configured UID against the receiving account and ignores trading flags for the account itself', async () => {
  const route = { method: 'UID' as const, enabled: true, destination: '12345678' };
  const mock = vi.fn(async (_url: string) => Response.json({ uid: 12345678, canDeposit: true, canTrade: true }));
  vi.stubGlobal('fetch', mock);
  await expect(verifyBinanceDestination(keys, route, '1.00')).resolves.toBeUndefined();
  const url = new URL(mock.mock.calls[0][0]);
  expect(url.pathname).toBe('/api/v3/account');
  expect(url.searchParams.get('omitZeroBalances')).toBe('true');
  for (const bad of [{ uid: 12345679 }, { uid: [12345678] }, { canDeposit: false }, { canDeposit: 'true' }]) {
    mock.mockResolvedValueOnce(Response.json({ uid: 12345678, canDeposit: true, ...bad }));
    await expect(verifyBinanceDestination(keys, route, '1.00')).rejects.toThrow('nơi nhận');
  }
  mock.mockResolvedValueOnce(Response.json({ uid: 9007199254740992, canDeposit: true }));
  await expect(verifyBinanceDestination(keys, { ...route, destination: '9007199254740992' }, '1.00')).rejects.toThrow('nơi nhận');
});

it.each(['BSC', 'ETH', 'TRX'] as const)('requires a live, untagged deposit address on %s and enforces the exact deposit floor', async method => {
  const destination = method === 'TRX' ? 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' : address;
  const route = { method, destination, enabled: true };
  const network = { network: method, coin: 'USDT', depositEnable: true, depositDust: '1.01000000', withdrawMin: '12' };
  const usdt = { coin: 'USDT', depositAllEnable: true, networkList: [network] };
  const wallet = { coin: method === 'TRX' ? 'TRX' : 'ETH', address: method === 'TRX' ? destination : destination.toUpperCase(), tag: '', isDefault: 0 };
  const mock = vi.fn(async (url: string) => Response.json(new URL(url).pathname.endsWith('/getall') ? [usdt] : [wallet]));
  vi.stubGlobal('fetch', mock);
  await expect(verifyBinanceDestination(keys, route, '1.01')).resolves.toBeUndefined();
  const [config, list] = mock.mock.calls.map(([url]) => new URL(url));
  expect(config.pathname).toBe('/sapi/v1/capital/config/getall');
  expect(list.pathname).toBe('/sapi/v1/capital/deposit/address/list');
  expect(list.searchParams.get('coin')).toBe('USDT');
  expect(list.searchParams.get('network')).toBe(method);
  await expect(verifyBinanceDestination(keys, route, '1.00')).rejects.toThrow('tối thiểu');
  for (const bad of [
    { coin: 'USDC' }, { depositAllEnable: false }, { networkList: [] },
    { networkList: [{ ...network, depositEnable: false }] }, { networkList: [{ ...network, network: 'OTHER' }] },
    { networkList: [{ ...network, depositDust: 'invalid' }] }, { networkList: [network, network] },
  ]) {
    mock.mockResolvedValueOnce(Response.json([{ ...usdt, ...bad }]));
    await expect(verifyBinanceDestination(keys, route, '1.01')).rejects.toThrow('nơi nhận');
  }
  for (const bad of [{ coin: 'OTHER' }, { tag: 'memo' }, { address: 'another-wallet' }]) {
    mock.mockResolvedValueOnce(Response.json([usdt])).mockResolvedValueOnce(Response.json([{ ...wallet, ...bad }]));
    await expect(verifyBinanceDestination(keys, route, '1.01')).rejects.toThrow('nơi nhận');
  }
  mock.mockResolvedValueOnce(new Response('upstream error', { status: 503 }));
  await expect(verifyBinanceDestination(keys, route, '1.01')).rejects.toThrow('Không thể xác thực');
});
