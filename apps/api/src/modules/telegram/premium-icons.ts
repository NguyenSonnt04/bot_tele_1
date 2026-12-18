import type { Transformer } from 'grammy';
import type { InlineKeyboardButton } from 'grammy/types';
import { BotUiConfig, matchDefaultPremiumIcons } from '@bot/shared';

type Icons = BotUiConfig['buttonIcons'];
type Key = keyof Icons;
type Sticker = { emoji?: string; custom_emoji_id?: string };

const groups: Record<Key, string> = {
  shop: '🛍🛒🏪', orders: '📦🧾📋📄', deposit: '💸💲💳💰💵🏦🟡💼',
  language: '🌐🌍', guide: 'ℹ⁉❓📖👇⤵🔢🆔👤', support: '💬💁📞',
  warranty: '📝🛠', api: '🔑', referral: '🎁🥳👍🎉⭐',
  channel: '📣📢🔔', refresh: '🔄🔁', home: '🏠',
};

const keys = new Map<string, Key>();
for (const key of Object.keys(groups) as Key[]) {
  for (const emoji of groups[key]) keys.set(emoji, key);
}

// Prefer a matching action over the more general menu icon for these symbols.
const backSymbols = '⬅↩◀🔙👈';
const alternatives: Record<string, string> = {
  '🔁': '🔄', '🔔': '📢📣',
  '🥳': '🎉🏆⭐', '👍': '🏆⭐', '💸': '💵💰', '📝': '📄📋',
  '✅': '✔☑🟢', '❌': '✖🚫🔴', '⌛': '⏳🕒', '⏳': '⌛🕒',
  '🔴': '⚠🚨', '⚠': '🚨❗', '👇': '⬇⤵', '⤵': '⬇👇',
};

export function iconLookup(stickers: Sticker[], configured: Icons) {
  const defaults = matchDefaultPremiumIcons(stickers);
  const exact = new Map<string, string>();
  for (const sticker of stickers) {
    if (sticker.emoji && sticker.custom_emoji_id && /^\d{1,20}$/.test(sticker.custom_emoji_id)) {
      exact.set(sticker.emoji.replace(/\uFE0F/g, ''), sticker.custom_emoji_id);
    }
  }
  const refreshId = configured.refresh ?? defaults.refresh;
  return (emoji: string, action?: Key) => {
    const symbol = emoji.replace(/\uFE0F/g, '');
    // Back can share menu:shop with the catalog. Keep the original arrow if no distinct icon exists.
    if (symbol && backSymbols.includes(symbol)) {
      for (const candidate of symbol + backSymbols) {
        const id = exact.get(candidate);
        if (id && id !== refreshId) return id;
      }
      return undefined;
    }
    const key = action ?? keys.get(symbol);
    if (alternatives[symbol]) {
      for (const candidate of symbol + alternatives[symbol]) {
        const id = exact.get(candidate);
        if (id) return id;
      }
    }
    if (!key) return exact.get(symbol);
    return configured[key] ?? exact.get(symbol) ?? defaults[key];
  };
}

type Lookup = ReturnType<typeof iconLookup>;
const actions: Record<string, Key> = {
  'menu:home': 'home', 'menu:shop': 'shop', 'menu:support': 'support',
  'orders:list': 'orders', 'tickets:help': 'warranty',
  'ord:view': 'orders', 'ord:chk': 'refresh', 'ord:help': 'support',
  'ord:txt': 'orders', 'ticket:open': 'warranty', restock: 'channel', form: 'warranty',
};

// Only decorate standalone emoji. Leave flags, skin tones and joined sequences intact.
const symbolPattern = /(?<![\u200D\p{Emoji_Modifier}])\p{Extended_Pictographic}\uFE0F?(?![\uFE0F\u200D\p{Emoji_Modifier}])/gu;
function buttonIcon(button: InlineKeyboardButton, lookup: Lookup): InlineKeyboardButton {
  const callback = 'callback_data' in button ? button.callback_data : '';
  const inline = button.text.match(/\{\{(\d{1,20})\}\}/);
  const label = button.text.replace(/\{\{\d{1,20}\}\}/g, '').trim();
  const prefix = label.match(/^\p{Extended_Pictographic}\uFE0F?(?![\uFE0F\u200D\p{Emoji_Modifier}])/u)?.[0] ?? '';
  const [group, command] = callback.split(':');
  let action: Key | undefined = actions[group + ':' + command] ?? actions[group];
  if (callback.startsWith('prod:') && !prefix) action = 'shop';
  if (callback.startsWith('qty:') && !prefix) action = 'deposit';
  if (callback.startsWith('language:')) action = 'language';
  if ('url' in button && !prefix) {
    if (button.url.includes('t.me/share/')) action = 'referral';
    else if (button.url.includes('?start=')) action = 'shop';
    else if (button.url.includes('t.me/')) action = 'channel';
  }
  const id = button.icon_custom_emoji_id ?? inline?.[1] ?? lookup(prefix, action);
  const text = callback.startsWith('language:') ? label : label.slice(prefix.length).trimStart();
  return id && text ? { ...button, text, icon_custom_emoji_id: id } : button;
}

type Message = {
  text?: string;
  caption?: string;
  parse_mode?: string;
  entities?: unknown;
  caption_entities?: unknown;
  reply_markup?: { inline_keyboard?: InlineKeyboardButton[][] };
};

export function decorateMessage(message: Message, lookup: Lookup) {
  const result = { ...message };
  const keyboard = message.reply_markup?.inline_keyboard;
  if (keyboard) {
    result.reply_markup = { inline_keyboard: keyboard.map(row => row.map(btn => buttonIcon(btn, lookup))) };
  }
  const field = message.text ? 'text' : 'caption';
  const source = message[field];
  if (!source || message.entities || message.caption_entities) return result;
  if (message.parse_mode === 'HTML') {
    // Keep custom emoji, links' attributes and copyable delivery/payment data unchanged.
    result[field] = source.split(/(<(?:tg-emoji|code|pre)\b[^>]*>[\s\S]*?<\/(?:tg-emoji|code|pre)>|<[^>]+>)/gi)
      .map((part, i) => i % 2 ? part : part.replace(symbolPattern, emoji => {
        const id = lookup(emoji);
        return id ? '<tg-emoji emoji-id="' + id + '">' + emoji + '</tg-emoji>' : emoji;
      })).join('');
  } else if (!message.parse_mode) {
    const entities = [];
    for (const match of source.matchAll(symbolPattern)) {
      const id = lookup(match[0]);
      if (id) entities.push({ type: 'custom_emoji', offset: match.index, length: match[0].length, custom_emoji_id: id });
    }
    if (entities.length) result[field === 'text' ? 'entities' : 'caption_entities'] = entities;
  }
  return result;
}

function plainMessage(message: Message) {
  const result = { ...message };
  const keyboard = message.reply_markup?.inline_keyboard;
  if (keyboard) result.reply_markup = { inline_keyboard: keyboard.map(row => row.map(btn => {
    const copy = { ...btn, text: btn.text.replace(/\{\{\d{1,20}\}\}/g, '').trim() || '✨' };
    delete copy.icon_custom_emoji_id;
    return copy;
  })) };
  if (message.parse_mode === 'HTML') {
    const field = message.text ? 'text' : 'caption';
    if (message[field]) result[field] = message[field].replace(/<\/?tg-emoji\b[^>]*>/gi, '');
  }
  return result;
}

export function premiumIcons(load: () => Promise<Lookup>): Transformer {
  let unsupportedUntil = 0;
  return async (prev, method, payload, signal) => {
    if (!/^(send(Message|Photo|Animation|Document)|editMessage(Text|Caption|Media|ReplyMarkup))$/.test(method)) {
      return prev(method, payload, signal);
    }
    const message = payload as Message;
    const fallback = () => prev(method, { ...payload, ...plainMessage(message) }, signal);
    if (Date.now() < unsupportedUntil) return fallback();
    const lookup = await load();
    const response = await prev(method, { ...payload, ...decorateMessage(message, lookup) }, signal);
    if (response.ok || response.error_code !== 400 ||
        !/icon_custom_emoji_id|custom.?emoji|document_invalid|premium/i.test(response.description)) return response;
    unsupportedUntil = Date.now() + 10 * 60 * 1000;
    return fallback();
  };
}
