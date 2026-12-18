import type { Prisma } from '@prisma/client';
import { afterEach, expect, it, vi } from 'vitest';
import { findMomoTarget, reserveMomoOffset } from './momo-amount';

const channel = { id: 7n, botId: 2n, bankBin: '970416', accountNumber: '123456' };
const paid = new Date('2026-12-18T09:00:00+07:00');
const payment = {
  provider: 'THUEAPIBANK', providerTxId: '970416:123456:T1', occurredAt: paid, createdAt: paid,
  rawPayloadJson: { transactionDate: '18/12/2026 09:00:00' },
};
const credited = { amountVnd: 50001n, botUserId: 4n, transactionId: 3n, transaction: payment };
const settled = {
  totalVnd: 50001n, status: 'PAID', paidAt: paid, botUserId: 4n,
  allocations: [{ createdAt: paid, allocatedVnd: 50001n, transaction: payment }],
};
const transfer = {
  content: 'CONG TY CO PHAN DICH VU DI DONG TRUC TUYEN Transfer, 123456789012-1234567890',
  amountVnd: 50001n, occurredAt: new Date('2026-12-18T09:11:00+07:00'), hasBankTime: true,
};

function mockDb(invoices: unknown[], deposits: unknown[]) {
  return {
    $queryRaw: vi.fn(), order: { findMany: vi.fn().mockResolvedValue(invoices) },
    walletDeposit: { findMany: vi.fn().mockResolvedValue(deposits) },
  } as unknown as Prisma.TransactionClient;
}

const reserve = (db: Prisma.TransactionClient) => reserveMomoOffset(db, channel.bankBin, channel.accountNumber, 50000n, 8n);
afterEach(() => vi.useRealTimers());

const pending = {
  id: 72n, totalVnd: 50001n, botUserId: 8n, botId: channel.botId, paymentChannelId: channel.id,
  status: 'PENDING_PAYMENT', createdAt: paid, reservedUntil: new Date('2026-12-18T09:20:00+07:00'),
  unitPriceVnd: 50000n, quantity: 1, paidAt: null, allocations: [],
  productSnapshotJson: { checkout: { qrMethod: 'MOMO', momoOffsetVnd: 1 } },
};

it('never matches a banking invoice by amount and continues to recognize old offset QR codes', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(transfer.occurredAt);
  const banking = { ...pending, productSnapshotJson: { checkout: { qrMethod: 'BANKING', momoOffsetVnd: 1 } } };
  const legacy = { ...pending, productSnapshotJson: { checkout: { momoOffsetVnd: 1 } } };
  const match = (row: unknown) => findMomoTarget(mockDb([row], []), channel, transfer, transfer.occurredAt);
  expect(await match(banking)).toBeUndefined();
  expect(await match(legacy)).toEqual({ orderId: pending.id });
  expect(await match(pending)).toEqual({ orderId: pending.id });
});

it('keeps odd banking totals out of the MoMo buyer limit but avoids assigning their amounts', async () => {
  const banking = { ...pending, productSnapshotJson: { checkout: { qrMethod: 'BANKING' } } };
  expect(await reserve(mockDb(Array(5).fill(banking), []))).toBe(2);
  expect(await reserve(mockDb(Array(5).fill(pending), []))).toBe(0);
});

it('protects QR amounts for partial banking invoices, including a previous outstanding balance', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(transfer.occurredAt);
  const banking = {
    ...pending, id: 73n, totalVnd: 60000n, unitPriceVnd: 60000n, productSnapshotJson: { checkout: { qrMethod: 'BANKING' } },
    allocations: [{ allocatedVnd: 9998n }, { allocatedVnd: 1n }],
  };
  expect(await reserve(mockDb([banking], []))).toBe(3);
  expect(await findMomoTarget(mockDb([banking, pending], []), channel, transfer, transfer.occurredAt)).toBeUndefined();
  const other = { ...banking, allocations: [{ allocatedVnd: 9000n }] };
  expect(await findMomoTarget(mockDb([other, pending], []), channel, transfer, transfer.occurredAt))
    .toEqual({ orderId: pending.id });
});

it('does not let delayed delivery erase a collision with a banking installment at transfer time', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const recordedAt = new Date('2026-12-18T09:16:00+07:00');
  vi.setSystemTime(recordedAt);
  const paidAt = new Date('2026-12-18T09:05:00+07:00');
  const banking = {
    ...settled, totalVnd: 60000n, paidAt,
    allocations: [{ createdAt: paid, allocatedVnd: 9999n, transaction: payment },
      { createdAt: paidAt, allocatedVnd: 50001n, transaction: { ...payment, createdAt: paidAt,
        occurredAt: paidAt, rawPayloadJson: { transactionDate: '18/12/2026 09:05:00' } } }],
  };
  const earlier = { ...transfer, occurredAt: new Date('2026-12-18T09:04:00+07:00') };
  expect(await findMomoTarget(mockDb([pending, banking], []), channel, earlier, recordedAt)).toBeUndefined();
});

it('waits ten full minutes after the latest settlement, for both bank timestamp formats', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const db = mockDb([settled], []);
  vi.setSystemTime(paid.getTime() + 599999);
  expect(await reserve(db)).toBe(2);
  vi.setSystemTime(paid.getTime() + 600000);
  expect(await reserve(db)).toBe(1);
  const iso = { ...payment, rawPayloadJson: { transactionDate: '2026-12-18 09:00:00' } };
  expect(await reserve(mockDb([], [{ ...credited, transaction: iso }]))).toBe(1);
  const later = { ...settled, allocations: [{ createdAt: new Date(paid.getTime() + 1), allocatedVnd: 50001n, transaction: payment }] };
  expect(await reserve(mockDb([later], []))).toBe(2);
});

it('keeps ambiguous settlements even after ten minutes, including one undated part of a split payment', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(paid.getTime() + 3600000);
  for (const transaction of [
    { ...payment, rawPayloadJson: { transactionDate: '18/12/2026' } },
    { ...payment, rawPayloadJson: {} },
    { ...payment, rawPayloadJson: { transactionDate: '18/12/2026 08:00:00' } },
    { ...payment, providerTxId: '970416:123456:UNKNOWN' },
  ]) {
    const split = { ...settled, allocations: [
      { transaction: payment, createdAt: paid, allocatedVnd: 50000n }, { transaction, createdAt: paid, allocatedVnd: 1n },
    ] };
    expect(await reserve(mockDb([split], []))).toBe(2);
    expect(await reserve(mockDb([], [{ ...credited, transaction }]))).toBe(2);
  }
});

it('requires a full bank second within a reused QR window', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const recordedAt = new Date('2026-12-18T09:15:00+07:00');
  vi.setSystemTime(recordedAt);
  const deposit = {
    channelId: channel.id, transactionId: null, transaction: null,
    createdAt: new Date('2026-12-18T09:11:00.900+07:00'), expiresAt: new Date('2026-12-18T09:21:00+07:00'),
  };
  const db = mockDb([settled], [deposit]);
  expect(await findMomoTarget(db, channel, transfer, recordedAt)).toBeUndefined();
  const nextSecond = { ...transfer, occurredAt: new Date(transfer.occurredAt.getTime() + 1000) };
  expect(await findMomoTarget(db, channel, nextSecond, recordedAt)).toEqual({ deposit });
  deposit.expiresAt = new Date('2026-12-18T09:21:00.500+07:00');
  const lastSecond = new Date('2026-12-18T09:21:00+07:00');
  vi.setSystemTime(lastSecond);
  expect(await findMomoTarget(db, channel, { ...transfer, occurredAt: lastSecond }, lastSecond)).toBeUndefined();
});

it.each([true, false])('retains the original Vietnamese date after midnight (dayOnly=%s)', async dayOnly => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const midnight = new Date('2026-12-18T00:00:00+07:00');
  const recordedAt = new Date('2026-12-19T00:12:00+07:00');
  vi.setSystemTime(recordedAt);
  const db = mockDb([settled], []);
  const occurredAt = dayOnly ? midnight : new Date('2026-12-18T23:59:59+07:00');
  await findMomoTarget(db, channel, { ...transfer, occurredAt, hasBankTime: !dayOnly, dayOnly }, recordedAt);
  expect(db.order.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
    OR: expect.arrayContaining([{ paidAt: { gt: new Date(midnight.getTime() - 1) } }]),
  }) }));
});
