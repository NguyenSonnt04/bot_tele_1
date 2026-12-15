import { Bot, Context, GrammyError, InlineKeyboard, InputFile, InputMediaBuilder } from 'grammy';
import QRCode from 'qrcode';
import { renderVietQrCard } from './vietqr-card';
import { localBannerPath } from '../categories/category-banner';
import { communityFields, getShortInviteCode, joinPrompt, qualifyReferral, rememberStart } from './community';
import {
  AccountStatus,
  OrderStatus,
  RestockSubStatus,
  StockMode,
  TicketSenderType,
  TicketStatus,
} from '@prisma/client';
import { BotUiButtonIconKey, BotUiConfig, buildVietQrPayload, categoryHeaderParts, DEFAULT_PREMIUM_BUTTON_ICONS, formatVnd, matchDefaultPremiumIcons, mergeBotUiConfig, productDetailParts, readProductSettings } from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { OrdersService } from '../orders/orders.service';
import { TicketsService } from '../tickets/tickets.service';
import { linkShopCheckout, telegramCheckoutCode } from '../payments/shop-checkout';
import { BinanceCheckoutSnapshot, domesticChannelWhere, formatUsdtAmount, isBinanceReady, paymentSettings, vietQrPaymentDetails } from '../payments/payment-settings';
import { withIcon } from './payment-message';

export interface TelegramBotDeps {
  prisma: PrismaService;
  crypto: CryptoService;
  ordersService: OrdersService;
  ticketsService: TicketsService;
}

const pendingTicketOrderByUser = new Map<string, bigint>();
const pendingQtyProductByUser = new Map<string, { productId: bigint; maxQty: number }>();
const premiumUnsupportedUntilByBot = new Map<string, number>();
const lastUiMessageIdByChat = new Map<string, number>();
let defaultPremiumIconsCache: { expiresAt: number; icons: Partial<Record<BotUiButtonIconKey, string>> } | null = null;

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function isPhotoCallback(ctx: Context) {
  const message = ctx.callbackQuery?.message;
  return Boolean(message && 'photo' in message && message.photo?.length);
}

async function acknowledgeCallback(ctx: Context, options?: Parameters<Context['answerCallbackQuery']>[0]) {
  try {
    await ctx.answerCallbackQuery(options);
  } catch (err) {
    if (!(err instanceof GrammyError && err.error_code === 400
      && /query is too old|query id is invalid/i.test(err.description))) throw err;
  }
}

function stripKeyboardIcons(replyMarkup: InlineKeyboard) {
  return {
    inline_keyboard: replyMarkup.inline_keyboard.map((row) =>
      row.map((btn) => {
        if ('icon_custom_emoji_id' in btn) {
          const copy = { ...btn };
          delete (copy as { icon_custom_emoji_id?: string }).icon_custom_emoji_id;
          return copy;
        }
        return btn;
      }),
    ),
  };
}

function isCustomEmojiError(err: unknown) {
  if (!(err instanceof GrammyError) || err.error_code !== 400) return false;
  return /icon_custom_emoji_id|custom.?emoji|document_invalid|premium/i.test(err.description);
}

async function safeEditOrReply(
  ctx: Context,
  text: string,
  replyMarkup: InlineKeyboard | ((usePremium: boolean) => InlineKeyboard),
  isRefresh = false,
  premiumBotKey?: string,
) {
  const link_preview_options = { is_disabled: true };
  const tryPremium =
    !premiumBotKey || (premiumUnsupportedUntilByBot.get(premiumBotKey) ?? 0) <= Date.now();
  const primaryMarkup =
    typeof replyMarkup === 'function' ? replyMarkup(tryPremium) : replyMarkup;
  const fallbackMarkup = () =>
    typeof replyMarkup === 'function' ? replyMarkup(false) : stripKeyboardIcons(primaryMarkup);

  const markPremiumUnsupported = () => {
    if (premiumBotKey) {
      premiumUnsupportedUntilByBot.set(premiumBotKey, Date.now() + 10 * 60 * 1000);
    }
  };

  const chatKey = ctx.chat?.type === 'private' ? `${ctx.me.id}:${ctx.chat.id}` : null;

  if (ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(text, {
        reply_markup: primaryMarkup,
        parse_mode: 'HTML',
        link_preview_options,
      });
      if (chatKey) lastUiMessageIdByChat.set(chatKey, ctx.callbackQuery.message.message_id);
      await acknowledgeCallback(
        ctx,
        isRefresh ? { text: 'Đã cập nhật mới nhất' } : undefined,
      );
      return;
    } catch (err) {
      if (isCustomEmojiError(err)) {
        markPremiumUnsupported();
        try {
          await ctx.editMessageText(text, {
            reply_markup: fallbackMarkup(),
            parse_mode: 'HTML',
            link_preview_options,
          });
          if (chatKey) lastUiMessageIdByChat.set(chatKey, ctx.callbackQuery.message.message_id);
          await acknowledgeCallback(
            ctx,
            isRefresh ? { text: 'Đã cập nhật mới nhất' } : undefined,
          );
          return;
        } catch {
          // Fall through to reply
        }
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('message is not modified')) {
        if (chatKey) lastUiMessageIdByChat.set(chatKey, ctx.callbackQuery.message.message_id);
        await acknowledgeCallback(ctx, { text: 'Đã cập nhật mới nhất' });
        return;
      }
    }
  }
  const previousTrackedId = chatKey ? lastUiMessageIdByChat.get(chatKey) : undefined;
  const callbackMsgId = ctx.callbackQuery?.message?.message_id;
  let sent;
  try {
    sent = await ctx.reply(text, {
      reply_markup: primaryMarkup,
      parse_mode: 'HTML',
      link_preview_options,
    });
  } catch (err) {
    if (!isCustomEmojiError(err)) throw err;
    markPremiumUnsupported();
    sent = await ctx.reply(text, {
      reply_markup: fallbackMarkup(),
      parse_mode: 'HTML',
      link_preview_options,
    });
  }
  if (chatKey && sent?.message_id) {
    lastUiMessageIdByChat.set(chatKey, sent.message_id);
    if (previousTrackedId && previousTrackedId !== sent.message_id && previousTrackedId !== callbackMsgId && ctx.chat) {
      await ctx.api.deleteMessage(ctx.chat.id, previousTrackedId).catch(() => undefined);
    }
  }
  if (ctx.callbackQuery) {
    if (callbackMsgId && callbackMsgId !== sent?.message_id) {
      await ctx.deleteMessage().catch(() => undefined);
    }
    await acknowledgeCallback(ctx).catch(() => undefined);
  }
}

function requestDeliveryAnswer(ctx: Context, code: string, prompt: string) {
  return ctx.reply('Thông tin nhận hàng ' + code + '\n' + prompt, { reply_markup: { force_reply: true } });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function addCategoryButton(
  kb: InlineKeyboard,
  category: { id: bigint; name: string; iconEmoji: string | null },
  defaultPremiumIconId?: string,
) {
  const rawIcon = category.iconEmoji?.trim() || '';
  const custom = rawIcon.match(/^\{\{(\d{1,20})\}\}$/);
  const isDefaultIcon = !rawIcon || /^[📁📂🛒]\uFE0F?$/u.test(rawIcon);
  if (custom) {
    kb.text(category.name.slice(0, 32), `cat:${category.id}`).icon(custom[1]);
    return;
  }
  if (isDefaultIcon && defaultPremiumIconId) {
    kb.text(category.name.slice(0, 32), `cat:${category.id}`).icon(defaultPremiumIconId);
    return;
  }
  const icon = isDefaultIcon ? '🛒' : rawIcon;
  kb.text(`${icon} ${category.name}`.slice(0, 32), `cat:${category.id}`);
}

function categoryHtml(text: string) {
  return escapeHtml(text).replace(/\{\{(\d{1,20})\}\}/g, '<tg-emoji emoji-id="$1">🛒</tg-emoji>');
}

function richHtml(text: string) {
  return escapeHtml(text).replace(/\{\{(\d{1,20})\}\}/g, '<tg-emoji emoji-id="$1">✨</tg-emoji>');
}

function parseMenuButton(label: string, configuredIconId?: string) {
  const inlineMatch = label.match(/\{\{(\d{1,20})\}\}/);
  const iconId =
    configuredIconId && /^\d{1,20}$/.test(configuredIconId.trim())
      ? configuredIconId.trim()
      : inlineMatch?.[1];
  let clean = label.replace(/\{\{\d{1,20}\}\}/g, '').trim();
  if (iconId) {
    // Strip leading standard emoji so Premium custom emoji replaces it cleanly
    clean = clean.replace(/^(?:\p{Extended_Pictographic}|\uFE0F|\u200D)+\s*/u, '').trim() || clean;
  }
  return { text: (clean || label).slice(0, 62), iconId };
}

function addMenuButton(kb: InlineKeyboard, label: string, callbackData: string, iconId?: string) {
  const parsed = parseMenuButton(label, iconId);
  kb.text(parsed.text, callbackData);
  if (parsed.iconId) kb.icon(parsed.iconId);
}

function addMenuUrlButton(kb: InlineKeyboard, label: string, url: string, iconId?: string) {
  const parsed = parseMenuButton(label, iconId);
  kb.url(parsed.text, url);
  if (parsed.iconId) kb.icon(parsed.iconId);
}

export function createShopBot(
  botId: bigint,
  token: string,
  deps: TelegramBotDeps,
): Bot {
  const bot = new Bot(token, { client: { timeoutSeconds: 90 } });

  const upsertUser = async (ctx: Context) => {
    const from = ctx.from;
    if (!from) return null;
    const tgId = BigInt(from.id);
    return deps.prisma.botUser.upsert({
      where: {
        botId_telegramUserId: {
          botId,
          telegramUserId: tgId,
        },
      },
      update: {
        username: from.username ?? null,
        firstName: from.first_name ?? null,
        lastName: from.last_name ?? null,
        lastSeenAt: new Date(),
        isBlocked: false,
      },
      create: {
        botId,
        telegramUserId: tgId,
        username: from.username ?? null,
        firstName: from.first_name ?? null,
        lastName: from.last_name ?? null,
      },
    });
  };

  const getBotConfig = async (): Promise<BotUiConfig> => {
    const row = await deps.prisma.bot.findUnique({
      where: { id: botId },
      select: { uiConfigJson: true },
    });
    return mergeBotUiConfig(
      row?.uiConfigJson && typeof row.uiConfigJson === 'object'
        ? (row.uiConfigJson as Partial<BotUiConfig>)
        : null,
    );
  };

  const usesEnglish = async (ctx: Context) => {
    const user = ctx.chat?.type === 'private' && ctx.from ? await deps.prisma.botUser.findUnique({
      where: { botId_telegramUserId: { botId, telegramUserId: BigInt(ctx.from.id) } }, select: { menuLanguage: true },
    }) : null;
    return (user?.menuLanguage || ctx.from?.language_code || 'vi').toLowerCase().startsWith('en');
  };

  const formatStockTag = (
    ui: BotUiConfig,
    stockMode: StockMode,
    availableCount: number,
  ) => {
    if (stockMode === StockMode.INFINITE) return ui.stockInfiniteLabel;
    if (stockMode === StockMode.SUPPLIER_API) return 'Kiểm tra hàng';
    if (availableCount > 0) {
      return ui.stockAvailableLabel.replace(
        /\{\{count\}\}/g,
        String(availableCount),
      );
    }
    return ui.stockOutLabel;
  };

  const formatProductBtn = (
    ui: BotUiConfig,
    prod: {
      name: string;
      priceVnd: number | bigint;
      stockMode: StockMode;
      availableCount: number;
    },
    prefix = '',
  ) => {
    const stock = formatStockTag(ui, prod.stockMode, prod.availableCount);
    const rendered = ui.productButtonTemplate
      .replace(/\{\{name\}\}/g, prod.name)
      .replace(/\{\{price\}\}/g, formatVnd(prod.priceVnd, ui.currencyLabel))
      .replace(/\{\{stock\}\}/g, stock);
    return `${prefix ? `${prefix} ` : ''}${rendered}`.trim().slice(0, 62);
  };

  const formatBalance = (amount: bigint, currencyLabel: BotUiConfig['currencyLabel']) => {
    const numeric = Number(amount);
    const value = Number.isFinite(numeric) ? Math.trunc(numeric) : 0;
    return `${value.toLocaleString('en-US')} ${currencyLabel}`;
  };

  // Fetch official Telegram custom emoji icons (cached for 6 hours)
  const getDefaultPremiumIcons = async (): Promise<Partial<Record<BotUiButtonIconKey, string>>> => {
    if (defaultPremiumIconsCache && defaultPremiumIconsCache.expiresAt > Date.now()) {
      return defaultPremiumIconsCache.icons;
    }
    try {
      const stickers = await bot.api.getForumTopicIconStickers();
      const icons = matchDefaultPremiumIcons(stickers);
      if (Object.keys(icons).length > 0) {
        defaultPremiumIconsCache = { expiresAt: Date.now() + 6 * 60 * 60 * 1000, icons };
      }
      return icons;
    } catch {
      return { ...DEFAULT_PREMIUM_BUTTON_ICONS };
    }
  };

  const renderMainMenu = async (ctx: Context, isRefresh = false) => {
    const [ui, botRow, user, english, defaultIcons] = await Promise.all([
      getBotConfig(),
      deps.prisma.bot.findUniqueOrThrow({
        where: { id: botId },
        select: { ...communityFields, name: true },
      }),
      ctx.chat?.type === 'private' ? upsertUser(ctx) : Promise.resolve(null),
      usesEnglish(ctx),
      getDefaultPremiumIcons(),
    ]);

    const isPrivate = ctx.chat?.type === 'private';
    const validCustom = ui.customQuickButtons.filter(
      (b) => b.label.trim() && /^https?:\/\//i.test(b.url.trim()),
    );

    const buildMainKeyboard = (usePremium: boolean) => {
      const kb = new InlineKeyboard();
      const icons: Partial<Record<BotUiButtonIconKey, string>> = usePremium
        ? { ...defaultIcons, ...(ui.buttonIcons ?? {}) }
        : {};

      // Row 1: Mua Hàng | Đơn hàng của tôi
      addMenuButton(kb, english ? '🛒 Shop' : ui.shopBtnLabel, 'menu:shop', icons.shop);
      if (ui.showOrdersBtn) {
        const ordersLabel = english ? '📦 My Orders' : ui.ordersBtnLabel;
        if (isPrivate) addMenuButton(kb, ordersLabel, 'orders:list', icons.orders);
        else addMenuUrlButton(kb, ordersLabel, `https://t.me/${ctx.me.username}?start=shop`, icons.orders);
      }
      kb.row();

      // Row 2: Nạp tiền | Chọn ngôn ngữ/Language
      if (ui.showDepositBtn || (ui.showLanguageBtn && isPrivate)) {
        if (ui.showDepositBtn) {
          const depositLabel = english ? '💳 Deposit' : ui.depositBtnLabel;
          if (isPrivate) addMenuButton(kb, depositLabel, 'menu:deposit', icons.deposit);
          else addMenuUrlButton(kb, depositLabel, `https://t.me/${ctx.me.username}?start=deposit`, icons.deposit);
        }
        if (ui.showLanguageBtn && isPrivate) {
          addMenuButton(kb, ui.languageBtnLabel, 'menu:language', icons.language);
        }
        kb.row();
      }

      // Row 3: Hướng dẫn | Hỗ trợ
      if (ui.showGuideBtn || ui.showSupportBtn) {
        if (ui.showGuideBtn) addMenuButton(kb, english ? '⁉️ Guide' : ui.guideBtnLabel, 'menu:guide', icons.guide);
        if (ui.showSupportBtn) addMenuButton(kb, english ? '💁 Support' : ui.supportBtnLabel, 'menu:support', icons.support);
        kb.row();
      }

      // Row 4: Báo lỗi & Bảo hành | API
      if (ui.showWarrantyBtn || ui.showApiBtn) {
        if (ui.showWarrantyBtn) {
          const warrantyLabel = english ? '📝 Report & Warranty' : ui.warrantyBtnLabel;
          if (isPrivate) addMenuButton(kb, warrantyLabel, 'tickets:help', icons.warranty);
          else addMenuUrlButton(kb, warrantyLabel, `https://t.me/${ctx.me.username}?start=shop`, icons.warranty);
        }
        if (ui.showApiBtn) addMenuButton(kb, ui.apiBtnLabel, 'menu:api', icons.api);
        kb.row();
      }

      // Row 5 (full width): Giới thiệu - Đổi thưởng
      if (ui.showReferralBtn) {
        const referralLabel = english ? '🎁 Referral & Rewards' : ui.referralBtnLabel;
        if (isPrivate) addMenuButton(kb, referralLabel, 'referral:share', icons.referral);
        else addMenuUrlButton(kb, referralLabel, `https://t.me/${ctx.me.username}?start=invite`, icons.referral);
        kb.row();
      }

      // Custom quick URL buttons (2 per row)
      for (const row of chunkArray(validCustom, 2)) {
        for (const btn of row) {
          addMenuUrlButton(
            kb,
            btn.label.trim().slice(0, 32),
            btn.url.trim(),
            usePremium ? btn.iconEmojiId : undefined,
          );
        }
        kb.row();
      }

      return kb;
    };

    const renderChannelNotice = (template: string, channelUrl: string, existingBody: string) => {
      const trimmed = template.trim();
      if (!trimmed) return '';
      const channelDisplay = channelUrl ? channelUrl.replace(/^https?:\/\//i, '') : '';
      if (trimmed.includes('{{channelUrl}}')) {
        if (!channelDisplay) return '';
        if (existingBody.includes(channelDisplay) || existingBody.includes(channelUrl)) return '';
        return trimmed.replace(/\{\{channelUrl\}\}/g, channelDisplay);
      }
      if (existingBody.includes(trimmed)) return '';
      return trimmed;
    };

    const title = ui.shopName || botRow.name;
    const channelDisplay = botRow.channelUrl ? botRow.channelUrl.replace(/^https?:\/\//i, '') : '';
    const welcome = (english && ui.welcomeMessageEn ? ui.welcomeMessageEn : ui.welcomeMessage)
      .replace(/\{\{channelUrl\}\}/g, channelDisplay);
    const sections: string[] = [];
    if (title) sections.push(`<b>${escapeHtml(title)}</b>`);
    sections.push(richHtml(welcome));

    const notice = renderChannelNotice(ui.channelNotice, botRow.channelUrl, welcome);
    if (notice) sections.push(richHtml(notice));

    if (ui.showBalanceOnMain && user) {
      const balanceText = escapeHtml(formatBalance(user.pointsBalance, ui.currencyLabel));
      sections.push(
        english
          ? `=====================\n💲 Current balance: <b>${balanceText}</b>`
          : `=====================\n💲 Số dư hiện tại: <b>${balanceText}</b>`,
      );
    }

    await safeEditOrReply(ctx, sections.join('\n\n'), buildMainKeyboard, isRefresh, String(botId));
  };

  const renderShopMenu = async (ctx: Context, isRefresh = false) => {
    const [ui, botRow, categories, featured, english, defaultIcons] = await Promise.all([
      getBotConfig(),
      deps.prisma.bot.findUnique({ where: { id: botId }, select: { channelUrl: true } }),
      deps.prisma.category.findMany({
        where: { botId, parentId: null, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      deps.prisma.product.findMany({
        where: {
          botId, isActive: true, isArchived: false,
          OR: [{ categoryId: null }, { isFeatured: true, category: { isActive: true } }],
        },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      usesEnglish(ctx),
      getDefaultPremiumIcons(),
    ]);

    const visibleFeatured = featured.filter((prod) => {
      if (prod.categoryId !== null && !ui.showFeaturedOnMain) return false;
      if (ui.hideOutOfStock && prod.stockMode === StockMode.ACCOUNT_POOL && prod.availableCount <= 0) return false;
      return true;
    });

    const buildShopKeyboard = (usePremium: boolean) => {
      const kb = new InlineKeyboard();
      const icons: Partial<Record<BotUiButtonIconKey, string>> = usePremium
        ? { ...defaultIcons, ...(ui.buttonIcons ?? {}) }
        : {};

      for (const row of chunkArray(categories, ui.mainMenuColumns)) {
        for (const cat of row) {
          addCategoryButton(kb, cat, icons.shop);
        }
        kb.row();
      }

      for (const prod of visibleFeatured) {
        const settings = readProductSettings(prod.settingsJson);
        const rawEmoji = settings.emoji?.trim() || '';
        const customEmoji = rawEmoji.match(/^\{\{(\d{1,20})\}\}$/)?.[1];
        const baseLabel = formatProductBtn(ui, prod, prod.isFeatured ? ui.featuredPrefix : '');
        if (usePremium && (customEmoji || (!rawEmoji && icons.shop))) {
          kb.text(baseLabel, `prod:${prod.id}`).icon(customEmoji || icons.shop!).row();
        } else {
          const prefixEmoji = customEmoji ? '🛍️' : rawEmoji || '🛍️';
          const label = baseLabel.startsWith(prefixEmoji) ? baseLabel : `${prefixEmoji} ${baseLabel}`.slice(0, 62);
          kb.text(label, `prod:${prod.id}`).row();
        }
      }

      if (ui.showRefreshBtn) addMenuButton(kb, withIcon('🔄', ui.refreshBtnLabel), 'menu:shop:refresh', icons.refresh);
      addMenuButton(kb, withIcon('🏠', ui.homeBtnLabel), 'menu:home', icons.home);
      return kb;
    };

    const empty = categories.length === 0 && visibleFeatured.length === 0;
    const channelUrl = botRow?.channelUrl ?? '';
    const channelDisplay = channelUrl ? channelUrl.replace(/^https?:\/\//i, '') : '';
    const rawHeader = ui.shopCatalogMessage.replace(/\{\{channelUrl\}\}/g, channelDisplay);
    const sections = [richHtml(rawHeader)];
    const noticeTemplate = ui.channelNotice.trim();
    if (noticeTemplate) {
      const renderedNotice = noticeTemplate.includes('{{channelUrl}}')
        ? (channelDisplay && !rawHeader.includes(channelDisplay) && !rawHeader.includes(channelUrl)
            ? noticeTemplate.replace(/\{\{channelUrl\}\}/g, channelDisplay)
            : '')
        : (!rawHeader.includes(noticeTemplate) ? noticeTemplate : '');
      if (renderedNotice) sections.push(richHtml(renderedNotice));
    }
    if (empty) {
      sections.push(
        english ? 'No products are currently available.' : 'Hiện chưa có sản phẩm nào đang mở bán.',
      );
    }
    await safeEditOrReply(ctx, sections.join('\n\n'), buildShopKeyboard, isRefresh, String(botId));
  };

  const renderDeposit = async (ctx: Context) => {
    const user = await upsertUser(ctx);
    if (!user || !ctx.from) return;
    const [ui, botRow, channel, english] = await Promise.all([
      getBotConfig(),
      deps.prisma.bot.findUnique({ where: { id: botId }, select: { paymentSettingsJson: true } }),
      deps.prisma.paymentChannel.findFirst({
        where: { botId, ...domesticChannelWhere(), isActive: true },
        orderBy: { id: 'desc' },
        select: { bankCode: true, accountNumber: true, accountHolder: true },
      }),
      usesEnglish(ctx),
    ]);

    const payConfig = paymentSettings(botRow?.paymentSettingsJson ?? null, 10);
    const binanceReady = isBinanceReady(payConfig);
    const balance = escapeHtml(formatBalance(user.pointsBalance, ui.currencyLabel));
    const memo = `NAP ${ctx.from.id}`;

    const lines = [
      english ? '💳 <b>Deposit Balance</b>' : '💳 <b>Nạp tiền vào tài khoản</b>',
      '',
      english ? `💲 Current balance: <b>${balance}</b>` : `💲 Số dư hiện tại: <b>${balance}</b>`,
    ];

    if (channel) {
      lines.push(
        '',
        english ? '🏦 <b>Bank Transfer:</b>' : '🏦 <b>Chuyển khoản ngân hàng:</b>',
        `${english ? 'Bank' : 'Ngân hàng'}: <b>${escapeHtml(channel.bankCode)}</b>`,
        `${english ? 'Account' : 'Số tài khoản'}: <code>${escapeHtml(channel.accountNumber)}</code>`,
        `${english ? 'Holder' : 'Chủ tài khoản'}: ${escapeHtml(channel.accountHolder)}`,
        `${english ? 'Memo' : 'Nội dung CK'}: <code>${escapeHtml(memo)}</code>`,
      );
    }

    if (binanceReady) {
      lines.push('', '🟡 <b>Binance / USDT:</b>');
      if (payConfig.binancePayId) lines.push(`🆔 Binance Pay ID: <code>${escapeHtml(payConfig.binancePayId)}</code>`);
      if (payConfig.binanceAccountName) lines.push(`${english ? 'Account' : 'Tên tài khoản'}: ${escapeHtml(payConfig.binanceAccountName)}`);
      if (payConfig.binanceWalletAddress) {
        lines.push(`💼 ${english ? 'Wallet' : 'Địa chỉ ví'} (${escapeHtml(payConfig.binanceNetwork)}): <code>${escapeHtml(payConfig.binanceWalletAddress)}</code>`);
      }
      lines.push(`${english ? 'Note' : 'Ghi chú'}: <code>${escapeHtml(memo)}</code>`);
    }

    if (!channel && !binanceReady) {
      lines.push('', escapeHtml(ui.supportContact));
    } else {
      lines.push(
        '',
        english
          ? 'ℹ️ After transferring, please contact Support if your balance is not updated automatically.'
          : 'ℹ️ Sau khi chuyển khoản, vui lòng liên hệ Hỗ trợ nếu số dư chưa tự động cập nhật.',
      );
    }

    const kb = new InlineKeyboard()
      .text(english ? '💁 Support' : ui.supportBtnLabel, 'menu:support')
      .text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await safeEditOrReply(ctx, lines.join('\n'), kb);
  };

  const renderCategory = async (ctx: Context, categoryId: bigint) => {
    const [ui, category] = await Promise.all([
      getBotConfig(),
      deps.prisma.category.findFirst({
        where: { id: categoryId, botId, isActive: true },
      }),
    ]);
    if (!category) {
      await acknowledgeCallback(ctx, {
        text: 'Danh mục hiện tạm ngưng',
        show_alert: true,
      });
      return renderMainMenu(ctx, true);
    }

    const [subCategories, rawProducts, defaultIcons] = await Promise.all([
      deps.prisma.category.findMany({
        where: { botId, parentId: category.id, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      deps.prisma.product.findMany({
        where: {
          botId,
          categoryId: category.id,
          isActive: true,
          isArchived: false,
        },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      getDefaultPremiumIcons(),
    ]);

    const products = ui.hideOutOfStock
      ? rawProducts.filter(
          (p) => p.stockMode !== StockMode.ACCOUNT_POOL || p.availableCount > 0,
        )
      : rawProducts;

    const buildCategoryKeyboard = (usePremium: boolean) => {
      const kb = new InlineKeyboard();
      const icons: Partial<Record<BotUiButtonIconKey, string>> = usePremium
        ? { ...defaultIcons, ...(ui.buttonIcons ?? {}) }
        : {};

      for (const row of chunkArray(subCategories, ui.subCategoryColumns)) {
        for (const sub of row) {
          addCategoryButton(kb, sub, icons.shop);
        }
        kb.row();
      }

      for (const prod of products) {
        const settings = readProductSettings(prod.settingsJson);
        const rawEmoji = settings.emoji?.trim() || '';
        const customEmoji = rawEmoji.match(/^\{\{(\d{1,20})\}\}$/)?.[1];
        const baseLabel = formatProductBtn(ui, prod);
        if (usePremium && (customEmoji || (!rawEmoji && icons.shop))) {
          kb.text(baseLabel, `prod:${prod.id}`).icon(customEmoji || icons.shop!).row();
        } else {
          const prefixEmoji = customEmoji ? '🛍️' : rawEmoji || '🛍️';
          const label = baseLabel.startsWith(prefixEmoji) ? baseLabel : `${prefixEmoji} ${baseLabel}`.slice(0, 62);
          kb.text(label, `prod:${prod.id}`).row();
        }
      }

      if (category.parentId) {
        kb.text(ui.backCategoryLabel, `cat:${category.parentId}`);
      } else {
        kb.text(ui.backCategoryLabel, 'menu:shop');
      }
      if (ui.showRefreshBtn) addMenuButton(kb, withIcon('🔄', ui.refreshBtnLabel), `cat:${category.id}`, icons.refresh);
      addMenuButton(kb, withIcon('🏠', ui.homeBtnLabel), 'menu:home', icons.home);
      return kb;
    };

    const tryPremium = (premiumUnsupportedUntilByBot.get(String(botId)) ?? 0) <= Date.now();
    const kb = buildCategoryKeyboard(tryPremium);

    const headerRendered = categoryHeaderParts(ui.categoryHeaderTemplate, category.name, category.iconEmoji)
      .map(part => part.bold ? `<b>${categoryHtml(part.text)}</b>` : categoryHtml(part.text)).join('');
    const description = await usesEnglish(ctx)
      ? category.descriptionEn || category.description
      : category.description || category.descriptionEn;
    const bodyText = [
      headerRendered,
      description && categoryHtml(description),
      !products.length && !subCategories.length && escapeHtml(ui.emptyCategoryText),
    ].filter(Boolean).join('\n\n');
    if (category.imageUrl) {
      const local = localBannerPath(category.imageUrl);
      const media = local ? new InputFile(local) : category.imageUrl;
      const shortCaption = bodyText.length <= 1024;
      const options = shortCaption ? { caption: bodyText, parse_mode: 'HTML' as const, reply_markup: kb } : {};
      const chatKey = ctx.chat?.type === 'private' ? `${ctx.me.id}:${ctx.chat.id}` : null;
      const previousTrackedId = chatKey ? lastUiMessageIdByChat.get(chatKey) : undefined;
      const callbackMsgId = ctx.callbackQuery?.message?.message_id;
      let sentMedia;
      try {
        sentMedia = /\.gif(?:$|[?#])/i.test(category.imageUrl)
          ? await ctx.replyWithAnimation(media, options)
          : await ctx.replyWithPhoto(media, options);
      } catch (err) {
        if (!(err instanceof GrammyError && err.error_code === 400) && (err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
        return safeEditOrReply(ctx, bodyText, buildCategoryKeyboard, false, String(botId));
      }
      const sentText = !shortCaption
        ? await ctx.reply(bodyText, { parse_mode: 'HTML', reply_markup: kb })
        : null;
      const activeId = sentText?.message_id ?? sentMedia?.message_id;
      if (chatKey && activeId) {
        lastUiMessageIdByChat.set(chatKey, activeId);
        if (previousTrackedId && previousTrackedId !== activeId && previousTrackedId !== callbackMsgId && ctx.chat) {
          await ctx.api.deleteMessage(ctx.chat.id, previousTrackedId).catch(() => undefined);
        }
      }
      if (ctx.callbackQuery) {
        await acknowledgeCallback(ctx).catch(() => undefined);
        await ctx.deleteMessage().catch(() => undefined);
      }
      return;
    }
    await safeEditOrReply(ctx, bodyText, buildCategoryKeyboard, false, String(botId));
  };

  const getCheckoutChannel = () => deps.prisma.paymentChannel.findFirst({
    where: { botId, ...domesticChannelWhere(), isActive: true },
    orderBy: { id: 'desc' },
    select: { id: true, bot: { select: { paymentSettingsJson: true } } },
  });

  const renderProduct = async (ctx: Context, productId: bigint, chooseQuantity = false) => {
    const [ui, prod, channel] = await Promise.all([
      getBotConfig(),
      deps.prisma.product.findFirst({
        where: { id: productId, botId, isActive: true, isArchived: false },
        include: { category: { select: { isActive: true } } },
      }),
      getCheckoutChannel(),
    ]);

    if (!prod) {
      await ctx.reply('Sản phẩm hiện tạm ngưng giao dịch.');
      return renderMainMenu(ctx, true);
    }

    const isSupplier = prod.stockMode === StockMode.SUPPLIER_API;
    const available = isSupplier
      ? await deps.ordersService.availableFromSupplier(prod, prod.maxQuantityPerOrder).catch(() => 0)
      : prod.availableCount;
    const isOutOfStock = prod.stockMode !== StockMode.INFINITE && available <= 0;
    const stockText =
      prod.stockMode === StockMode.INFINITE
        ? 'Còn ∞ (giao ngay)'
        : isOutOfStock
          ? isSupplier ? 'Tạm chưa đặt được' : 'Hết hàng (0)'
          : isSupplier ? `Có thể đặt tối đa ${available}` : `Còn ${available}`;
    const warrantyText = prod.warrantyCode
      ? `${prod.warrantyCode} (${prod.warrantyHours}h)`
      : prod.warrantyHours > 0
        ? `${prod.warrantyHours} giờ`
        : 'Bao đăng nhập lần đầu';

    const botPaySettings = await deps.prisma.bot.findUnique({
      where: { id: botId }, select: { paymentSettingsJson: true },
    });
    const payConfig = paymentSettings(botPaySettings?.paymentSettingsJson ?? null, 10);
    const hasAnyPayment = payConfig.walletEnabled || isBinanceReady(payConfig) || (payConfig.vietQrEnabled && Boolean(channel));

    const kb = new InlineKeyboard();
    const checkoutNotice = !hasAnyPayment
      ? 'Thanh toán hiện đang tạm dừng.'
      : channel && (prod.priceVnd <= 0n || prod.category?.isActive === false)
        ? 'Sản phẩm hiện chưa mở bán.' : '';
    const canBuy = !isOutOfStock && !checkoutNotice;
    if (canBuy && chooseQuantity && ctx.chat?.type !== 'private') {
      kb.url('Mở chat riêng để đặt hàng', `https://t.me/${ctx.me.username}?start=product_${prod.id}`);
      return safeEditOrReply(ctx, `<b>${escapeHtml(prod.name)}</b>`, kb);
    }
    const settings = readProductSettings(prod.settingsJson);
    let sold = settings.displaySold ?? prod.soldCount;
    if (settings.displaySold === null && prod.stockMode === StockMode.INFINITE && (chooseQuantity || ui.productDetailTemplate.includes('{{sold}}'))) {
      const delivered = await deps.prisma.order.aggregate({
        where: { botId, productId, status: OrderStatus.DELIVERED }, _sum: { quantity: true },
      });
      sold = delivered._sum.quantity ?? 0;
    }

    if (canBuy && chooseQuantity) {
      const maxQty =
        prod.stockMode === StockMode.INFINITE
          ? prod.maxQuantityPerOrder
          : Math.min(available, prod.maxQuantityPerOrder);
      if (ctx.from) pendingQtyProductByUser.set(`${botId}:${ctx.from.id}`, { productId: prod.id, maxQty });
      kb.text('❌ Huỷ', `prod:${prod.id}`);
      const remaining = prod.stockMode === StockMode.INFINITE ? '∞' : `${available.toLocaleString('vi-VN')} sản phẩm`;
      const lines = [
        `<b>${escapeHtml(prod.name)}</b>`,
        '',
        `💸 Giá: ${escapeHtml(formatVnd(prod.priceVnd, ui.currencyLabel))}`,
        '',
        `📦 Còn lại: ${remaining}`,
        `👍 Đã bán: ${sold.toLocaleString('vi-VN')} sản phẩm`,
        '',
        `🛍️ <b>Nhập số lượng bạn muốn mua</b> (Tối đa: ${maxQty.toLocaleString('vi-VN')})`,
      ];
      return safeEditOrReply(ctx, lines.join('\n'), kb);
    }

    const parts = productDetailParts(ui.productDetailTemplate, {
      emoji: settings.emoji || '🛍️', name: prod.name, description: prod.description ?? '',
      price: formatVnd(prod.priceVnd, ui.currencyLabel), stock: stockText, warranty: warrantyText,
      remaining: prod.stockMode === StockMode.INFINITE ? '∞' : `${available.toLocaleString('vi-VN')} sản phẩm`,
      sold: sold.toLocaleString('vi-VN'),
    });
    const html = parts.map(part => {
      const text = escapeHtml(part.text).replace(/\{\{(\d{1,20})\}\}/g, '<tg-emoji emoji-id="$1">🛍️</tg-emoji>');
      return part.bold ? `<b>${text}</b>` : text;
    }).join('');

    const buyLabel = ui.buyButtonPrefix === 'Mua' ? '💳 Mua ngay' : ui.buyButtonPrefix || '💳 Mua ngay';
    if (isOutOfStock && isSupplier) kb.text('Kiểm tra lại', `prod:${prod.id}`).row();
    else if (isOutOfStock) kb.text(ui.restockButtonLabel, `restock:${prod.id}`).row();
    else if (canBuy) kb.text(buyLabel, `qty:${prod.id}`).row();
    if (prod.categoryId !== null) kb.text(ui.backCategoryLabel === 'Quay lại' ? '⬅️ Quay lại' : ui.backCategoryLabel, `cat:${prod.categoryId}`);
    kb.text(ui.homeBtnLabel === 'Menu chính' ? '🏠 Menu chính' : ui.homeBtnLabel, 'menu:home');
    await safeEditOrReply(ctx, [html, checkoutNotice].filter(Boolean).join('\n\n'), kb);
  };

  const shareInvitation = async (ctx: Context) => {
    const [settings, ui, english] = await Promise.all([
      deps.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: communityFields }),
      getBotConfig(),
      usesEnglish(ctx),
    ]);
    if (!settings.enableReferrals) {
      return safeEditOrReply(
        ctx,
        english
          ? '🎁 <b>Referral & Rewards</b>\n\nThe referral program is currently being updated. Please check back later!'
          : '🎁 <b>Giới thiệu - Đổi thưởng</b>\n\nChương trình giới thiệu - đổi thưởng hiện đang được cập nhật. Vui lòng quay lại sau!',
        new InlineKeyboard().text(withIcon('🏠', ui.homeBtnLabel), 'menu:home'),
      );
    }
    const user = await upsertUser(ctx);
    if (!user) return;
    const products = await deps.prisma.product.findMany({ where: {
      botId, isActive: true, isArchived: false,
      id: { in: [settings.inviterProductId!, settings.newcomerProductId!] },
    } });
    const inviter = products.find(p => p.id === settings.inviterProductId);
    const newcomer = products.find(p => p.id === settings.newcomerProductId);
    if (!inviter || !newcomer) return safeEditOrReply(ctx, 'Shop đang cập nhật quà mời bạn.', new InlineKeyboard().text(withIcon('🏠', ui.homeBtnLabel), 'menu:home'));
    const code = await getShortInviteCode(deps.prisma, user);
    const link = `https://t.me/${ctx.me.username}?start=ref_${code}`;
    const message = `🎁 Mời bạn nhận quà\n\nBạn nhận: ${settings.inviterQuantity} × ${escapeHtml(inviter.name)}\nBạn mới nhận: ${settings.newcomerQuantity} × ${escapeHtml(newcomer.name)}\n\nLink mời của bạn:\n${link}`;
    await safeEditOrReply(ctx, message, new InlineKeyboard().url('Chia sẻ link mời', 'https://t.me/share/url?url=' + encodeURIComponent(link)).row().text(withIcon('🏠', ui.homeBtnLabel), 'menu:home'));
  };

  const enter = async (ctx: Context) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    await deps.prisma.botUser.update({ where: { id: user.id }, data: { needsStart: false, pendingTarget: null } });
    if (await qualifyReferral(deps.prisma, botId, user.id)) await ctx.reply('🎁 Đã ghi nhận lượt mời. Shop sẽ gửi quà cho hai bạn khi kho có đủ hàng.');
    if (user.pendingTarget?.startsWith('product_')) return renderProduct(ctx, BigInt(user.pendingTarget.slice(8)));
    if (user.pendingTarget === 'invite') return shareInvitation(ctx);
    if (user.pendingTarget === 'deposit') return renderDeposit(ctx);
    return renderMainMenu(ctx);
  };

  bot.on('message', async (ctx, next) => {
    const msg = ctx.message;
    const threadId = msg.forum_topic_created ? msg.message_id : msg.is_topic_message && msg.message_thread_id;
    if (ctx.chat.type === 'supergroup' && ctx.chat.is_forum && threadId && threadId > 1) {
      const key = { botId, chatId: String(ctx.chat.id), threadId };
      const name = msg.forum_topic_edited?.name || msg.forum_topic_created?.name;
      const originalName = msg.reply_to_message?.message_id === threadId ? msg.reply_to_message.forum_topic_created?.name : undefined;
      // A reply can reference the creation message long after the topic was renamed.
      await deps.prisma.$executeRaw`INSERT INTO telegram_forum_topics (bot_id, chat_id, thread_id, name)
        VALUES (${key.botId}, ${key.chatId}, ${threadId}, ${name || originalName || null})
        ON CONFLICT (bot_id, chat_id, thread_id) DO UPDATE SET name = EXCLUDED.name
        WHERE EXCLUDED.name IS NOT NULL AND (telegram_forum_topics.name IS NULL OR ${!!name})
          AND telegram_forum_topics.name IS DISTINCT FROM EXCLUDED.name`;
    }
    return next();
  });

  bot.command('chat_id', ctx => {
    const thread = ctx.chat.type === 'supergroup' && ctx.chat.is_forum && ctx.msg.is_topic_message && ctx.msg.message_thread_id;
    const detail = thread && thread !== 1 ? '\nThread ID: ' + thread : '';
    return ctx.reply('Chat ID: ' + ctx.chat.id + detail);
  });

  bot.command('start', async (ctx, next) => {
    if (ctx.chat.type !== 'private' || !ctx.match.startsWith('web_')) return next();
    const code = ctx.match.slice(4);
    const user = telegramCheckoutCode.test(code) ? await upsertUser(ctx) : null;
    const linked = user && await linkShopCheckout(deps.prisma, botId, user.id, code);
    await ctx.reply(linked
      ? 'Đã xác nhận tài khoản nhận hàng. Bạn có thể quay lại trình duyệt.'
      : 'Liên kết đã hết hạn hoặc đã được dùng. Hãy kiểm tra lại trên trình duyệt.');
  });

  bot.use(async (ctx, next) => {
    if (!ctx.from) return next();
    const action = ctx.callbackQuery?.data;
    if (ctx.chat?.type !== 'private' && action && /^(?:buy:|pay:|orders:|ord:|form:|ticket:|tickets:)/.test(action)) {
      return acknowledgeCallback(ctx, { text: 'Mở chat riêng với bot để đặt hàng hoặc xem đơn.', show_alert: true });
    }
    const settings = await deps.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: communityFields });
    const start = ctx.hasCommand('start');
    if (ctx.chat?.type !== 'private') {
      if (ctx.chat?.type === 'channel') return;
      if (settings.requireMembership) {
        if (start) await ctx.reply('Mở chat riêng với bot để xác nhận thành viên.', {
          reply_markup: new InlineKeyboard().url('Mở bot', `https://t.me/${ctx.me.username}?start=shop`),
        });
        return;
      }
      if (!start) return next();
      await upsertUser(ctx);
      return renderMainMenu(ctx);
    }
    const user = start
      ? await rememberStart(deps.prisma, botId, ctx, String(ctx.match ?? ''), settings)
      : settings.requireMembership ? await upsertUser(ctx) : null;
    if (settings.requireMembership && user) {
      const confirming = action === 'channel:check';
      if (!await joinPrompt(ctx, settings)) {
        if (!user.needsStart) await deps.prisma.botUser.update({ where: { id: user.id }, data: { needsStart: true } });
        return;
      }
      if (confirming) {
        await ctx.reply('✅ Bạn đã tham gia kênh.');
        return enter(ctx);
      }
      if (user.needsStart) return enter(ctx);
    }
    if (start || action === 'channel:check' || action === 'channel:begin') return enter(ctx);
    return next();
  });

  bot.callbackQuery(/^language:(vi|en)$/, async ctx => {
    if (ctx.chat?.type !== 'private') return acknowledgeCallback(ctx);
    const user = await upsertUser(ctx);
    if (user) await deps.prisma.botUser.update({ where: { id: user.id }, data: { menuLanguage: ctx.match[1] } });
    return renderMainMenu(ctx);
  });

  bot.callbackQuery('referral:share', shareInvitation);

  const clearPendingQty = (ctx: Context) => {
    if (ctx.from) pendingQtyProductByUser.delete(`${botId}:${ctx.from.id}`);
  };

  bot.callbackQuery('menu:home', async (ctx) => {
    clearPendingQty(ctx);
    await upsertUser(ctx);
    await renderMainMenu(ctx, false);
  });

  bot.callbackQuery('menu:refresh', async (ctx) => {
    clearPendingQty(ctx);
    await upsertUser(ctx);
    await renderMainMenu(ctx, true);
  });

  bot.callbackQuery('menu:shop', async (ctx) => {
    clearPendingQty(ctx);
    await upsertUser(ctx);
    await renderShopMenu(ctx, false);
  });

  bot.callbackQuery('menu:shop:refresh', async (ctx) => {
    clearPendingQty(ctx);
    await upsertUser(ctx);
    await renderShopMenu(ctx, true);
  });

  bot.callbackQuery('menu:deposit', async (ctx) => {
    clearPendingQty(ctx);
    if (ctx.chat?.type !== 'private') {
      return acknowledgeCallback(ctx, { text: 'Mở chat riêng với bot để nạp tiền.', show_alert: true });
    }
    await renderDeposit(ctx);
  });

  bot.callbackQuery('menu:language', async (ctx) => {
    clearPendingQty(ctx);
    if (ctx.chat?.type !== 'private') return acknowledgeCallback(ctx);
    const [ui, english] = await Promise.all([getBotConfig(), usesEnglish(ctx)]);
    const kb = new InlineKeyboard()
      .text(english ? '🇻🇳 Tiếng Việt' : '✅ 🇻🇳 Tiếng Việt', 'language:vi')
      .text(english ? '✅ 🇬🇧 English' : '🇬🇧 English', 'language:en')
      .row()
      .text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await safeEditOrReply(
      ctx,
      '🌐 <b>Chọn ngôn ngữ / Choose Language</b>\n\nVui lòng chọn ngôn ngữ hiển thị bên dưới:',
      kb,
    );
  });

  bot.callbackQuery('menu:guide', async (ctx) => {
    clearPendingQty(ctx);
    const [ui, english] = await Promise.all([getBotConfig(), usesEnglish(ctx)]);
    const kb = new InlineKeyboard()
      .text(english ? '🛒 Shop' : ui.shopBtnLabel, 'menu:shop')
      .text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await safeEditOrReply(
      ctx,
      `<b>${english ? '⁉️ Shopping Guide' : '⁉️ Hướng dẫn sử dụng'}</b>\n\n${escapeHtml(ui.guideMessage)}`,
      kb,
    );
  });

  bot.callbackQuery('menu:support', async (ctx) => {
    clearPendingQty(ctx);
    const [ui, botRow, english] = await Promise.all([
      getBotConfig(),
      deps.prisma.bot.findUnique({ where: { id: botId }, select: { channelUrl: true } }),
      usesEnglish(ctx),
    ]);
    const kb = new InlineKeyboard();
    if (ctx.chat?.type === 'private') {
      kb.text(english ? '📝 Report & Warranty' : ui.warrantyBtnLabel, 'tickets:help');
    }
    if (botRow?.channelUrl) {
      kb.url(ui.channelBtnLabel, botRow.channelUrl);
    }
    kb.row().text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await safeEditOrReply(
      ctx,
      `<b>${english ? '💁 Customer Support' : '💁 Hỗ trợ khách hàng'}</b>\n\n${escapeHtml(ui.supportContact)}`,
      kb,
    );
  });

  bot.callbackQuery('menu:api', async (ctx) => {
    clearPendingQty(ctx);
    const [ui, english] = await Promise.all([getBotConfig(), usesEnglish(ctx)]);
    const kb = new InlineKeyboard()
      .text(english ? '💁 Support' : ui.supportBtnLabel, 'menu:support')
      .text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await safeEditOrReply(
      ctx,
      `<b>🔑 API</b>\n\n${escapeHtml(ui.apiMessage)}`,
      kb,
    );
  });

  bot.callbackQuery(/^cat:(\d+)(?::(\d+))?$/, async (ctx) => {
    clearPendingQty(ctx);
    await upsertUser(ctx);
    await renderCategory(ctx, BigInt(ctx.match[1]));
  });

  bot.callbackQuery(/^prod:(\d+)$/, async (ctx) => {
    clearPendingQty(ctx);
    await upsertUser(ctx);
    await renderProduct(ctx, BigInt(ctx.match[1]));
  });

  bot.callbackQuery(/^qty:(\d+)$/, async (ctx) => {
    await renderProduct(ctx, BigInt(ctx.match[1]), true);
  });

  bot.callbackQuery(/^restock:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const productId = BigInt(ctx.match[1]);

    await deps.prisma.restockSubscription.upsert({
      where: { productId_botUserId: { productId, botUserId: user.id } },
      update: { status: RestockSubStatus.WAITING, notifiedAt: null },
      create: {
        botId,
        productId,
        botUserId: user.id,
        status: RestockSubStatus.WAITING,
      },
    });

    await acknowledgeCallback(ctx, {
      text: 'Đã đăng ký. Bot sẽ nhắn ngay khi có hàng về.',
      show_alert: true,
    });
  });

  async function renderPaymentMethods(
    ctx: Context,
    user: { id: bigint; pointsBalance: bigint },
    productId: bigint,
    quantity: number,
  ) {
    clearPendingQty(ctx);
    const [ui, prod, botRow, channel] = await Promise.all([
      getBotConfig(),
      deps.prisma.product.findFirst({
        where: { id: productId, botId, isActive: true, isArchived: false },
        include: { category: { select: { isActive: true } } },
      }),
      deps.prisma.bot.findUnique({ where: { id: botId }, select: { paymentSettingsJson: true } }),
      getCheckoutChannel(),
    ]);
    if (!prod || (channel && prod.category?.isActive === false)) {
      if (ctx.callbackQuery) return acknowledgeCallback(ctx, { text: 'Sản phẩm không còn tồn tại.', show_alert: true });
      return ctx.reply('Sản phẩm hiện tạm ngưng giao dịch hoặc không tồn tại.');
    }
    const isSupplier = prod.stockMode === StockMode.SUPPLIER_API;
    const available = isSupplier
      ? await deps.ordersService.availableFromSupplier(prod, prod.maxQuantityPerOrder).catch(() => 0)
      : prod.availableCount;
    const maxQty = prod.stockMode === StockMode.INFINITE
      ? prod.maxQuantityPerOrder
      : Math.min(available, prod.maxQuantityPerOrder);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > maxQty) {
      const msg = maxQty > 0
        ? `Số lượng hợp lệ từ 1 đến ${maxQty}. Vui lòng chọn lại.`
        : 'Sản phẩm hiện đã hết hàng.';
      if (ctx.callbackQuery) return acknowledgeCallback(ctx, { text: msg, show_alert: true });
      return ctx.reply(msg);
    }

    const totalVnd = prod.priceVnd * BigInt(quantity);
    const settings = paymentSettings(botRow?.paymentSettingsJson ?? null, 10);
    const binanceReady = isBinanceReady(settings);
    const usdt = binanceReady ? formatUsdtAmount(totalVnd, settings.usdtRateVnd!) : null;
    const kb = new InlineKeyboard();
    let methodCount = 0;

    if (settings.walletEnabled) {
      kb.text(`💰 Số dư (${formatVnd(user.pointsBalance, ui.currencyLabel)})`, `buy:${prod.id}:${quantity}:bal`).row();
      methodCount++;
    }
    if (settings.vietQrEnabled && channel) {
      kb.text('🏦 Chuyển khoản ngân hàng (VietQR)', `buy:${prod.id}:${quantity}:qr`).row();
      methodCount++;
    }
    if (binanceReady && usdt) {
      kb.text(`🟡 Binance / USDT (${usdt} USDT)`, `buy:${prod.id}:${quantity}:binance`).row();
      methodCount++;
    }
    kb.text('⬅️ Đổi số lượng', `qty:${prod.id}`).text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');

    const lines = [
      '💳 <b>Chọn phương thức thanh toán</b>',
      '',
      `<b>Sản phẩm:</b> ${escapeHtml(prod.name)}`,
      `<b>Số lượng:</b> ${quantity}`,
      `<b>Tổng tiền:</b> <b>${escapeHtml(formatVnd(totalVnd, ui.currencyLabel))}</b>`,
    ];
    if (settings.walletEnabled) {
      lines.push(`<b>Số dư hiện tại:</b> ${escapeHtml(formatVnd(user.pointsBalance, ui.currencyLabel))}`);
    }
    if (usdt) lines.push(`<b>Quy đổi USDT:</b> ~${usdt} USDT`);
    if (methodCount === 0) lines.push('', '⚠️ Hiện shop chưa bật phương thức thanh toán nào.');

    await safeEditOrReply(ctx, lines.join('\n'), kb);
  }

  bot.callbackQuery(/^pay:(\d+):(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    await renderPaymentMethods(ctx, user, BigInt(ctx.match[1]), Number(ctx.match[2]));
  });

  bot.callbackQuery(/^buy:(\d+):(\d+)(?::(qr|bal|binance))?$/, async (ctx) => {
    clearPendingQty(ctx);
    const productId = BigInt(ctx.match[1]);
    const user = await upsertUser(ctx);
    if (!user) return;

    const quantity = Number(ctx.match[2]);
    const method = (ctx.match[3] as 'qr' | 'bal' | 'binance' | undefined) ?? 'qr';
    // 5-second bucket idempotency key prevents double-tap duplicate lock
    const bucket = Math.floor(Date.now() / 5000);
    const idempotencyKey = `tg:${user.id}:${productId}:${quantity}:${method}:${bucket}`;

    try {
      if (method === 'bal') {
        const { order } = await deps.ordersService.createAndPayWithBalance({
          botId,
          botUserId: user.id,
          productId,
          quantity,
          idempotencyKey,
        });
        await safeEditOrReply(ctx, '⏳ Đang xử lý giao dịch...', new InlineKeyboard());
        const statusMsgId = ctx.callbackQuery.message?.message_id;
        if (statusMsgId) {
          await deps.prisma.order.updateMany({
            where: { id: order.id, status: OrderStatus.PAID },
            data: { paymentMessageId: statusMsgId },
          });
        }
        const { deliveryPrompt } = order.productSnapshotJson as { deliveryPrompt?: string };
        if (deliveryPrompt && !order.deliveryAnswer) await requestDeliveryAnswer(ctx, order.orderCode, deliveryPrompt);
        return;
      }

      const channel = method === 'qr' ? await getCheckoutChannel() : null;
      if (method === 'qr' && !channel) {
        await acknowledgeCallback(ctx, {
          text: 'Thanh toán chuyển khoản (VietQR) hiện tạm gián đoạn. Vui lòng thử lại sau hoặc chọn phương thức khác.',
          show_alert: true,
        });
        return;
      }
      const order = await deps.ordersService.createAndReserve({
        botId,
        botUserId: user.id,
        productId,
        quantity,
        paymentChannelId: channel?.id,
        binance: method === 'binance',
        idempotencyKey,
      });

      await renderOrder(ctx, user.id, order.id);
      const { deliveryPrompt } = order.productSnapshotJson as { deliveryPrompt?: string };
      if (deliveryPrompt && !order.deliveryAnswer) await requestDeliveryAnswer(ctx, order.orderCode, deliveryPrompt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tạo đơn';
      await acknowledgeCallback(ctx, { text: msg.slice(0, 190), show_alert: true });
    }
  });

  const findOwnedOrder = (userId: bigint, orderId: bigint) => deps.prisma.order.findFirst({
    where: { id: orderId, botId, botUserId: userId },
    include: { allocations: { select: { allocatedVnd: true } } },
  });
  const awaitingPayment = (order: { status: OrderStatus; reservedUntil: Date | null }) =>
    order.status === OrderStatus.PENDING_PAYMENT && (!order.reservedUntil || order.reservedUntil > new Date());
  const paidSoFar = (order: { allocations: { allocatedVnd: bigint }[] }) =>
    order.allocations.reduce((sum, a) => sum + a.allocatedVnd, 0n);
  const navigationRow = (kb: InlineKeyboard, ui: BotUiConfig) =>
    kb.text(withIcon('📦', ui.ordersBtnLabel), 'orders:list').text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');

  bot.callbackQuery(/^ord:chk:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const orderId = BigInt(ctx.match[1]);
    const order = await findOwnedOrder(user.id, orderId);
    if (!order) return acknowledgeCallback(ctx, { text: 'Không tìm thấy đơn hàng' });
    // A QR that never reached the buyer is re-sent instead of only reporting the status.
    const qrDelivered = !order.paymentChannelId || order.paymentMessageId !== null;
    if (awaitingPayment(order) && paidSoFar(order) === 0n && qrDelivered) {
      const minutes = order.reservedUntil
        ? Math.max(1, Math.ceil((order.reservedUntil.getTime() - Date.now()) / 60_000)) : null;
      return acknowledgeCallback(ctx, {
        show_alert: true,
        text: [`⏳ Chưa nhận được tiền cho đơn ${order.orderCode}.`,
          'Bot tự xác nhận 1–2 phút sau khi bạn chuyển đúng số tiền và nội dung.',
          minutes ? `Còn ${minutes} phút để thanh toán.` : ''].filter(Boolean).join('\n'),
      });
    }
    await renderOrder(ctx, user.id, orderId);
  });

  bot.callbackQuery(/^ord:cancel:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const orderId = BigInt(ctx.match[1]);
    const order = await findOwnedOrder(user.id, orderId);
    if (!order) return acknowledgeCallback(ctx, { text: 'Không tìm thấy đơn hàng' });
    if (!awaitingPayment(order) || paidSoFar(order) > 0n) {
      await renderOrder(ctx, user.id, orderId);
      return;
    }
    const kb = new InlineKeyboard()
      .text('✅ Xác nhận huỷ', `ord:cancelok:${order.id}`)
      .text('↩️ Không huỷ', `ord:view:${order.id}`);
    const prompt = `Bạn chắc chắn muốn huỷ đơn ${order.orderCode}?\nSau khi huỷ, mã QR hết hiệu lực. Vui lòng không chuyển khoản cho đơn này nữa.`;
    if (isPhotoCallback(ctx)) {
      try {
        await ctx.editMessageCaption({ caption: prompt, reply_markup: kb });
        await acknowledgeCallback(ctx);
        return;
      } catch { /* fall back to a separate confirmation message */ }
    }
    await safeEditOrReply(ctx, escapeHtml(prompt), kb);
  });

  bot.callbackQuery(/^ord:cancelok:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const orderId = BigInt(ctx.match[1]);
    const owned = await findOwnedOrder(user.id, orderId);
    if (!owned) return acknowledgeCallback(ctx, { text: 'Không tìm thấy đơn hàng' });
    if (!awaitingPayment(owned)) {
      await renderOrder(ctx, user.id, orderId);
      return;
    }

    try {
      await deps.ordersService.cancelOrder(orderId);
      const ui = await getBotConfig();
      const kb = new InlineKeyboard().text('🔁 Mua lại', `buy:${owned.productId}:${owned.quantity}`).row();
      await safeEditOrReply(ctx, `Đơn hàng <b>${escapeHtml(owned.orderCode)}</b> đã được huỷ.`, navigationRow(kb, ui));
      const current = ctx.callbackQuery.message?.message_id;
      if (isPhotoCallback(ctx)) await ctx.deleteMessage().catch(() => undefined);
      if (owned.paymentMessageId && owned.paymentMessageId !== current && ctx.chat) {
        await ctx.api.deleteMessage(ctx.chat.id, owned.paymentMessageId).catch(() => undefined);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể huỷ đơn';
      await acknowledgeCallback(ctx, { text: msg.slice(0, 190), show_alert: true });
    }
  });

  bot.callbackQuery(/^ord:help:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const order = await findOwnedOrder(user.id, BigInt(ctx.match[1]));
    if (!order) return acknowledgeCallback(ctx, { text: 'Không tìm thấy đơn hàng' });
    const ui = await getBotConfig();
    await acknowledgeCallback(ctx);
    await ctx.reply([
      `💬 <b>Hỗ trợ đơn ${escapeHtml(order.orderCode)}</b>`,
      escapeHtml(ui.supportContact),
      '',
      'Đã chuyển khoản nhưng chưa nhận được hàng? Bấm <b>Gửi yêu cầu hỗ trợ</b> rồi nhắn thời gian, số tiền và ngân hàng bạn đã chuyển.',
    ].join('\n'), {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text('📝 Gửi yêu cầu hỗ trợ', `ticket:open:${order.id}`),
    });
  });

  bot.callbackQuery('orders:list', async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;

    const [ui, orders] = await Promise.all([
      getBotConfig(),
      deps.prisma.order.findMany({
        where: { botId, botUserId: user.id },
        orderBy: { id: 'desc' },
        take: 10,
      }),
    ]);

    const kb = new InlineKeyboard();
    for (const o of orders) {
      const snap = o.productSnapshotJson as { name?: string };
      kb.text(
        `${o.orderCode} · ${snap.name ?? ''} (${o.status})`.slice(0, 60),
        `ord:view:${o.id}`,
      ).row();
    }
    kb.text(ui.homeBtnLabel, 'menu:home');

    const text =
      orders.length > 0
        ? '<b>10 đơn hàng gần nhất của bạn</b>\nBấm vào đơn để xem chi tiết hoặc lấy lại tài khoản:'
        : 'Bạn chưa có đơn hàng nào.';
    await safeEditOrReply(ctx, text, kb);
  });

  async function renderOrder(ctx: Context, botUserId: bigint, orderId: bigint) {
    const [ui, order] = await Promise.all([
      getBotConfig(),
      deps.prisma.order.findFirst({
        where: { id: orderId, botId, botUserId },
        include: {
          product: true,
          paymentChannel: { select: { bankBin: true, bankCode: true, accountNumber: true, accountHolder: true } },
          allocations: { select: { allocatedVnd: true } },
          supplierPurchase: { select: { status: true, expiresAt: true } },
          accounts: {
            where: {
              status: { in: [AccountStatus.SOLD, AccountStatus.WARRANTY_REPLACED] },
            },
            orderBy: { id: 'asc' },
          },
        },
      }),
    ]);
    if (!order) {
      await acknowledgeCallback(ctx, { text: 'Không tìm thấy đơn hàng' });
      return;
    }

    const snap = order.productSnapshotJson as { name?: string; deliveryPrompt?: string; stockMode?: StockMode };
    const purchase = order.supplierPurchase;
    const pending = order.status === OrderStatus.PENDING_PAYMENT;
    const expired = pending && !!order.reservedUntil && order.reservedUntil <= new Date();
    const status = order.status === OrderStatus.PAID
      ? purchase?.status === 'REVIEW' ? 'Đã thanh toán · Shop đang kiểm tra' : 'Đã thanh toán · Chờ giao hàng'
      : expired || order.status === OrderStatus.EXPIRED ? 'Hết hạn thanh toán'
        : pending ? 'Chờ thanh toán' : order.status;
    let lines = [
      `<b>Đơn hàng ${escapeHtml(order.orderCode)}</b>`,
      `Sản phẩm: ${escapeHtml(snap.name ?? order.product.name)} × ${order.quantity}`,
      `Tổng tiền: <b>${formatVnd(order.totalVnd, ui.currencyLabel)}</b>`,
      `Trạng thái: <b>${status}</b>`,
    ];

    if (order.warrantyExpiresAt) {
      lines.push(
        `Hạn bảo hành: ${order.warrantyExpiresAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
      );
    }

    const kb = new InlineKeyboard();
    const invoice = order.paymentChannel && vietQrPaymentDetails(order);
    const bank = invoice?.payable ? order.paymentChannel : null;
    const binance = pending && !expired
      ? (order.productSnapshotJson as { checkout?: { binance?: BinanceCheckoutSnapshot } }).checkout?.binance
      : undefined;
    if (bank && invoice) {
      const due = escapeHtml(formatVnd(invoice.dueVnd, ui.currencyLabel));
      lines = [
        '🏦 <b>Thanh toán QR Code</b>',
        '',
        `Mã đơn: <b>#${escapeHtml(order.orderCode)}</b>`,
        `Sản phẩm: ${escapeHtml(snap.name ?? order.product.name)}`,
        `Số lượng: ${order.quantity}`,
        `Số tiền: <b>${escapeHtml(formatVnd(order.totalVnd, ui.currencyLabel))}</b>`,
        '',
        'ℹ️ <b>Thông tin chuyển khoản:</b>',
        `🏦 Ngân hàng: ${escapeHtml(bank.bankCode)}`,
        `🔢 Số tài khoản: <code>${escapeHtml(bank.accountNumber)}</code>`,
        `👤 Chủ tài khoản: ${escapeHtml(bank.accountHolder)}`,
        `💰 ${invoice.paidVnd > 0n ? 'Còn phải trả' : 'Số tiền'}: <b>${due}</b>`,
        `📝 Nội dung CK: <code>${escapeHtml(invoice.transferContent)}</code>`,
      ];
    } else if (binance) {
      lines = [
        '🟡 <b>Thanh toán Binance (USDT)</b>',
        '',
        `Mã đơn: <b>#<code>${escapeHtml(order.orderCode)}</code></b>`,
        `Sản phẩm: ${escapeHtml(snap.name ?? order.product.name)} × ${order.quantity}`,
        `Tổng tiền: <b>${escapeHtml(formatVnd(order.totalVnd, ui.currencyLabel))}</b>`,
        `Số tiền USDT: <b><code>${escapeHtml(binance.usdtAmount)}</code> USDT</b> (1 USDT = ${escapeHtml(formatVnd(BigInt(binance.usdtRateVnd), ui.currencyLabel))})`,
        '',
        'ℹ️ <b>Thông tin nhận USDT:</b>',
      ];
      if (binance.payId) lines.push(`🆔 Binance Pay ID: <code>${escapeHtml(binance.payId)}</code>`);
      if (binance.accountName) lines.push(`👤 Tên tài khoản: ${escapeHtml(binance.accountName)}`);
      if (binance.walletAddress) lines.push(`💼 Địa chỉ ví (${escapeHtml(binance.network)}): <code>${escapeHtml(binance.walletAddress)}</code>`);
      lines.push(`📝 Ghi chú / Nội dung: <code>${escapeHtml(order.orderCode)}</code>`);
    } else if (pending && !expired && !order.paymentChannelId) {
      lines.push('', escapeHtml(ui.paymentGuide));
    }
    const deadline = pending && !expired && order.reservedUntil
      ? `Hạn thanh toán: ${order.reservedUntil.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}` : '';
    if ((bank || binance) && deadline && order.reservedUntil) {
      const remainingMinutes = Math.max(1, Math.ceil((order.reservedUntil.getTime() - Date.now()) / 60_000));
      lines.push('', `🔴 Đơn hàng sẽ hết hạn sau ${remainingMinutes} phút.`);
      if (binance) lines.push('Sau khi chuyển xong, bấm Liên hệ hỗ trợ hoặc chờ shop xác nhận.');
    }
    else if (deadline) lines.push(deadline);
    const sourceIsPhoto = isPhotoCallback(ctx);
    const renderQr = bank && invoice;
    if (bank) lines.push('Quét mã QR bên dưới để thanh toán (nội dung đã được điền sẵn).');

    if (order.status === OrderStatus.DELIVERED) {
      if (purchase?.expiresAt) lines.push('Hạn sớm nhất: ' + purchase.expiresAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }));
      if ((snap.stockMode ?? order.product.stockMode) === StockMode.INFINITE) {
        const content = order.product.infiniteContentEncrypted
          ? deps.crypto.decrypt(order.product.infiniteContentEncrypted)
          : '(Trống)';
        lines.push('', `» <b>Nội dung:</b>\n<pre><code class="language-chép">${escapeHtml(content)}</code></pre>`);
      } else {
        const credentials = order.accounts.length <= 10
          ? escapeHtml(order.accounts.map(a => deps.crypto.decrypt(a.credentialEncrypted)).join('\n')) : null;
        if (credentials !== null && credentials.length <= 3000) {
          lines.push('', `» <b>Thông tin tài khoản (${order.accounts.length}):</b>\n<pre><code class="language-chép">${credentials}</code></pre>`);
        } else {
          lines.push('', `Đơn gồm ${order.accounts.length} tài khoản (bấm tải tệp .txt bên dưới).`);
          kb.text('📄 Tải tệp tài khoản (.txt)', `ord:txt:${order.id}`).row();
        }
      }

      kb.text('🔁 Mua lại', `buy:${order.productId}:${order.quantity}`)
        .text('🛠 Bảo hành', `ticket:open:${order.id}`).row();
    } else if (pending && !expired) {
      kb.text('🔄 Kiểm tra thanh toán', `ord:chk:${order.id}`);
      if (!invoice || invoice.paidVnd === 0n) kb.text('❌ Huỷ đơn', `ord:cancel:${order.id}`);
      kb.row().text('💬 Liên hệ hỗ trợ', `ord:help:${order.id}`).row();
    } else if (order.status === OrderStatus.PAID) {
      kb.text('🔄 Kiểm tra lại', `ord:view:${order.id}`).row();
    } else if (expired || order.status === OrderStatus.EXPIRED || order.status === OrderStatus.CANCELLED) {
      kb.text('🔁 Mua lại', `buy:${order.productId}:${order.quantity}`).row();
      kb.text('💬 Liên hệ hỗ trợ', `ord:help:${order.id}`).row();
    }

    if (snap.deliveryPrompt && !order.deliveryAnswer && ['PENDING_PAYMENT', 'PAID', 'DELIVERED'].includes(order.status)) {
      kb.text('Gửi thông tin nhận hàng', 'form:' + order.id).row();
    }
    navigationRow(kb, ui);
    if (!sourceIsPhoto || !renderQr) {
      await safeEditOrReply(ctx, lines.join('\n'), renderQr ? new InlineKeyboard() : kb);
      if (sourceIsPhoto && !renderQr) await ctx.deleteMessage().catch(() => undefined);
    }
    if (renderQr && bank && invoice) {
      try {
        const payload = buildVietQrPayload({ ...bank, amountVnd: invoice.dueVnd, memo: invoice.transferContent });
        let png: Buffer;
        try {
          png = renderVietQrCard(payload, bank.bankCode);
        } catch {
          png = await QRCode.toBuffer(payload, { width: 480, margin: 4 });
        }
        const photo = new InputFile(png, 'vietqr.png');
        const caption = [`Đơn #${order.orderCode} · ${invoice.paidVnd > 0n ? 'Còn phải trả' : 'Số tiền'}: ${formatVnd(invoice.dueVnd, ui.currencyLabel)}`,
          invoice.transferContent, deadline].filter(Boolean).join('\n');
        let messageId: number;
        if (sourceIsPhoto) {
          const edited = await ctx.editMessageMedia(InputMediaBuilder.photo(photo, { caption }), { reply_markup: kb });
          messageId = edited === true ? ctx.callbackQuery!.message!.message_id : edited.message_id;
          await acknowledgeCallback(ctx, { text: 'Đã cập nhật mã VietQR' }).catch(() => undefined);
        } else {
          messageId = (await ctx.replyWithPhoto(photo, { caption, reply_markup: kb })).message_id;
        }
        // Keep a single live QR per order so the outbox can remove it once payment settles.
        if (order.paymentMessageId && order.paymentMessageId !== messageId && ctx.chat) {
          await ctx.api.deleteMessage(ctx.chat.id, order.paymentMessageId).catch(() => undefined);
        }
        await deps.prisma.order.updateMany({
          where: { id: order.id, status: OrderStatus.PENDING_PAYMENT },
          data: { paymentMessageId: messageId },
        });
      } catch (err) {
        if (sourceIsPhoto) {
          const unchanged = err instanceof GrammyError && err.description.includes('message is not modified');
          await acknowledgeCallback(ctx, {
            text: unchanged ? 'Mã VietQR đã mới nhất' : 'Chưa cập nhật được mã VietQR. Vui lòng thử lại.',
          }).catch(() => undefined);
          return;
        }
        await ctx.reply('Chưa gửi được ảnh VietQR. Bạn có thể chuyển khoản theo thông tin ở trên, hoặc bấm Kiểm tra thanh toán để tải lại mã QR.', {
          reply_markup: kb,
        });
      }
    }
  }

  // `ord:qr` stays for QR buttons on messages sent before the QR was shown automatically.
  bot.callbackQuery(/^ord:(view|qr):(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (user) await renderOrder(ctx, user.id, BigInt(ctx.match[2]));
  });

  bot.callbackQuery(/^form:(\d+)$/, async ctx => {
    const order = await deps.prisma.order.findFirst({ where: {
      botId, id: BigInt(ctx.match[1]), botUser: { telegramUserId: BigInt(ctx.from.id) },
      status: { in: ['PENDING_PAYMENT', 'PAID', 'DELIVERED'] }, deliveryAnswer: null,
    } });
    const prompt = order && (order.productSnapshotJson as { deliveryPrompt?: string }).deliveryPrompt;
    if (!order || !prompt) return acknowledgeCallback(ctx, { text: 'Đơn này không còn nhận thông tin.' });
    await acknowledgeCallback(ctx);
    await requestDeliveryAnswer(ctx, order.orderCode, prompt);
  });

  bot.callbackQuery(/^ord:txt:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const orderId = BigInt(ctx.match[1]);

    const order = await deps.prisma.order.findFirst({
      where: {
        id: orderId,
        botId,
        botUserId: user.id,
        status: OrderStatus.DELIVERED,
      },
      include: {
        accounts: {
          where: {
            status: { in: [AccountStatus.SOLD, AccountStatus.WARRANTY_REPLACED] },
          },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!order) return;

    const text = order.accounts
      .map((a) => deps.crypto.decrypt(a.credentialEncrypted))
      .join('\n');
    await ctx.replyWithDocument(
      new InputFile(Buffer.from(text, 'utf8'), `${order.orderCode}.txt`),
      { caption: `Tài khoản đơn ${order.orderCode}` },
    );
    await acknowledgeCallback(ctx);
  });

  bot.callbackQuery('tickets:help', async (ctx) => {
    const ui = await getBotConfig();
    const kb = new InlineKeyboard()
      .text('Chọn đơn cần bảo hành', 'orders:list')
      .row()
      .text(ui.homeBtnLabel, 'menu:home');
    await safeEditOrReply(
      ctx,
      `<b>Hỗ trợ & Bảo hành</b>\n${escapeHtml(ui.supportContact)}\n\nĐể gửi yêu cầu bảo hành, hãy mở <b>${escapeHtml(ui.ordersBtnLabel)}</b> và bấm <b>Báo lỗi / Bảo hành</b> trên đơn cần hỗ trợ.`,
      kb,
    );
  });

  bot.callbackQuery(/^ticket:open:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user || !ctx.from) return;
    const orderId = BigInt(ctx.match[1]);
    const order = await deps.prisma.order.findFirst({
      where: { id: orderId, botId, botUserId: user.id }, select: { orderCode: true, status: true },
    });
    if (!order) return acknowledgeCallback(ctx, { text: 'Không tìm thấy đơn hàng' });
    pendingTicketOrderByUser.set(`${botId}:${ctx.from.id}`, orderId);

    await acknowledgeCallback(ctx);
    await ctx.reply(order.status === OrderStatus.DELIVERED
      ? 'Vui lòng nhắn mô tả lỗi bạn gặp phải (tài khoản sai mật khẩu, checkpoint, hết hạn...) để mở ticket bảo hành ngay:'
      : `Vui lòng nhắn nội dung cần hỗ trợ cho đơn ${order.orderCode} (thời gian chuyển khoản, số tiền, ngân hàng...):`);
  });

  bot.on('message:text', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    const user = await upsertUser(ctx);
    if (!user || !ctx.from) return;
    const text = ctx.message.text.trim();
    if (!text || text.startsWith('/')) return;

    const replied = ctx.message.reply_to_message;
    const form = replied?.from?.id === ctx.me.id && replied.text?.match(/^Thông tin nhận hàng ([A-Z0-9]{3,25})\n/);
    if (form) {
      const saved = await deps.ordersService.submitDeliveryAnswer(botId, user.id, form[1], text);
      await ctx.reply(saved ? 'Đã gửi thông tin nhận hàng cho shop.' : 'Đơn này đã nhận thông tin hoặc không còn nhận phản hồi.');
      return;
    }

    const mapKey = `${botId}:${ctx.from.id}`;
    const pendingQty = pendingQtyProductByUser.get(mapKey);
    if (pendingQty) {
      if (/^\d+$/.test(text)) {
        const qty = Number(text);
        if (!Number.isSafeInteger(qty) || qty < 1 || qty > pendingQty.maxQty) {
          await ctx.reply(`Vui lòng nhập số lượng hợp lệ từ 1 đến ${pendingQty.maxQty}.`);
          return;
        }
        await renderPaymentMethods(ctx, user, pendingQty.productId, qty);
        return;
      }
      if (!pendingTicketOrderByUser.has(mapKey)) {
        await ctx.reply(`Vui lòng nhập số lượng (số nguyên từ 1 đến ${pendingQty.maxQty}), hoặc bấm Quay lại để huỷ.`);
        return;
      }
    }

    const pendingOrderId = pendingTicketOrderByUser.get(mapKey);

    if (pendingOrderId) {
      pendingTicketOrderByUser.delete(mapKey);
      const ticket = await deps.ticketsService.createCustomerTicket({
        botId,
        botUserId: user.id,
        orderId: pendingOrderId,
        subject: text.slice(0, 80),
        message: text,
      });
      await ctx.reply(
        `Đã tạo yêu cầu hỗ trợ <b>#${ticket.id}</b>. Nhân viên hỗ trợ sẽ kiểm tra và phản hồi sớm nhất.`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    // If user has an active open ticket, append message and mark unread + NEED_REPLY
    const openTicket = await deps.prisma.ticket.findFirst({
      where: {
        botId,
        botUserId: user.id,
        status: { not: TicketStatus.CLOSED },
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (openTicket) {
      await deps.prisma.$transaction([
        deps.prisma.ticketMessage.create({
          data: {
            ticketId: openTicket.id,
            senderType: TicketSenderType.CUSTOMER,
            content: text,
          },
        }),
        deps.prisma.ticket.update({
          where: { id: openTicket.id },
          data: {
            status: TicketStatus.NEED_REPLY,
            hasUnreadCustomerMsg: true,
          },
        }),
      ]);
      await ctx.reply(`Đã ghi nhận phản hồi của bạn vào ticket #${openTicket.id}.`);
    }
  });

  return bot;
}
