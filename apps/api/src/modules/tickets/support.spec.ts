import { customerOrders } from '../orders/sales-filter';
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { SupportController, verifyTelegramUser } from './support.controller';

function signed(age = 0) {
  const user = JSON.stringify({ id: 123, first_name: 'Khách & A' });
  const auth_date = String(Math.floor(Date.now() / 1000) - age);
  const key = createHmac('sha256', 'WebAppData').update('token').digest();
  const hash = createHmac('sha256', key).update('auth_date=' + auth_date + '\nuser=' + user).digest('hex');
  return new URLSearchParams({ user, hash, auth_date }).toString();
}

describe('Telegram support', () => {
  it('validates Telegram data and rejects altered, duplicated, expired and cross-bot credentials', () => {
    const raw = signed();
    expect(verifyTelegramUser(raw, 'token')).toBe(123n);
    expect(() => verifyTelegramUser(raw, 'another')).toThrow();
    for (const invalid of [raw.replace('%3A123', '%3A456'), raw + '&user=1', signed(3601), signed(-60)]) {
      expect(() => verifyTelegramUser(invalid, 'token')).toThrow();
    }
  });

  it.each([0, 1])('only writes a reply if an owned open ticket was updated (%i)', async count => {
    const create = vi.fn();
    const updateMany = vi.fn().mockResolvedValue({ count });
    const db = {
      bot: { findFirst: async () => ({ tokenEncrypted: 'encrypted' }) },
      botUser: { findFirst: vi.fn().mockResolvedValue({ id: 77n }) },
      $transaction: (fn: (tx: unknown) => unknown) => fn({ ticket: { updateMany }, ticketMessage: { create } }),
    };
    const controller = new SupportController(db as never, { decrypt: () => 'token' } as never, {} as never);
    const response = controller.reply('5', '8', { initData: signed(), message: ' ok ', botUserId: 999 });
    if (count) await expect(response).resolves.toEqual({ id: '8' });
    else await expect(response).rejects.toThrow();
    expect(db.botUser.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { botId: 5n, telegramUserId: 123n, isBlocked: false },
    }));
    expect(updateMany).toHaveBeenCalledWith({
      where: { botId: 5n, botUserId: 77n, order: customerOrders, id: 8n, status: { not: 'CLOSED' } },
      data: { status: 'NEED_REPLY', hasUnreadCustomerMsg: true },
    });
    expect(create).toHaveBeenCalledTimes(count);
  });
});
