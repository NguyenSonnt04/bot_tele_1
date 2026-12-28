import { expect, it, vi } from 'vitest';
import { DEFAULT_BOT_UI_CONFIG, productNoticeText } from '@bot/shared';
import { OutboxWorker } from './outbox.worker';
import { shopUi } from './shop-language';

it('keeps shop contact details and settings without reusing Vietnamese defaults', () => {
  const config = {
    ...DEFAULT_BOT_UI_CONFIG, welcomeMessageEn: '   ', channelNotice: '',
    supportContact: '@store_support', showOrdersBtn: false,
  };
  expect(shopUi(config, true)).toMatchObject({
    welcomeMessage: expect.stringContaining('Welcome'), supportContact: '@store_support',
    channelNotice: '', showOrdersBtn: false, languageBtnLabel: '🌐 Language',
  });
  expect(shopUi(config, false)).toMatchObject(config);
  const product = { name: 'Demo', priceVnd: 5000n, stockMode: 'ACCOUNT_POOL' as const, availableCount: 10 };
  expect(productNoticeText(product, { noticeType: 'RESTOCK' }, 'VND', true)).toContain('Available: 10');
  expect(productNoticeText(product, { noticeType: 'RESTOCK' })).toContain('Còn lại: 10');
});

it('uses the current customer language for ticket replies and replacement delivery', async () => {
  const sendMessage = vi.fn();
  const manager = { getOrCreateBot: async () => ({ api: { sendMessage } }) };
  const user = { id: 2n, telegramUserId: 33n, menuLanguage: 'en' };
  const db = {
    $transaction: (run: (tx: unknown) => unknown) => run(db),
    $queryRaw: async () => [],
    jobOutbox: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    botUser: { findFirst: async () => user },
    ticket: { findFirst: async () => ({ id: 3n }) },
    order: { findFirst: async () => ({ status: 'DELIVERED' }) },
    refund: { findFirst: async () => null },
    productAccount: { findFirst: vi.fn().mockResolvedValueOnce({ id: 5n, credentialEncrypted: 'test' }).mockResolvedValue(null) },
  };
  const worker = new OutboxWorker(db as never, { decrypt: () => 'demo' } as never, manager as never);
  const run = (jobType: string) => worker['processOne']({
    id: 1n, botId: 4n, jobType, attempts: 0, status: 'PENDING', lane: 'TRANSACTIONAL', lastError: null,
    createdAt: new Date(), updatedAt: new Date(), nextRunAt: new Date(),
    payloadJson: { botUserId: '2', ticketId: '3', orderId: '4', orderCode: 'NT7', newAccountId: '5', content: 'A & B' },
  });
  await run('TICKET_ADMIN_REPLY');
  expect(sendMessage.mock.calls[0][1]).toBe('<b>Reply to ticket #3:</b>\nA &amp; B');
  await run('DELIVER_WARRANTY_SWAP');
  expect(sendMessage.mock.calls[1][1]).toContain('replacement account for order NT7:\n\ndemo');
  user.menuLanguage = 'vi';
  await run('TICKET_ADMIN_REPLY');
  expect(sendMessage.mock.calls[2][1]).toContain('Phản hồi ticket #3');
});
