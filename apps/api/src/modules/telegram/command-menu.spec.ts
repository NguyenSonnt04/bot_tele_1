import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOT_UI_CONFIG as ui } from '@bot/shared';
import { registerCommandMenu, shopCommands } from './command-menu';
import { createShopBot, type TelegramBotDeps } from './telegram.builder';

afterEach(() => vi.unstubAllEnvs());

async function shop() {
  const user = { id: 17n, pointsBalance: 5000n, menuLanguage: 'vi' };
  const order = {
    id: 10n, orderCode: 'ABC101', status: 'DELIVERED', quantity: 1, totalVnd: 5000n, productId: 75n,
    productSnapshotJson: { name: 'Demo', stockMode: 'INFINITE' }, product: {}, accounts: [],
    warrantyExpiresAt: new Date('2030-01-02T03:04Z'),
  };
  const product = {
    id: 75n, name: 'Demo', priceVnd: 15000n, availableCount: 3, stockMode: 'ACCOUNT_POOL',
    categoryId: null, soldCount: 1, maxQuantityPerOrder: 3, warrantyHours: 24,
  };
  const uiConfigJson = { welcomeMessageEn: '' };
  const prisma = {
    bot: { findUniqueOrThrow: async () => ({ name: 'Test', channelUrl: 'https://t.me/store' }), findUnique: async () => ({ channelUrl: 'https://t.me/store', uiConfigJson }) },
    botUser: { upsert: async () => user, findUnique: async () => user, update: async ({ data }: { data: Partial<typeof user> }) => Object.assign(user, data), createMany: async () => ({ count: 0 }) },
    product: { findMany: vi.fn(async () => [product]), findFirst: async () => product },
    category: { findMany: async () => [] },
    order: { count: vi.fn(async () => 0), findMany: vi.fn(async (): Promise<typeof order[]> => []), findFirst: async () => order },
    paymentChannel: { findFirst: async () => null },
    ticket: { findMany: vi.fn(async (): Promise<{ id: bigint }[]> => []), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    ticketMessage: { create: vi.fn() },
    referral: { updateMany: async () => ({ count: 0 }) },
    $transaction: (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  const ticketsService = { createCustomerTicket: vi.fn().mockResolvedValue({ id: 79n }) };
  const bot = createShopBot(91n, '123:test', { prisma, ticketsService } as unknown as TelegramBotDeps);
  const sent: { text: string; reply_markup?: { inline_keyboard?: { callback_data?: string }[][]; is_persistent?: boolean } }[] = [];
  let seq = 0;
  bot.api.config.use(async (_, method, payload) => {
    if (method === 'sendMessage' || method === 'editMessageText') sent.push(payload as typeof sent[number]);
    const result = method === 'getForumTopicIconStickers' ? [] :
      { id: 123, is_bot: true, first_name: 'Shop', username: 'shop_bot', message_id: seq };
    return { ok: true, result: result as never };
  });
  await bot.init();
  const chat = { type: 'private' as const, id: 42, first_name: 'A' };
  const from = { id: 42, first_name: 'A', is_bot: false, language_code: 'vi' };
  async function click(data: string) {
    const before = sent.length;
    await bot.handleUpdate({ update_id: ++seq, callback_query: {
      id: String(seq), chat_instance: 'fixture', from, data,
      message: { message_id: seq, date: 1, chat, text: 'menu' },
    } });
    return sent.slice(before);
  }
  async function send(text: string, group = false, reply?: string) {
    const before = sent.length;
    await bot.handleUpdate({ update_id: ++seq, message: {
      message_id: seq, date: 1, text, from,
      reply_to_message: reply ? { message_id: 1, date: 1, chat, from: bot.botInfo, text: reply, reply_to_message: undefined } : undefined,
      chat: group ? { type: 'group', id: -102, title: 'Group' } : { type: 'private', id: 42, first_name: 'A' },
      entities: text.startsWith('/') ? [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] : [],
    } });
    return sent.slice(before);
  }
  return { send, click, prisma, order, user, ticketsService, uiConfigJson };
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

  it('keeps English through the inline menu, order selection, warranty ticket and direct replies', async () => {
    vi.stubEnv('SUPPORT_WEB_ORIGIN', '');
    const { click, send, prisma, order, user, ticketsService } = await shop();
    prisma.order.count.mockResolvedValue(7);
    prisma.order.findMany.mockResolvedValue([order]);
    const home = await click('language:en');
    expect(user.menuLanguage).toBe('en');
    expect(home.at(-1)?.text).toContain('Welcome to our shop');
    expect(home.at(-1)?.text).toContain('t.me/store');
    const screens = [home, await send('/menu'), await click('menu:guide'), await click('menu:support'),
      await click('referral:share'), await click('tickets:help'), await send('/support'),
      await send('📝 Report & Warranty'), await click('orders:list'), await click('ord:view:10')];
    for (const screen of screens) {
      expect(screen.length).toBeGreaterThan(0);
      expect(JSON.stringify(screen)).not.toMatch(/[àáảãạăâđêôơưẠ-ỹ]/iu);
    }
    expect(JSON.stringify(screens[5])).toContain('Select an order');
    expect(JSON.stringify(screens[8])).toContain('Delivered');
    expect(JSON.stringify(screens[8])).toContain('Next');
    expect(JSON.stringify(screens[9])).toContain('Warranty expires');
    expect((await click('ticket:open:10'))[0].text).toContain('warranty ticket');
    expect((await send('Cannot sign in'))[0].text).toContain('Support ticket created <b>#79</b>');
    expect(ticketsService.createCustomerTicket).toHaveBeenCalledWith(expect.objectContaining({ orderId: 10n }));
    prisma.ticket.findMany.mockResolvedValue([{ id: 79n }]);
    for (const prompt of ['Reply to ticket #79: Hello', 'Support ticket created #79.', 'Phản hồi ticket #79: Hi']) {
      expect((await send('More details', false, prompt))[0].text).toBe('Reply added to ticket #79.');
      expect(prisma.ticket.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: 79n, botUserId: user.id }),
      }));
    }
    expect((await click('language:vi')).at(-1)?.text).toContain('Chào mừng');
    expect((await click('tickets:help'))[0].text).toContain('Bảo hành');
  });

  it('uses the English greeting, catalog and checkout without changing product data or action IDs', async () => {
    const { click, send, user, uiConfigJson } = await shop();
    user.menuLanguage = 'en';
    uiConfigJson.welcomeMessageEn = 'Special welcome! {{channelUrl}}';
    const [home] = await send('/menu');
    expect(home.text).toContain('Special welcome! t.me/store');
    expect(home.text.match(/t\.me\/store/g)).toHaveLength(1);
    const catalog = await click('menu:shop');
    const detail = await click('prod:75');
    const quantity = await click('qty:75');
    const checkout = await send('2');
    for (const view of [catalog, detail, quantity, checkout]) {
      expect(JSON.stringify(view)).toContain('Demo');
      expect(JSON.stringify(view)).not.toMatch(/[àáảãạăâđêôơưẠ-ỹ]/iu);
    }
    expect(JSON.stringify(catalog)).toContain('3 left');
    expect(JSON.stringify(detail)).toContain('Buy now');
    expect(quantity[0].text).toContain('Enter the quantity');
    expect(checkout[0].text).toContain('30,000 VND');
    expect(JSON.stringify(checkout)).toContain('qty:75');
  });

  it('opens the English support web app from both keyboards and /support', async () => {
    vi.stubEnv('SUPPORT_WEB_ORIGIN', 'https://shop.example');
    const { click, send, user } = await shop();
    user.menuLanguage = 'en';
    for (const [screen] of [await click('tickets:help'), await send('📝 Report & Warranty'), await send('/support')]) {
      expect(screen.text).toContain('Report &amp; Warranty');
      expect(screen.reply_markup?.inline_keyboard?.[0][0]).toMatchObject({
        web_app: { url: 'https://shop.example/support.html?bot=91&lang=en' },
      });
    }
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
