import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOT_UI_CONFIG as ui } from '@bot/shared';
import { registerCommandMenu, shopCommands } from './command-menu';
import { createShopBot, type TelegramBotDeps } from './telegram.builder';

async function shop() {
  const user = { id: 17n, pointsBalance: 5000n, menuLanguage: 'vi' };
  const prisma = {
    bot: { findUniqueOrThrow: async () => ({ name: 'Test', channelUrl: '' }), findUnique: async () => ({}) },
    botUser: { upsert: async () => user, findUnique: async () => user, update: async () => user, createMany: async () => ({ count: 0 }) },
    product: { findMany: vi.fn(async () => [{ id: 75n, name: 'Gói demo', priceVnd: 15000n, availableCount: 3, stockMode: 'ACCOUNT_POOL', categoryId: null }]) },
    category: { findMany: async () => [] },
    order: { count: async () => 0, findMany: async () => [] },
    paymentChannel: { findFirst: async () => null },
    ticket: { findFirst: async () => null },
    referral: { updateMany: async () => ({ count: 0 }) },
    $transaction: (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  const bot = createShopBot(91n, '123:test', { prisma } as unknown as TelegramBotDeps);
  const sent: { text: string; reply_markup?: { inline_keyboard?: { callback_data?: string }[][]; is_persistent?: boolean } }[] = [];
  let seq = 0;
  bot.api.config.use(async (_, method, payload) => {
    if (method === 'sendMessage') sent.push(payload as typeof sent[number]);
    const result = method === 'getForumTopicIconStickers' ? [] :
      { id: 123, is_bot: true, first_name: 'Shop', username: 'shop_bot', message_id: seq };
    return { ok: true, result: result as never };
  });
  await bot.init();
  async function send(text: string, group = false) {
    const before = sent.length;
    await bot.handleUpdate({ update_id: ++seq, message: {
      message_id: seq, date: 1, text, from: { id: 42, first_name: 'A', is_bot: false },
      chat: group ? { type: 'group', id: -102, title: 'Group' } : { type: 'private', id: 42, first_name: 'A' },
      entities: text.startsWith('/') ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] : [],
    } });
    return sent.slice(before);
  }
  return { send, prisma };
}

describe('Telegram private command menu', () => {
  it('publishes the seven commands in private chats and enables the native menu', async () => {
    const api = { setMyCommands: vi.fn().mockResolvedValue(true), setChatMenuButton: vi.fn().mockResolvedValue(true) };
    await registerCommandMenu(api, null);
    expect(api.setChatMenuButton).toHaveBeenCalledWith({ menu_button: { type: 'commands' } });
    expect(api.setMyCommands.mock.calls[0][0].map((c: { command: string }) => c.command))
      .toEqual(['start', 'catalog', 'menu', 'search', 'orders', 'deposit', 'support']);
    expect(api.setMyCommands.mock.calls[0][1]).toEqual({ scope: { type: 'all_private_chats' } });
    expect(api.setMyCommands.mock.calls[1][1]).toEqual({ scope: { type: 'all_private_chats' }, language_code: 'en' });
    expect(shopCommands({ ...ui, showOrdersBtn: false, showDepositBtn: false, showWarrantyBtn: false }).map(c => c.command))
      .toEqual(['start', 'catalog', 'menu', 'search']);
  });

  it('routes /start, /menu, /catalog, /orders, /deposit and /support without removing the reply keyboard', async () => {
    const { send } = await shop();
    const start = await send('/start');
    expect(start[0].reply_markup?.is_persistent).toBe(true);
    expect((await send('/menu'))[0].text).toBe(start.at(-1)?.text);
    expect((await send('/catalog@shop_bot'))[0].reply_markup?.inline_keyboard?.flat().some(b => b.callback_data === 'prod:75')).toBe(true);
    expect((await send('/orders'))[0].text).toContain('chưa có đơn hàng');
    expect((await send('/deposit'))[0].text).toContain('Nạp tiền');
    expect((await send('/support'))[0].text).toContain('Bảo hành');
    expect(await send('/orders', true)).toHaveLength(0);
    expect(await send('/deposit', true)).toHaveLength(0);
  });

  it('accepts a follow-up search, inline query and legacy alias, and clears a pending search on navigation', async () => {
    const { send, prisma } = await shop();
    expect((await send('/search'))[0].text).toContain('Nhập tên');
    for (const text of ['demo', '/search demo', '/tim demo']) {
      expect((await send(text))[0].reply_markup?.inline_keyboard?.[0][0].callback_data).toBe('prod:75');
    }
    await send('/search');
    await send('/menu');
    await send('ignored');
    expect(prisma.product.findMany).toHaveBeenCalledTimes(3);
  });
});
