import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOT_UI_CONFIG as ui } from '@bot/shared';
import { quickMenu } from './quick-menu';
import { createShopBot, type TelegramBotDeps } from './telegram.builder';

afterEach(() => vi.unstubAllEnvs());

describe('private reply keyboard', () => {
  it('keeps the two rows visible and routes all labels', () => {
    const { keyboard, actions } = quickMenu(ui, false);
    expect(keyboard).toMatchObject({ is_persistent: true, resize_keyboard: true });
    expect(keyboard.keyboard.map(row => row.map(b => actions.get(typeof b === 'string' ? b : b.text))))
      .toEqual([['shop', 'orders'], ['deposit', 'warranty']]);
  });

  it('respects visibility, custom labels and language', () => {
    const config = { ...ui, showDepositBtn: false, showOrdersBtn: false, shopBtnLabel: '{{123}} Cửa hàng' };
    expect([...quickMenu(config, false).actions.keys()]).toEqual(['Cửa hàng', ui.warrantyBtnLabel]);
    expect([...quickMenu(config, true).actions.keys()]).toEqual(['🛒 Shop', '📝 Report & Warranty']);
  });

  it.each(['https://shop.example', ''])('routes warranty with origin "%s"', async origin => {
    vi.stubEnv('SUPPORT_WEB_ORIGIN', origin);
    const bot = createShopBot(7n, '123:test', {
      prisma: {
        bot: { findUniqueOrThrow: async () => ({}), findUnique: async () => ({}) },
        botUser: { upsert: async () => ({ id: 1n }) },
      },
    } as unknown as TelegramBotDeps);
    const sent: unknown[] = [];
    bot.api.config.use(async (_, method, payload) => {
      if (method === 'sendMessage') sent.push(payload);
      const result = method === 'getForumTopicIconStickers' ? [] :
        { id: 123, is_bot: true, first_name: 'Shop', username: 'shop_bot', message_id: 99 };
      return { ok: true, result: result as never };
    });
    await bot.init();
    await bot.handleUpdate({ update_id: 1, message: {
      message_id: 1, date: 1, chat: { type: 'private', id: 42, first_name: 'A' },
      from: { id: 42, first_name: 'A', is_bot: false }, text: ui.warrantyBtnLabel,
    } });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ reply_markup: { inline_keyboard: origin
      ? [[{ web_app: { url: origin + '/support.html?bot=7' } }]]
      : [[{ callback_data: 'orders:list' }], [{ callback_data: 'menu:home' }]] } });
  });
});
