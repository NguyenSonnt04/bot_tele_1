import { describe, expect, it, vi } from 'vitest';
import { InlineKeyboard, type ApiCallFn } from 'grammy';
import { DEFAULT_BOT_UI_CONFIG } from '@bot/shared';
import { decorateMessage, iconLookup, premiumIcons } from './premium-icons';

const lookup = iconLookup([{ emoji: '⬅️', custom_emoji_id: '99' }], {
  shop: '1', warranty: '2', deposit: '3', orders: '4', referral: '5',
  channel: '6', home: '7', refresh: '8', support: '9', language: '10',
});

describe('Telegram Premium icons', () => {
  it.each(['menu:shop', 'cat:2'])('keeps Back distinct from Refresh without Premium arrows (%s)', callback => {
    const kb = new InlineKeyboard().text('⬅️ Quay lại', callback)
      .text('🔄 Làm mới', 'cat:3').icon('8').text('🏠 Menu chính', 'menu:home');
    const result = decorateMessage({ reply_markup: kb }, iconLookup([], { refresh: '8', shop: '1', home: '7' }));
    expect(result.reply_markup?.inline_keyboard?.[0].map(b => [b.text, b.icon_custom_emoji_id]))
      .toEqual([['⬅️ Quay lại', undefined], ['Làm mới', '8'], ['Menu chính', '7']]);
  });

  it('uses a different Premium arrow if the first one is assigned to Refresh', () => {
    const icons = iconLookup([
      { emoji: '⬅️', custom_emoji_id: '8' }, { emoji: '🔙', custom_emoji_id: '9' },
    ], { refresh: '8' });
    expect(icons('⬅️', 'shop')).toBe('9');
  });

  it('renders the stock, price and sold lines and every out-of-stock action', () => {
    const keyboard = new InlineKeyboard().text('🔔 Báo cho tôi khi có hàng', 'restock:1').row()
      .text('⬅️ Quay lại', 'cat:2').text('🏠 Menu chính', 'menu:home');
    const result = decorateMessage({
      text: DEFAULT_BOT_UI_CONFIG.productDetailTemplate.replace('{{emoji}}', '🛍️'),
      parse_mode: 'HTML', reply_markup: keyboard,
    }, lookup);
    expect(result.text?.match(/emoji-id="\d+"/g)).toEqual(['1','2','3','4','5'].map(id => 'emoji-id="' + id + '"'));
    expect(result.reply_markup?.inline_keyboard?.flat().map(b => [b.text, b.icon_custom_emoji_id]))
      .toEqual([['Báo cho tôi khi có hàng','6'], ['Quay lại','99'], ['Menu chính','7']]);
    expect(keyboard.inline_keyboard[1][1].text).toBe('🏠 Menu chính');
  });

  it('keeps explicit icons, formatted data and complex emoji intact', () => {
    const html = '<tg-emoji emoji-id="77">🛍️</tg-emoji> <code>💰</code> <pre>📦</pre> 👍🏻 👤‍💻';
    const result = decorateMessage({
      caption: html, parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text('Item', 'prod:1').icon('56').text('{{55}} Mua', 'qty:1'),
    }, lookup);
    expect(result.caption).toBe(html);
    expect(result.reply_markup?.inline_keyboard?.flat().map(b => b.icon_custom_emoji_id)).toEqual(['56','55']);
  });

  it('renders payment and order actions and preserves language selection', () => {
    const kb = new InlineKeyboard().text('🏦 VietQR', 'buy:1:2:qr').text('Đơn #3','ord:view:3')
      .text('💬 Hỗ trợ', 'ord:help:3').text('✅ 🇻🇳 Tiếng Việt','language:vi');
    const result = decorateMessage({ text: 'abc <&> 📦', reply_markup: kb }, lookup);
    expect(result.entities).toEqual([{ type: 'custom_emoji', offset: 8, length: 2, custom_emoji_id: '4' }]);
    const buttons = result.reply_markup?.inline_keyboard?.flat();
    expect(buttons?.map(b => b.icon_custom_emoji_id)).toEqual(['3','4','9','10']);
    expect(buttons?.[3].text).toContain('✅');
  });

  it('retries without premium icons and skips them on subsequent requests for that bot', async () => {
    const send = vi.fn().mockResolvedValueOnce({ ok: false, error_code: 400, description: 'CUSTOM_EMOJI_INVALID' })
      .mockResolvedValue({ ok: true, result: true });
    const transform = premiumIcons(async () => lookup);
    const input = { chat_id: 1, message_id: 4, text: '<tg-emoji emoji-id="55">🛍️</tg-emoji> 📦',
      parse_mode: 'HTML' as const, reply_markup: new InlineKeyboard().text('🏠 Menu chính','menu:home').text('Shop','menu:shop').icon('1') };
    await transform(send as ApiCallFn, 'editMessageText', input);
    await transform(send as ApiCallFn, 'sendMessage', input);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[0][1].text).toContain('emoji-id="4"');
    for (const [, payload] of send.mock.calls.slice(1)) {
      expect(payload.text).toBe('🛍️ 📦');
      expect(JSON.stringify(payload)).not.toContain('icon_custom_emoji_id');
    }
  });
});
