import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { afterEach, expect, it, vi } from 'vitest';
import { PaymentsService } from './payments.service';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function setup(provider = 'THUEAPIBANK') {
  vi.stubEnv('THUEAPIBANK_CHANNEL_ID', '41');
  vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'mock-acb-history-token');
  vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', '');
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const db = {
    adminUser: { findFirst: vi.fn().mockResolvedValue({ id: 1n }) },
    paymentChannel: {
      findFirst: vi.fn().mockResolvedValue({ provider, bankBin: '970416', webhookSecretEncrypted: 'encrypted' }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    paymentTransaction: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn(), count: vi.fn() },
    $transaction: vi.fn(),
  };
  const decrypt = vi.fn().mockReturnValue('test-webhook-secret');
  const service = new PaymentsService(db as never, { decrypt } as never, {} as never, {} as never);
  return { service, db, request, decrypt, check: () => service.checkConnection(7n, 41n, 1n) };
}

it('checks bot access and channel ownership before contacting ThueApiBank', async () => {
  const { db, request, check } = setup();
  db.adminUser.findFirst.mockResolvedValueOnce(null);
  await expect(check()).rejects.toBeInstanceOf(ForbiddenException);
  expect(db.paymentChannel.findFirst).not.toHaveBeenCalled();
  db.paymentChannel.findFirst.mockResolvedValueOnce(null);
  await expect(check()).rejects.toBeInstanceOf(NotFoundException);
  expect(db.paymentChannel.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: 41n, botId: 7n }),
  }));
  expect(request).not.toHaveBeenCalled();
});

it('probes ACB without importing transactions, exposing the token or returning provider data', async () => {
  const { db, request, check } = setup();
  request.mockResolvedValueOnce(Response.json({ status: 'success', transactions: [{ description: 'private' }] }));
  const result = await check();
  expect(result.status).toBe('connected');
  expect(JSON.stringify(result)).not.toMatch(/mock-acb-history-token|private/);
  expect(db.$transaction).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ status: 'error', transactions: [] }));
  expect((await check()).status).toBe('error');
  request.mockRejectedValueOnce(new Error('mock-acb-history-token'));
  expect(JSON.stringify(await check())).not.toContain('mock-acb-history-token');
});

it('honors the ACB rate limit for repeated checks', async () => {
  const { request, check } = setup();
  request.mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect((await check()).status).toBe('error');
  expect((await check()).status).toBe('error');
  expect(request).toHaveBeenCalledTimes(1);
});

it.each(['SEPAY', 'PAY2S', 'THUEAPIBANK'])('distinguishes %s webhook configuration from live connectivity', async provider => {
  const { db, request, decrypt, check } = setup(provider);
  vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', '');
  const createdAt = new Date();
  db.paymentTransaction.findFirst.mockResolvedValueOnce({ createdAt });
  expect(await check()).toMatchObject({ status: 'webhook', lastReceivedAt: createdAt });
  expect(db.paymentTransaction.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { botId: 7n, channelId: 41n, provider },
  }));
  decrypt.mockImplementationOnce(() => { throw new Error('key unavailable'); });
  expect((await check()).status).toBe('error');
  expect(request).not.toHaveBeenCalled();
});

it('skips transaction history when listing accounts alone', async () => {
  const { db, service } = setup();
  await service.list(7n, 1n, undefined, 'THUEAPIBANK', true);
  expect(db.paymentTransaction.findMany).not.toHaveBeenCalled();
});

it('scopes both pages of history to one channel, bot and provider before applying the limit', async () => {
  const { db, service } = setup();
  vi.useFakeTimers().setSystemTime(new Date('2026-12-20T17:00:00Z'));
  db.paymentChannel.findMany.mockResolvedValue([{ id: 41n }]);
  db.paymentTransaction.findMany
    .mockResolvedValueOnce(Array.from({ length: 11 }, (_, i) => ({ id: BigInt(100 - i), refunds: [] })))
    .mockResolvedValueOnce([{ id: 90n, refunds: [{ id: 2n }] }]);
  const first = await service.list(7n, 1n, undefined, 'THUEAPIBANK', false, 41n);
  expect(first.transactions).toHaveLength(10);
  expect(first.next).toBe(91n);
  const second = await service.list(7n, 1n, first.next!, 'THUEAPIBANK', false, 41n, { limit: 50 });
  expect(second.next).toBeNull();
  expect(first.transactions[0]).toMatchObject({ refundBlocked: false });
  expect(second.transactions[0]).toMatchObject({ refundBlocked: true });
  expect(second.transactions[0]).not.toHaveProperty('refunds');
  const where = { botId: 7n, provider: 'THUEAPIBANK', channelId: 41n, AND: [{ OR: [
      { occurredAt: { gte: new Date('2026-12-06T17:00:00Z') } },
      { direction: 'IN', matchStatus: { in: ['UNMATCHED', 'LATE_EXPIRED', 'OVERPAID', 'DUPLICATE'] } },
    ] }] };
  expect(db.paymentTransaction.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where, take: 11 }));
  expect(db.paymentTransaction.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
    where: { ...where, id: { lt: 91n } }, take: 11,
  }));
});

it('rejects a channel outside the selected bot or provider instead of falling back to shared history', async () => {
  const { db, service } = setup();
  db.paymentTransaction.findMany.mockResolvedValue([]);
  await expect(service.list(7n, 1n, undefined, 'SEPAY', false, 42n)).rejects.toBeInstanceOf(NotFoundException);
  expect(db.paymentChannel.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { botId: 7n, provider: 'SEPAY', id: 42n },
  }));
});

it('applies account, direction and search to both the page and its total, with the cursor only on the page', async () => {
  const { db, service } = setup();
  vi.useFakeTimers().setSystemTime(new Date('2026-12-20T17:00:00Z'));
  db.paymentChannel.findMany.mockResolvedValue([{ id: 41n }]);
  db.paymentTransaction.findMany.mockResolvedValue([9n, 8n, 7n].map(id => ({ id, refunds: [] })));
  db.paymentTransaction.count.mockResolvedValue(5);
  const result = await service.list(7n, 1n, 10n, 'THUEAPIBANK', false, 41n, {
    limit: 2, direction: 'OUT', search: 'NT_50%',
  });
  const text = { contains: 'NT\\_50\\%', mode: 'insensitive' };
  const where = {
    botId: 7n, provider: 'THUEAPIBANK', channelId: 41n, direction: 'OUT', AND: [{ OR: [
      { occurredAt: { gte: new Date('2026-12-06T17:00:00Z') } },
      { direction: 'IN', matchStatus: { in: ['UNMATCHED', 'LATE_EXPIRED', 'OVERPAID', 'DUPLICATE'] } },
    ] }],
    OR: [{ transferContent: text }, { providerTxId: text }, { allocations: { some: { order: { orderCode: text } } } }],
  };
  expect(db.paymentTransaction.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { ...where, id: { lt: 10n } }, take: 3,
  }));
  expect(db.paymentTransaction.count).toHaveBeenCalledWith({ where });
  expect(result).toMatchObject({ transactions: [{ id: 9n }, { id: 8n }], next: 8n, total: 5 });
});
