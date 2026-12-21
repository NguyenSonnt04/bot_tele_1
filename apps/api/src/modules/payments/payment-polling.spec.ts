import { afterEach, expect, it, vi } from 'vitest';
import { PaymentsService } from './payments.service';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('stores ACB debits once for history without crediting a wallet or paying an order', async () => {
  vi.stubEnv('THUEAPIBANK_CHANNEL_ID', '41');
  vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'test-token-123456789');
  vi.useFakeTimers().setSystemTime(new Date('2024-01-16T10:00:00Z'));
  const channel = {
    id: 41n, botId: 7n, bankBin: '970416', accountNumber: '123456', provider: 'THUEAPIBANK',
    createdAt: new Date('2024-01-01T00:00:00Z'),
  };
  const debit = {
    type: 'OUT', transactionID: 'FT-123', amount: '150000', description: 'NAP 123456',
    transactionDate: '2024-01-02 12:00:00',
  };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'success', transactions: [debit, debit,
    { ...debit, transactionID: 'OLD', transactionDate: '2024-01-01 23:59:59' }] })));
  const insert = vi.fn().mockResolvedValue([{ id: 9n }]);
  const tx = {
    $queryRaw: vi.fn().mockResolvedValueOnce([{ id: 41n }]).mockResolvedValue([]),
    paymentTransaction: { createManyAndReturn: insert },
    paymentChannel: { findMany: vi.fn() },
    walletDeposit: { findFirst: vi.fn() },
  };
  const db = {
    paymentChannel: { findFirst: vi.fn().mockResolvedValue(channel) },
    $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ key: '970416:123456:FT-123' }]),
    $transaction: vi.fn((run: (client: typeof tx) => Promise<void>) => run(tx)),
  };
  const service = new PaymentsService(db as never, {} as never, {} as never, {} as never);
  await service.pollThueApiBankAcb();
  await service.pollThueApiBankAcb();
  expect(db.$transaction).toHaveBeenCalledTimes(1);
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ channelId: 41n, amountVnd: 150000n, direction: 'OUT', providerTxId: '970416:123456:FT-123' }),
  }));
  expect(tx.paymentChannel.findMany).not.toHaveBeenCalled();
  expect(tx.walletDeposit.findFirst).not.toHaveBeenCalled();
});

it('checks ACB on the next tick for pending orders and still catches late payments when idle', async () => {
  vi.useFakeTimers();
  vi.stubEnv('THUEAPIBANK_CHANNEL_ID', '41');
  vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'test-token-123456789');
  const findFirst = vi.fn().mockResolvedValue(null);
  const walletDeposit = { findFirst: vi.fn().mockResolvedValue(null) };
  const service = new PaymentsService({ order: { findFirst }, walletDeposit } as never, {} as never, {} as never, {} as never);
  const sync = vi.spyOn(service, 'pollThueApiBankAcb').mockResolvedValue(undefined);
  await service.syncAcbOnSchedule();
  vi.advanceTimersByTime(5000);
  await service.syncAcbOnSchedule();
  expect(sync).toHaveBeenCalledTimes(1);
  expect(findFirst).toHaveBeenCalledWith({
    where: { paymentChannelId: 41n, status: 'PENDING_PAYMENT' }, select: { id: true },
  });
  findFirst.mockResolvedValueOnce({ id: 1n });
  vi.advanceTimersByTime(5000);
  await service.syncAcbOnSchedule();
  expect(sync).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(30000);
  await service.syncAcbOnSchedule();
  expect(sync).toHaveBeenCalledTimes(3);
});
