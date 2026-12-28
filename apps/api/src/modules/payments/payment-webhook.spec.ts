import { BadRequestException } from '@nestjs/common';
import { afterEach, expect, it, vi } from 'vitest';
import { PaymentsService } from './payments.service';

afterEach(() => { vi.useRealTimers(); });

function webhook(provider: 'THUEAPIBANK' | 'PAY2S') {
  const account = {
    id: 1n, botId: 7n, provider, bankBin: '970416', accountNumber: '1234',
    bankCode: 'ACB', webhookSecretEncrypted: 'test-only',
  };
  const run = vi.fn().mockResolvedValue(undefined);
  const db = { paymentChannel: { findFirst: vi.fn().mockResolvedValue(account) }, $transaction: run, $executeRaw: vi.fn(),
    notificationRecipient: { findMany: vi.fn().mockResolvedValue([]) } };
  const service = new PaymentsService(db as never, { decrypt: () => 'test' } as never, {} as never, {} as never);
  const send = (transactions: unknown[]) => service.receive(provider, 1n, { token: 'test' },
    Buffer.from(JSON.stringify({ transactions })));
  return { run, send };
}

const thueRow = { type: 'IN', transactionID: 'FT-1', amount: '20000', description: 'NT123456' };

it('refuses ambiguous ACB transaction IDs while processing neighboring transfers', async () => {
  const { run, send } = webhook('THUEAPIBANK');
  await expect(send([thueRow, null, { ...thueRow, transactionID: 'UNKNOWN' },
    { ...thueRow, transactionID: 'FT-2' }])).rejects.toBeInstanceOf(BadRequestException);
  expect(run).toHaveBeenCalledTimes(2);
});

it('rejects calendar rollover in Pay2s timestamps without losing a valid leap day', async () => {
  vi.useFakeTimers().setSystemTime(new Date('2024-03-01T10:00:00Z'));
  const { run, send } = webhook('PAY2S');
  const row = { id: 1, gateway: 'ACB', accountNumber: '1234', transferType: 'IN', transferAmount: 15000, content: 'NT1' };
  await expect(send([
    { ...row, transactionDate: '2025-02-29 11:30:00' },
    { ...row, id: 2, transactionDate: '2024-02-29 11:30:00' },
  ])).rejects.toBeInstanceOf(BadRequestException);
  expect(run).toHaveBeenCalledTimes(1);
});

it('prioritizes a temporary storage failure over a conflicting webhook reference', async () => {
  const { run, send } = webhook('THUEAPIBANK');
  const failure = new Error('Simulated transaction failure');
  run.mockRejectedValueOnce(failure);
  await expect(send([thueRow, { ...thueRow, amount: '10000' }, { ...thueRow, transactionID: 'FT-2' }]))
    .rejects.toBe(failure);
  expect(run).toHaveBeenCalledTimes(1);
});

it('rejects a future bank timestamp without dropping a valid neighboring receipt', async () => {
  vi.useFakeTimers().setSystemTime(new Date('2026-12-20T17:00:00Z'));
  const { run, send } = webhook('THUEAPIBANK');
  await expect(send([
    { ...thueRow, transactionDate: '21/12/2026 01:00:00' },
    { ...thueRow, transactionID: 'FT-2', transactionDate: '21/12/2026 00:00:00' },
  ])).rejects.toBeInstanceOf(BadRequestException);
  expect(run).toHaveBeenCalledTimes(1);
});

it('reports a retryable storage error even after a malformed row', async () => {
  const { run, send } = webhook('THUEAPIBANK');
  const failure = new Error('Simulated transient database fault');
  run.mockRejectedValueOnce(failure);
  await expect(send([null, thueRow, { ...thueRow, transactionID: 'FT-2' }])).rejects.toBe(failure);
  expect(run).toHaveBeenCalledTimes(2);
});

it('acknowledges expired bank transfers without replaying them, including a batch across midnight in Vietnam', async () => {
  vi.useFakeTimers().setSystemTime(new Date('2026-12-20T17:00:00Z'));
  const { run, send } = webhook('THUEAPIBANK');
  await expect(send([
    { ...thueRow, transactionDate: '06/12/2026 23:59:59' },
    { ...thueRow, transactionID: 'FT-2', transactionDate: '07/12/2026' },
  ])).resolves.toMatchObject({ status: true });
  expect(run).toHaveBeenCalledTimes(1);
});
