import { expect, it, vi } from 'vitest';
import { OutboxWorker } from './outbox.worker';

it('drops superseded partial payment retries and links to live totals even for legacy notices', async () => {
  const sendMessage = vi.fn();
  const manager = { getOrCreateBot: async () => ({ api: { sendMessage } }) };
  const db = {
    $transaction: (run: (tx: unknown) => unknown) => run(db),
    jobOutbox: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    botUser: { findFirst: vi.fn().mockResolvedValue({ id: 2n, telegramUserId: 33n }) },
    order: { findFirst: vi.fn().mockResolvedValue({ orderCode: 'NT123', allocations: [{ id: 9n }] }) },
  };
  const worker = new OutboxWorker(db as never, {} as never, manager as never);
  const processNotice = (allocationId?: string) => worker['processOne']({
    id: 1n, botId: 4n, jobType: 'PAYMENT_NOTICE', attempts: 1,
    status: 'PENDING', lane: 'TRANSACTIONAL', lastError: null,
    createdAt: new Date(), updatedAt: new Date(), nextRunAt: new Date(),
    payloadJson: {
      botUserId: '2', orderId: '3', kind: 'PARTIAL', text: 'Còn thiếu 9,000đ',
      ...(allocationId ? { allocationId } : {}),
    },
  });
  await processNotice('8');
  expect(sendMessage).not.toHaveBeenCalled();
  expect(db.order.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: 3n, botId: 4n, botUserId: 2n, status: 'PENDING_PAYMENT', reservedUntil: { gt: expect.any(Date) } },
  }));
  await processNotice('9');
  await processNotice();
  expect(sendMessage).toHaveBeenCalledTimes(2);
  for (const [, text, options] of sendMessage.mock.calls) {
    expect(text).toContain('NT123');
    expect(text).not.toContain('9,000');
    expect(options.reply_markup.inline_keyboard[0][0].callback_data).toBe('ord:chk:3');
  }
});
