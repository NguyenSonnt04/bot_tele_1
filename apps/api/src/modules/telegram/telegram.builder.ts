import { customerOrders } from '../orders/sales-filter';
import { conflictsWithInventory } from '../suppliers/supplier-credentials';
import { iconLookup, premiumIcons } from './premium-icons';
import { orderListPage } from './order-list';
import { shopUi, translator, englishOrderLabels } from './shop-language';
import { shopCommands } from './command-menu';
import { quickMenu } from './quick-menu';
import { Bot, Context, GrammyError, InlineKeyboard, InputFile, InputMediaBuilder } from 'grammy';
import QRCode from 'qrcode';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { createBinanceDeposit, depositOptions, submitDepositReference } from '../payments/binance-deposits';
import { BinanceMethod, binanceLabels } from '../payments/binance-routes';
import { binanceCredentials, binanceInvoice } from '../payments/binance-history';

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
import { BotUiConfig, buildVietQrPayload, categoryHeaderParts, formatVnd, matchDefaultPremiumIcons, mergeBotUiConfig, productDetailParts, readProductSettings, salePrice, saleTerms } from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { OrdersService } from '../orders/orders.service';
import { deliveryQuestion, deliveryStep, type DeliverySnapshot } from '../orders/order-form';
import { TicketsService } from '../tickets/tickets.service';
import { partnerLinks } from '../partners/partner-links';
import { PartnerService } from '../partners/partner.service';
import { DEFAULT_BOT_UI_CONFIG } from '@bot/shared';
import { linkShopCheckout, telegramCheckoutCode } from '../payments/shop-checkout';
import {
  domesticChannelWhere, formatUsdBalance, formatUsdtAmount, isBinanceReady, minimumDepositVnd,
  momoAmountsEnabled, parseDepositAmount, parseUsdDepositVnd, paymentSettings, vietQrPaymentDetails,
} from '../payments/payment-settings';
import { binanceDepositMessage, escapeHtml, withIcon } from './payment-message';

function addBinanceButton(kb: InlineKeyboard, method: BinanceMethod, callback: string) {
  kb.text((method === 'UID' ? '🟡 ' : 'USDT · ') + binanceLabels[method], callback).row();
}

async function vietQrPhoto(payload: string, bankCode: string) {
  try {
    return new InputFile(renderVietQrCard(payload, bankCode), 'vietqr.png');
  } catch {
    return new InputFile(await QRCode.toBuffer(payload, { width: 480, margin: 4 }), 'vietqr.png');
  }
}

export interface TelegramBotDeps {
  prisma: PrismaService;
  crypto: CryptoService;
  ordersService: OrdersService;
  ticketsService: TicketsService;
  partnerService: PartnerService;
}

// Keep abandoned prompts and old keyboard IDs bounded even on long-running bots.
class ChatState<T> {
  private readonly entries = new Map<string, { value: T; expires: number }>();
  constructor(private readonly lifetime: number) {}
  set(key: string, value: T) {
    this.entries.delete(key);
    if (this.entries.size >= 20_000) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { value, expires: Date.now() + this.lifetime });
  }
  get(key: string) {
    const entry = this.entries.get(key);
    if (entry && entry.expires > Date.now()) return entry.value;
    this.entries.delete(key);
  }
  has(key: string) { return this.get(key) !== undefined; }
  delete(key: string) { this.entries.delete(key); }
}
const pendingTicketOrderByUser = new ChatState<bigint>(30 * 60_000);
const pendingQtyProductByUser = new ChatState<{ productId: bigint; minQty: number; maxQty: number; preorder?: boolean }>(30 * 60_000);
const lastUiMessageIdByChat = new ChatState<number>(24 * 3600_000);
const customerOrderLabels: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán', PAID: 'Đã thanh toán', DELIVERED: 'Đã giao hàng',
  EXPIRED: 'Hết hạn thanh toán', CANCELLED: 'Đã huỷ', EXCEPTION: 'Shop đang kiểm tra', REFUNDED: 'Đã hoàn tiền',
};
let defaultPremiumIconsCache: { expiresAt: number; stickers: Awaited<ReturnType<Bot['api']['getForumTopicIconStickers']>> } | null = null;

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

async function safeEditOrReply(
  ctx: Context,
  text: string,
  replyMarkup: InlineKeyboard,
  refreshMessage?: string,
) {
  const options = {
    reply_markup: replyMarkup,
    parse_mode: 'HTML' as const,
    link_preview_options: { is_disabled: true },
  };
  const chatKey = ctx.chat?.type === 'private' ? `${ctx.me.id}:${ctx.chat.id}` : null;

  if (ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(text, options);
      if (chatKey) lastUiMessageIdByChat.set(chatKey, ctx.callbackQuery.message.message_id);
      await acknowledgeCallback(
        ctx,
        refreshMessage ? { text: refreshMessage } : undefined,
      );
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('message is not modified')) {
        if (chatKey) lastUiMessageIdByChat.set(chatKey, ctx.callbackQuery.message.message_id);
        await acknowledgeCallback(ctx, refreshMessage ? { text: refreshMessage } : undefined);
        return;
      }
    }
  }
  const previousTrackedId = chatKey ? lastUiMessageIdByChat.get(chatKey) : undefined;
  const callbackMsgId = ctx.callbackQuery?.message?.message_id;
  const sent = await ctx.reply(text, options);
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

function requestDeliveryAnswer(ctx: Context, code: string, prompt: string, english: boolean, step?: number) {
  return ctx.reply(deliveryQuestion(code, prompt, step, english), { reply_markup: { force_reply: true } });
}

function formSoldOut(value: unknown) {
  const { orderForm, minQuantity } = readProductSettings(value);
  return orderForm?.remaining != null && orderForm.remaining < minQuantity;
}

function addCategoryButton(
  kb: InlineKeyboard,
  category: { id: bigint; name: string; iconEmoji: string | null },
  defaultPremiumIconId?: string,
) {
  const rawIcon = category.iconEmoji?.trim() || '';
  const custom = rawIcon.match(/^\{\{(\d{1,20})\}\}$/);
  const isDefaultIcon = !rawIcon || /^[📁📂🛒]\uFE0F?$/u.test(rawIcon);
  const icon = custom || isDefaultIcon ? '🛒' : rawIcon;
  const id = custom?.[1] ?? (isDefaultIcon ? defaultPremiumIconId : undefined);
  kb.text(`${icon} ${category.name}`.slice(0, 32), `cat:${category.id}`);
  if (id) kb.icon(id);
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
  const clean = label.replace(/\{\{\d{1,20}\}\}/g, '').trim();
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
  const searchUntil = new Map<number, number>();
  type DepositInput =
    | { method: 'amount' }
    | { method: 'usd'; rate: number }
    | { method: 'reference'; id: bigint };
  const pendingDeposit = new ChatState<DepositInput>(30 * 60_000);
  function clearInput(ctx: Context) {
    if (!ctx.from) return;
    searchUntil.delete(ctx.from.id);
    const key = `${botId}:${ctx.from.id}`;
    pendingQtyProductByUser.delete(key);
    pendingTicketOrderByUser.delete(key);
    pendingDeposit.delete(key);
  }

  // Cache only for this Telegram update, never across users or language changes.
  const languages = new WeakMap<Context, boolean>();
  const upsertUser = async (ctx: Context) => {
    const from = ctx.from;
    if (!from) return null;
    const tgId = BigInt(from.id);
    const user = await deps.prisma.botUser.upsert({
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
    languages.set(ctx, isEnglish(ctx, user.menuLanguage));
    return user;
  };

  let recentConfig: { ui: BotUiConfig; expiresAt: number } | undefined;
  const getBotConfig = async (): Promise<BotUiConfig> => {
    const row = await deps.prisma.bot.findUnique({
      where: { id: botId },
      select: { uiConfigJson: true },
    });
    const ui = mergeBotUiConfig(
      row?.uiConfigJson && typeof row.uiConfigJson === 'object'
        ? (row.uiConfigJson as Partial<BotUiConfig>)
        : null,
    );
    recentConfig = { ui, expiresAt: Date.now() + 30_000 };
    return ui;
  };

  const isEnglish = (ctx: Context, language?: string | null) =>
    (language || ctx.from?.language_code || 'vi').toLowerCase().startsWith('en');

  const usesEnglish = async (ctx: Context) => {
    const cached = languages.get(ctx);
    if (cached !== undefined) return cached;
    const user = ctx.chat?.type === 'private' && ctx.from ? await deps.prisma.botUser.findUnique({
      where: { botId_telegramUserId: { botId, telegramUserId: BigInt(ctx.from.id) } }, select: { menuLanguage: true },
    }) : null;
    const english = isEnglish(ctx, user?.menuLanguage);
    languages.set(ctx, english);
    return english;
  };

  const getUi = async (ctx: Context) => {
    const [ui, english] = await Promise.all([getBotConfig(), usesEnglish(ctx)]);
    return shopUi(ui, english);
  };

  const formatStockTag = (
    ui: ReturnType<typeof shopUi>,
    stockMode: StockMode,
    availableCount: number,
  ) => {
    if (stockMode === StockMode.INFINITE) return ui.stockInfiniteLabel;
    if (stockMode === StockMode.SUPPLIER_API) return ui.tr('Kiểm tra hàng', 'Check availability');
    if (availableCount > 0) {
      return ui.stockAvailableLabel.replace(
        /\{\{count\}\}/g,
        String(availableCount),
      );
    }
    return ui.stockOutLabel;
  };

  const formatProductBtn = (
    ui: ReturnType<typeof shopUi>,
    prod: {
      name: string;
      priceVnd: number | bigint;
      stockMode: StockMode;
      availableCount: number;
      settingsJson?: unknown;
    },
    prefix = '',
  ) => {
    const remaining = readProductSettings(prod.settingsJson).orderForm?.remaining;
    const stock = remaining == null ? formatStockTag(ui, prod.stockMode, prod.availableCount)
      : formatStockTag(ui, StockMode.ACCOUNT_POOL, remaining);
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

  const getStickers = async () => {
    if (defaultPremiumIconsCache && defaultPremiumIconsCache.expiresAt > Date.now()) {
      return defaultPremiumIconsCache.stickers;
    }
    const result = await bot.api.getForumTopicIconStickers().catch(() => []);
    const stickers = Array.isArray(result) ? result : [];
    defaultPremiumIconsCache = {
      stickers,
      expiresAt: Date.now() + (stickers.length ? 6 * 60 * 60 * 1000 : 30_000),
    };
    return stickers;
  };

  bot.api.config.use(premiumIcons(async () => {
    const ui = recentConfig && recentConfig.expiresAt > Date.now()
      ? recentConfig.ui
      : await getBotConfig().catch(() => null);
    return iconLookup(await getStickers(), ui?.buttonIcons ?? {});
  }));

  const renderMainMenu = async (ctx: Context, isRefresh = false) => {
    const [ui, botRow, user, stickers] = await Promise.all([
      getUi(ctx),
      deps.prisma.bot.findUniqueOrThrow({
        where: { id: botId },
        select: { ...communityFields, name: true, paymentSettingsJson: true },
      }),
      ctx.chat?.type === 'private' ? upsertUser(ctx) : Promise.resolve(null),
      getStickers(),
    ]);

    const { english } = ui;
    const isPrivate = ctx.chat?.type === 'private';
    const validCustom = ui.customQuickButtons.filter(
      (b) => b.label.trim() && /^https?:\/\//i.test(b.url.trim()),
    );

    const buildMainKeyboard = () => {
      const kb = new InlineKeyboard();
      const icons = { ...matchDefaultPremiumIcons(stickers), ...ui.buttonIcons };

      // Row 1: Mua Hàng | Đơn hàng của tôi
      addMenuButton(kb, ui.shopBtnLabel, 'menu:shop', icons.shop);
      if (ui.showOrdersBtn) {
        const ordersLabel = ui.ordersBtnLabel;
        if (isPrivate) addMenuButton(kb, ordersLabel, 'orders:list', icons.orders);
        else addMenuUrlButton(kb, ordersLabel, `https://t.me/${ctx.me.username}?start=shop`, icons.orders);
      }
      kb.row();

      // Row 2: Nạp tiền | Chọn ngôn ngữ/Language
      if (ui.showDepositBtn || (ui.showLanguageBtn && isPrivate)) {
        if (ui.showDepositBtn) {
          const depositLabel = ui.depositBtnLabel;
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
        if (ui.showGuideBtn) addMenuButton(kb, ui.guideBtnLabel, 'menu:guide', icons.guide);
        if (ui.showSupportBtn) addMenuButton(kb, ui.supportBtnLabel, 'menu:support', icons.support);
        kb.row();
      }

      // Row 4: Báo lỗi & Bảo hành | API
      if (ui.showWarrantyBtn || ui.showApiBtn) {
        if (ui.showWarrantyBtn) {
          const warrantyLabel = ui.warrantyBtnLabel;
          if (isPrivate) addMenuButton(kb, warrantyLabel, 'tickets:help', icons.warranty);
          else addMenuUrlButton(kb, warrantyLabel, `https://t.me/${ctx.me.username}?start=shop`, icons.warranty);
        }
        if (ui.showApiBtn) {
          if (isPrivate) addMenuButton(kb, ui.apiBtnLabel, 'menu:api', icons.api);
          else addMenuUrlButton(kb, ui.apiBtnLabel, `https://t.me/${ctx.me.username}?start=api`, icons.api);
        }
        kb.row();
      }

      // Row 5 (full width): Giới thiệu - Đổi thưởng
      if (ui.showReferralBtn) {
        const referralLabel = ui.referralBtnLabel;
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
            btn.iconEmojiId,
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
    const welcome = ui.welcomeMessage
      .replace(/\{\{channelUrl\}\}/g, channelDisplay);
    const sections: string[] = [];
    if (title) sections.push(`<b>${escapeHtml(title)}</b>`);
    sections.push(richHtml(welcome));

    const notice = renderChannelNotice(ui.channelNotice, botRow.channelUrl, welcome);
    if (notice) sections.push(richHtml(notice));

    if (ui.showBalanceOnMain && user) {
      const settings = english ? paymentSettings(botRow.paymentSettingsJson, 10) : null;
      const balanceText = settings && isBinanceReady(settings)
        ? '≈ ' + formatUsdBalance(user.pointsBalance, settings.usdtRateVnd!)
        : escapeHtml(formatBalance(user.pointsBalance, ui.currencyLabel));
      sections.push(
        english
          ? `=====================\n💲 Current balance: <b>${balanceText}</b>`
          : `=====================\n💲 Số dư hiện tại: <b>${balanceText}</b>`,
      );
    }

    await safeEditOrReply(ctx, sections.join('\n\n'), buildMainKeyboard(), isRefresh ? ui.tr('Đã cập nhật mới nhất', 'Up to date') : undefined);
  };

  const currentBuyer = (ctx: Context) => ctx.chat?.type === 'private' && ctx.from
    ? deps.prisma.botUser.findUnique({ where: { botId_telegramUserId: { botId, telegramUserId: BigInt(ctx.from.id) } },
      select: { id: true, groupId: true } }) : null;

  const renderShopMenu = async (ctx: Context, isRefresh = false, preserveInvoice = false) => {
    const [ui, botRow, categories, featured, stickers, buyer] = await Promise.all([
      getUi(ctx),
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
      getStickers(), currentBuyer(ctx),
    ]);

    const { english } = ui;
    const visibleFeatured = featured.filter((prod) => {
      if (prod.categoryId !== null && !ui.showFeaturedOnMain) return false;
      if (ui.hideOutOfStock && formSoldOut(prod.settingsJson)) return false;
      if (ui.hideOutOfStock && prod.stockMode === StockMode.ACCOUNT_POOL && prod.availableCount <= 0 && !readProductSettings(prod.settingsJson).preorder) return false;
      return true;
    });

    const buildShopKeyboard = () => {
      const kb = new InlineKeyboard();
      const icons = { ...matchDefaultPremiumIcons(stickers), ...ui.buttonIcons };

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
        const baseLabel = formatProductBtn(ui, { ...prod, priceVnd: salePrice(saleTerms(prod, buyer?.groupId)) }, prod.isFeatured ? ui.featuredPrefix : '');
        const iconId = customEmoji || (!rawEmoji ? icons.shop : undefined);
        const prefix = customEmoji || !rawEmoji ? '🛍️' : rawEmoji;
        const label = baseLabel.startsWith(prefix) ? baseLabel : `${prefix} ${baseLabel}`;
        kb.text(label.slice(0, 62), `prod:${prod.id}`);
        if (iconId) kb.icon(iconId);
        kb.row();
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
    if (ctx.chat?.type === 'private') sections.push(english ? 'Search with /search followed by a product name.' : 'Tìm sản phẩm bằng /tim và tên sản phẩm.');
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
    if (preserveInvoice) {
      await ctx.reply(sections.join('\n\n'), {
        parse_mode: 'HTML', reply_markup: buildShopKeyboard(), link_preview_options: { is_disabled: true },
      });
      return;
    }
    await safeEditOrReply(ctx, sections.join('\n\n'), buildShopKeyboard(), isRefresh ? ui.tr('Đã cập nhật mới nhất', 'Up to date') : undefined);
  };

  type UsdSelection = { input: string; rate: number; method?: BinanceMethod };
  const renderUsdDeposit = async (ctx: Context, user: { id: bigint; pointsBalance: bigint }, selection?: UsdSelection) => {
    const botRow = await deps.prisma.bot.findUnique({ where: { id: botId }, select: { paymentSettingsJson: true } });
    const { settings, routes } = depositOptions(botId, botRow?.paymentSettingsJson ?? null, deps.crypto);
    const rate = settings.usdtRateVnd;
    const kb = new InlineKeyboard();
    const title = '🟡 <b>Deposit via Binance</b>';
    if (!rate || !routes.length) {
      return safeEditOrReply(ctx, title + '\n\nUSDT deposits are temporarily unavailable. Please try again later or contact support.',
        kb.text('↻ Try again', 'menu:deposit').text('💁 Support', 'menu:support').row().text('❌ Cancel', 'deposit:cancel'));
    }
    const amount = selection?.rate === rate ? parseUsdDepositVnd(selection.input, rate) : undefined;
    if (amount && selection?.method && routes.some(route => route.method === selection.method)) {
      await acknowledgeCallback(ctx);
      return sendBinanceDeposit(ctx, user.id, selection.method, amount, rate, true);
    }
    pendingDeposit.set(`${botId}:${ctx.from!.id}`, { method: 'usd', rate });
    const lines = [title, '💰 Current balance: <b>≈ ' + formatUsdBalance(user.pointsBalance, rate) + '</b>',
      'Exchange rate: 1 USDT = ' + formatVnd(rate, 'VND'), ''];
    if (amount) {
      const usdt = formatUsdtAmount(BigInt(amount), rate);
      lines.push(`You pay: <b>${usdt} USDT</b>`, 'Wallet credit: ' + formatVnd(amount, 'VND'), '',
        selection?.method ? 'That method is unavailable. Choose another one.' : 'Choose how to send USDT.');
      for (const { method } of routes) addBinanceButton(kb, method, `deposit:usd:${method}:${usdt}:${rate}`);
      kb.text('⬅️ Change amount', 'menu:deposit').row();
    } else {
      if (selection) lines.push(selection.rate !== rate ? 'The exchange rate changed. Please choose the amount again.'
        : 'Invalid amount. Enter a USD amount with up to two decimal places.', '');
      lines.push('Minimum: <b>$' + formatUsdtAmount(BigInt(minimumDepositVnd), rate) + '</b>',
        'Choose an amount in USD or type one in chat (e.g. 7.50).', 'You’ll pay the same amount in USDT.');
      const presets = [1, 5, 10, 20].filter(value => parseUsdDepositVnd(String(value), rate));
      for (const [index, usd] of presets.entries()) {
        kb.text(`$${usd}`, `deposit:usd:amount:${usd}:${rate}`);
        if (index % 2 || index === presets.length - 1) kb.row();
      }
    }
    kb.text('❌ Cancel', 'deposit:cancel');
    return safeEditOrReply(ctx, lines.join('\n'), kb);
  };

  const renderDeposit = async (ctx: Context, selection?: UsdSelection) => {
    if (ctx.chat?.type !== 'private' || !ctx.from || ctx.chat.id !== ctx.from.id) {
      if (ctx.callbackQuery) await acknowledgeCallback(ctx, { text: translator(await usesEnglish(ctx))('Mở chat riêng với bot để nạp tiền.', 'Open a private chat with the bot to deposit funds.'), show_alert: true });
      return;
    }
    clearInput(ctx);
    const [user, ui] = await Promise.all([upsertUser(ctx), getBotConfig()]);
    const english = isEnglish(ctx, user?.menuLanguage);
    if (!user || user.adminBlocked || !ui.showDepositBtn) {
      const text = english ? 'Deposits unavailable. Please contact support.' : 'Hiện không thể nạp tiền. Vui lòng liên hệ hỗ trợ.';
      return ctx.callbackQuery ? acknowledgeCallback(ctx, { text, show_alert: true }) : ctx.reply(text);
    }
    if (english) return renderUsdDeposit(ctx, user, selection);
    const balance = escapeHtml(formatBalance(user.pointsBalance, ui.currencyLabel));
    const lines = [
      '💳 <b>Nạp tiền vào tài khoản</b>',
      '💰 Số dư hiện tại: <b>' + balance + '</b>', '',
      'Tối thiểu: <b>1.000 VND</b>',
      '» Chọn mức nạp bên dưới hoặc nhập số tiền khác vào ô chat (VND).',
    ];
    const kb = new InlineKeyboard();
    pendingDeposit.set(`${botId}:${ctx.from.id}`, { method: 'amount' });
    for (const [index, amount] of [10000, 50000, 100000, 500000].entries()) {
      kb.text(formatVnd(amount, 'VND'), `deposit:amount:${amount}`);
      if (index % 2) kb.row();
    }
    kb.text('❌ Huỷ', 'deposit:cancel');
    await safeEditOrReply(ctx, lines.join('\n'), kb);
  };

  const renderDepositMethods = async (ctx: Context, amount: number) => {
    if (!ctx.from || ctx.chat?.type !== 'private') return;
    const [botRow, channel, english] = await Promise.all([
      deps.prisma.bot.findUnique({ where: { id: botId }, select: { paymentSettingsJson: true } }),
      deps.prisma.paymentChannel.findFirst({ where: { botId, ...domesticChannelWhere(), isActive: true }, orderBy: { id: 'desc' }, select: { id: true } }),
      usesEnglish(ctx),
    ]);
    const settings = paymentSettings(botRow?.paymentSettingsJson ?? null, 10);
    const routes = depositOptions(botId, botRow?.paymentSettingsJson ?? null, deps.crypto).routes;
    const tr = translator(english);
    const kb = new InlineKeyboard();
    const lines = [tr('💸 <b>Chọn phương thức nạp tiền cho ' + formatVnd(amount, 'VND') + '</b>',
      '💸 <b>Choose a payment method for ' + formatVnd(amount, 'VND') + '</b>')];
    pendingDeposit.set(`${botId}:${ctx.from.id}`, { method: 'amount' });
    if (settings.vietQrEnabled && channel) kb.text(tr('🏦 Chuyển khoản VND', '🏦 VND bank transfer'), `deposit:pay:qr:${amount}`).row();
    if (routes.length) kb.text(tr('🟡 Thanh toán USDT', '🟡 Pay with USDT'), `deposit:pay:binance:${amount}`).row();
    if (!routes.length && !(settings.vietQrEnabled && channel)) {
      lines.push(tr('Shop đang tạm dừng nạp tiền. Vui lòng thử lại sau.', 'Deposits are temporarily unavailable. Please try again later.'));
    }
    kb.text(tr('❌ Huỷ', '❌ Cancel'), 'deposit:cancel');
    await safeEditOrReply(ctx, lines.join('\n'), kb);
  };

  const renderUsdtMethods = async (ctx: Context, amount: number) => {
    if (!ctx.from || ctx.chat?.type !== 'private') return;
    const [botRow, english] = await Promise.all([
      deps.prisma.bot.findUnique({ where: { id: botId }, select: { paymentSettingsJson: true } }), usesEnglish(ctx),
    ]);
    const settings = paymentSettings(botRow?.paymentSettingsJson ?? null, 10);
    const routes = depositOptions(botId, botRow?.paymentSettingsJson ?? null, deps.crypto).routes;
    const tr = translator(english);
    const kb = new InlineKeyboard();
    const lines = [tr('💳 <b>Nạp tiền USDT</b>', '💳 <b>USDT deposit</b>'),
      tr('Nạp tiền vào số dư', 'Deposit to balance'),
      tr('Giá trị VND', 'VND amount') + ': <b>' + formatVnd(amount, 'VND') + '</b>',
      '🤞 ' + tr('Tỷ giá tạm tính', 'Estimated rate') + ': 1 USDT ≈ <b>' + formatVnd(settings.usdtRateVnd ?? 0, 'VND') + '</b>', '',
      tr('Chọn 1 cách thanh toán bên dưới. Bot sẽ hướng dẫn cách thanh toán.', 'Choose one payment method below.')];
    pendingDeposit.set(`${botId}:${ctx.from.id}`, { method: 'amount' });
    for (const route of routes) {
      const label = route.method === 'UID' ? '🟡 Binance (ID)' : route.method === 'BSC' ? '₮ Ví BEP20' : route.method === 'TRX' ? '₮ Ví TRC20' : '₮ Ví ERC20';
      kb.text(label, `deposit:usdt:${route.method}:${amount}:${settings.usdtRateVnd ?? 0}`).row();
    }
    kb.text(tr('❌ Huỷ', '❌ Cancel'), 'deposit:cancel');
    await safeEditOrReply(ctx, lines.join('\n'), kb);
  };

  const renderCategory = async (ctx: Context, categoryId: bigint) => {
    const [ui, category] = await Promise.all([
      getUi(ctx),
      deps.prisma.category.findFirst({
        where: { id: categoryId, botId, isActive: true },
      }),
    ]);
    if (!category) {
      await acknowledgeCallback(ctx, {
        text: ui.tr('Danh mục hiện tạm ngưng', 'This category is temporarily unavailable.'),
        show_alert: true,
      });
      return renderMainMenu(ctx, true);
    }

    const [subCategories, rawProducts, stickers, buyer] = await Promise.all([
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
      getStickers(), currentBuyer(ctx),
    ]);

    const products = ui.hideOutOfStock
      ? rawProducts.filter(
          (p) => !formSoldOut(p.settingsJson) && (p.stockMode !== StockMode.ACCOUNT_POOL || p.availableCount > 0 || readProductSettings(p.settingsJson).preorder),
        )
      : rawProducts;

    const buildCategoryKeyboard = () => {
      const kb = new InlineKeyboard();
      const icons = { ...matchDefaultPremiumIcons(stickers), ...ui.buttonIcons };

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
        const baseLabel = formatProductBtn(ui, { ...prod, priceVnd: salePrice(saleTerms(prod, buyer?.groupId)) });
        const iconId = customEmoji || (!rawEmoji ? icons.shop : undefined);
        const prefix = customEmoji || !rawEmoji ? '🛍️' : rawEmoji;
        const label = baseLabel.startsWith(prefix) ? baseLabel : `${prefix} ${baseLabel}`;
        kb.text(label.slice(0, 62), `prod:${prod.id}`);
        if (iconId) kb.icon(iconId);
        kb.row();
      }

      if (category.parentId) {
        kb.text(withIcon('⬅️', ui.backCategoryLabel), `cat:${category.parentId}`);
      } else {
        kb.text(withIcon('⬅️', ui.backCategoryLabel), 'menu:shop');
      }
      if (ui.showRefreshBtn) addMenuButton(kb, withIcon('🔄', ui.refreshBtnLabel), `cat:${category.id}`, icons.refresh);
      addMenuButton(kb, withIcon('🏠', ui.homeBtnLabel), 'menu:home', icons.home);
      return kb;
    };

    const kb = buildCategoryKeyboard();

    const headerRendered = categoryHeaderParts(ui.categoryHeaderTemplate, category.name, category.iconEmoji)
      .map(part => part.bold ? `<b>${categoryHtml(part.text)}</b>` : categoryHtml(part.text)).join('');
    const description = ui.english
      ? category.descriptionEn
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
        return safeEditOrReply(ctx, bodyText, kb);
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
    await safeEditOrReply(ctx, bodyText, kb);
  };

  const getCheckoutChannel = () => deps.prisma.paymentChannel.findFirst({
    where: { botId, ...domesticChannelWhere(), isActive: true },
    orderBy: { id: 'desc' },
    select: { id: true, provider: true, bankBin: true, bot: { select: { paymentSettingsJson: true } } },
  });

  const renderProduct = async (ctx: Context, productId: bigint, chooseQuantity = false) => {
    const [ui, prod, channel, buyer] = await Promise.all([
      getUi(ctx),
      deps.prisma.product.findFirst({
        where: { id: productId, botId, isActive: true, isArchived: false },
        include: { category: { select: { isActive: true } } },
      }),
      getCheckoutChannel(), currentBuyer(ctx),
    ]);

    const { tr, locale } = ui;
    if (!prod || prod.category?.isActive === false) {
      await ctx.reply(tr('Sản phẩm hiện tạm ngưng giao dịch.', 'This product is temporarily unavailable.'));
      return renderMainMenu(ctx, true);
    }

    const settings = readProductSettings(prod.settingsJson);
    const unlimited = prod.stockMode === StockMode.INFINITE && settings.orderForm?.remaining == null;
    const isSupplier = prod.stockMode === StockMode.SUPPLIER_API;
    const available = isSupplier
      ? await deps.ordersService.availableFromSupplier(prod, prod.maxQuantityPerOrder).catch(() => 0)
      : settings.orderForm?.remaining ?? prod.availableCount;
    const terms = saleTerms(prod, buyer?.groupId);
    const price = salePrice(terms);
    const isOutOfStock = !unlimited && available < terms.minQuantity;
    const stockText =
      unlimited
        ? settings.orderForm ? tr('Nhận đơn không giới hạn', 'Unlimited orders') : tr('Còn ∞ (giao ngay)', 'Unlimited (instant delivery)')
        : isOutOfStock
          ? isSupplier ? tr('Tạm chưa đặt được', 'Temporarily unavailable') : available ? tr('Chưa đủ số lượng tối thiểu', 'Below the minimum order quantity') : tr('Hết hàng (0)', 'Out of stock')
          : isSupplier ? tr(`Có thể đặt tối đa ${available}`, `Up to ${available} per order`) : tr(`Còn ${available}`, `${available} left`);
    const warrantyText = prod.warrantyCode
      ? `${prod.warrantyCode} (${prod.warrantyHours}h)`
      : prod.warrantyHours > 0
        ? tr(`${prod.warrantyHours} giờ`, `${prod.warrantyHours} h`)
        : tr('Bao đăng nhập lần đầu', 'First login guaranteed');

    const botPaySettings = await deps.prisma.bot.findUnique({
      where: { id: botId }, select: { paymentSettingsJson: true },
    });
    const payConfig = paymentSettings(botPaySettings?.paymentSettingsJson ?? null, 10);
    const hasAnyPayment = payConfig.walletEnabled || (isBinanceReady(payConfig)
      && !!binanceCredentials(botId, botPaySettings?.paymentSettingsJson, deps.crypto)) || (payConfig.vietQrEnabled && Boolean(channel));

    const kb = new InlineKeyboard();
    const checkoutNotice = !hasAnyPayment
      ? tr('Thanh toán hiện đang tạm dừng.', 'Payments are temporarily unavailable.')
      : prod.priceVnd <= 0n || (prod.stockMode === StockMode.INFINITE && !settings.orderForm && !prod.infiniteContentEncrypted)
        ? tr('Sản phẩm hiện chưa mở bán.', 'This product is not yet available.') : '';
    const canBuy = !isOutOfStock && !checkoutNotice;
    if (canBuy && chooseQuantity && ctx.chat?.type !== 'private') {
      kb.url(tr('Mở chat riêng để đặt hàng', 'Open a private chat to order'), `https://t.me/${ctx.me.username}?start=product_${prod.id}`);
      return safeEditOrReply(ctx, `<b>${escapeHtml(prod.name)}</b>`, kb);
    }
    let sold = settings.displaySold ?? prod.soldCount;
    if (settings.displaySold === null && prod.stockMode === StockMode.INFINITE && (chooseQuantity || ui.productDetailTemplate.includes('{{sold}}'))) {
      const delivered = await deps.prisma.order.aggregate({
        where: { botId, productId, status: OrderStatus.DELIVERED }, _sum: { quantity: true },
      });
      sold = delivered._sum.quantity ?? 0;
    }

    if (canBuy && chooseQuantity) {
      const maxQty =
        unlimited
          ? prod.maxQuantityPerOrder
          : Math.min(available, prod.maxQuantityPerOrder);
      if (ctx.from) pendingQtyProductByUser.set(`${botId}:${ctx.from.id}`, { productId: prod.id, minQty: terms.minQuantity, maxQty });
      kb.text(tr('❌ Huỷ', '❌ Cancel'), `prod:${prod.id}`);
      const remaining = unlimited ? '∞' : available.toLocaleString(locale) + tr(' sản phẩm', '');
      const lines = [
        `<b>${escapeHtml(prod.name)}</b>`,
        '',
        tr('💸 Giá: ', '💸 Price: ') + escapeHtml(formatVnd(price, ui.currencyLabel)),
        ...terms.tiers.filter(t => t.quantity <= maxQty && salePrice(terms, t.quantity) < price).sort((a,b) => a.quantity - b.quantity).slice(0, 15)
          .map(t => tr('Từ ', 'From ') + t.quantity + tr(' sản phẩm: ', ' items: ') + formatVnd(salePrice(terms, t.quantity), ui.currencyLabel) + tr('/sản phẩm', ' per item')),
        '',
        tr(`📦 Còn lại: ${remaining}`, `📦 Available: ${remaining}`),
        tr(`👍 Đã bán: ${sold.toLocaleString(locale)} sản phẩm`, `👍 Sold: ${sold.toLocaleString(locale)}`),
        '',
        ui.english ? `🛍️ <b>Enter the quantity you want to buy</b> (${terms.minQuantity}–${maxQty.toLocaleString(locale)})`
          : `🛍️ <b>Nhập số lượng bạn muốn mua</b> (Từ ${terms.minQuantity} đến ${maxQty.toLocaleString('vi-VN')})`,
      ];
      return safeEditOrReply(ctx, lines.join('\n'), kb);
    }

    const template = ui.english && !prod.description?.trim()
      ? ui.productDetailTemplate.replace('{{description}}\n\n', '') : ui.productDetailTemplate;
    const parts = productDetailParts(template, {
      emoji: settings.emoji || '🛍️', name: prod.name, description: prod.description ?? '',
      price: formatVnd(price, ui.currencyLabel), stock: stockText, warranty: warrantyText,
      remaining: unlimited ? '∞' : available.toLocaleString(locale) + tr(' sản phẩm', ''),
      sold: sold.toLocaleString(locale),
    });
    const html = parts.map(part => {
      const text = escapeHtml(part.text).replace(/\{\{(\d{1,20})\}\}/g, '<tg-emoji emoji-id="$1">🛍️</tg-emoji>');
      return part.bold ? `<b>${text}</b>` : text;
    }).join('');

    const buyLabel = ui.buyButtonPrefix === 'Mua' ? '💳 Mua ngay' : ui.buyButtonPrefix || '💳 Mua ngay';
    if (isOutOfStock && prod.stockMode === StockMode.ACCOUNT_POOL && settings.preorder && !checkoutNotice) {
      if (!buyer) kb.url(tr('Đặt trước trong chat riêng', 'Preorder in a private chat'), `https://t.me/${ctx.me.username}?start=product_${prod.id}`).row();
      else {
        const waiting = await deps.prisma.restockSubscription.findFirst({
          where: { botId, botUserId: buyer.id, productId, status: 'WAITING', preorderQuantity: { not: null } },
        });
        kb.text(waiting ? tr('Đổi số lượng đặt trước', 'Change preorder quantity') : tr('Đặt trước', 'Preorder'), 'pre:' + prod.id).row();
        if (waiting) kb.text(tr('Huỷ đặt trước × ', 'Cancel preorder × ') + waiting.preorderQuantity, 'unpre:' + prod.id).row();
      }
    } else if (isOutOfStock && (isSupplier || settings.orderForm)) kb.text(tr('🔄 Kiểm tra lại', '🔄 Check again'), `prod:${prod.id}`).row();
    else if (isOutOfStock) kb.text(withIcon('🔔', ui.restockButtonLabel), `restock:${prod.id}`).row();
    else if (canBuy) kb.text(buyLabel, `qty:${prod.id}`).row();
    if (prod.categoryId !== null) kb.text(withIcon('⬅️', ui.backCategoryLabel), `cat:${prod.categoryId}`);
    kb.text(ui.homeBtnLabel === 'Menu chính' ? '🏠 Menu chính' : ui.homeBtnLabel, 'menu:home');
    await safeEditOrReply(ctx, [html, terms.minQuantity > 1 ? tr(`Mua tối thiểu ${terms.minQuantity} sản phẩm.`, `Minimum quantity: ${terms.minQuantity}.`) : '',
      price < prod.priceVnd ? tr('Giá gốc <s>', 'Original price <s>') + formatVnd(prod.priceVnd, ui.currencyLabel) + '</s>' : '', checkoutNotice].filter(Boolean).join('\n\n'), kb);
  };

  const shareInvitation = async (ctx: Context) => {
    const [settings, ui] = await Promise.all([
      deps.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: communityFields }),
      getUi(ctx),
    ]);
    const { english } = ui;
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
    if (!inviter || !newcomer) return safeEditOrReply(ctx, ui.tr('Shop đang cập nhật quà mời bạn.', 'Referral rewards are being updated.'), new InlineKeyboard().text(withIcon('🏠', ui.homeBtnLabel), 'menu:home'));
    const code = await getShortInviteCode(deps.prisma, user);
    const link = `https://t.me/${ctx.me.username}?start=ref_${code}`;
    const message = english
      ? `🎁 Invite a friend\n\nYou receive: ${settings.inviterQuantity} × ${escapeHtml(inviter.name)}\nYour friend receives: ${settings.newcomerQuantity} × ${escapeHtml(newcomer.name)}\n\nYour invitation link:\n${link}`
      : `🎁 Mời bạn nhận quà\n\nBạn nhận: ${settings.inviterQuantity} × ${escapeHtml(inviter.name)}\nBạn mới nhận: ${settings.newcomerQuantity} × ${escapeHtml(newcomer.name)}\n\nLink mời của bạn:\n${link}`;
    await safeEditOrReply(ctx, message, new InlineKeyboard().url(ui.tr('Chia sẻ link mời', 'Share invitation link'), 'https://t.me/share/url?url=' + encodeURIComponent(link)).row().text(withIcon('🏠', ui.homeBtnLabel), 'menu:home'));
  };

  const sendQuickMenu = async (ctx: Context, config?: BotUiConfig) => {
    const ui = config ?? await getBotConfig();
    const english = await usesEnglish(ctx);
    await ctx.reply(english ? 'Choose an option below 👇' : 'Chọn chức năng bên dưới 👇', {
      reply_markup: quickMenu(ui, english).keyboard,
      disable_notification: true,
    });
  };

  const enter = async (ctx: Context) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    await deps.prisma.botUser.update({ where: { id: user.id }, data: { needsStart: false, pendingTarget: null } });
    if (await qualifyReferral(deps.prisma, botId, user.id)) await ctx.reply(translator(isEnglish(ctx, user.menuLanguage))('🎁 Đã ghi nhận lượt mời. Shop sẽ gửi quà cho hai bạn khi kho có đủ hàng.', '🎁 Referral recorded. Both rewards will be sent when stock is available.'));
    await sendQuickMenu(ctx);
    if (user.pendingTarget?.startsWith('product_')) return renderProduct(ctx, BigInt(user.pendingTarget.slice(8)));
    if (user.pendingTarget === 'api') return renderPartnerApi(ctx);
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
    const english = await usesEnglish(ctx);
    const tr = translator(english);
    if (!telegramCheckoutCode.test(code)) return ctx.reply(tr('Liên kết không hợp lệ. Hãy kiểm tra lại trên trình duyệt.', 'Invalid link. Check the link in your browser.'));
    // Web deep links run before the normal shop membership middleware.
    const settings = await deps.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: communityFields });
    if (settings.requireMembership && !await joinPrompt(ctx, settings, english)) {
      return ctx.reply(tr('Sau khi tham gia kênh, hãy mở lại liên kết xác nhận từ trang thanh toán.', 'After joining the channel, reopen the confirmation link on the checkout page.'));
    }
    const user = await upsertUser(ctx);
    if (user?.adminBlocked) return ctx.reply(tr('Tài khoản hiện không thể đặt hàng. Vui lòng liên hệ hỗ trợ.', 'This account cannot place orders. Please contact support.'));
    const linked = user && await linkShopCheckout(deps.prisma, botId, user.id, code);
    await ctx.reply(linked
      ? tr('Đã xác nhận tài khoản nhận hàng. Bạn có thể quay lại trình duyệt.', 'Delivery account confirmed. You can return to your browser.')
      : tr('Liên kết đã hết hạn hoặc đã được dùng. Hãy kiểm tra lại trên trình duyệt.', 'The link has expired or has already been used. Check your browser.'));
  });

  bot.use(async (ctx, next) => {
    if (!ctx.from) return next();
    const action = ctx.callbackQuery?.data;
    const groupText = translator(isEnglish(ctx));
    if (ctx.chat?.type !== 'private' && action && /^(?:pre:|unpre:|buy:|pay:|orders:|ord:|form:|ticket:|tickets:|deposit:|menu:deposit$)/.test(action)) {
      return acknowledgeCallback(ctx, { text: groupText('Mở chat riêng với bot để mua hàng, xem đơn hoặc nạp tiền.', 'Open a private chat with the bot to shop, view orders or deposit funds.'), show_alert: true });
    }
    const settings = await deps.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: communityFields });
    const start = ctx.hasCommand('start');
    if (ctx.chat?.type === 'private') {
      if (start) clearInput(ctx);
      else if (action) {
        searchUntil.delete(ctx.from.id);
        pendingDeposit.delete(`${botId}:${ctx.from.id}`);
      }
    }
    if (ctx.chat?.type !== 'private') {
      if (ctx.chat?.type === 'channel') return;
      if (settings.requireMembership) {
        if (start) await ctx.reply(groupText('Mở chat riêng với bot để xác nhận thành viên.', 'Open a private chat with the bot to verify your membership.'), {
          reply_markup: new InlineKeyboard().url(groupText('Mở bot', 'Open bot'), `https://t.me/${ctx.me.username}?start=shop`),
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
      if (!await joinPrompt(ctx, settings, isEnglish(ctx, user.menuLanguage))) {
        if (!user.needsStart) await deps.prisma.botUser.update({ where: { id: user.id }, data: { needsStart: true } });
        return;
      }
      if (confirming) {
        await ctx.reply(translator(isEnglish(ctx, user.menuLanguage))('✅ Bạn đã tham gia kênh.', '✅ You have joined the channel.'));
        return enter(ctx);
      }
      if (user.needsStart) return enter(ctx);
    }
    if (start || action === 'channel:check' || action === 'channel:begin') return enter(ctx);
    // A previously issued keyboard must not bypass today's deposit policy.
    // Customers can still submit proof for an existing deposit after the menu closes.
    if (action && /^deposit:(?:amount|pay|usdt):/.test(action)) {
      const [ui, buyer] = await Promise.all([getBotConfig(), user ?? upsertUser(ctx)]);
      // Old VND keyboards must never open a bank transfer after switching to English.
      if (isEnglish(ctx, buyer?.menuLanguage)) return renderDeposit(ctx);
      if (!buyer || buyer.adminBlocked || !ui.showDepositBtn || ctx.chat.id !== ctx.from.id) {
        return acknowledgeCallback(ctx, { text: 'Hiện không thể nạp tiền. Vui lòng liên hệ hỗ trợ.', show_alert: true });
      }
    }
    return next();
  });

  bot.callbackQuery(/^language:(vi|en)$/, async ctx => {
    if (ctx.chat?.type !== 'private') return acknowledgeCallback(ctx);
    const user = await upsertUser(ctx);
    if (!user) return acknowledgeCallback(ctx);
    clearInput(ctx);
    await deps.prisma.botUser.update({ where: { id: user.id }, data: { menuLanguage: ctx.match[1] } });
    const english = ctx.match[1] === 'en';
    languages.set(ctx, english);
    const ui = await getBotConfig();
    void ctx.api.setMyCommands(shopCommands(ui, english), { scope: { type: 'chat', chat_id: ctx.chat.id } })
      .catch(() => undefined);
    await sendQuickMenu(ctx, ui);
    return renderMainMenu(ctx);
  });

  // Run after the membership gate. The existing /start handler also handles deep links.
  bot.command(['menu', 'catalog', 'orders', 'deposit', 'support'], async ctx => {
    if (ctx.chat.type !== 'private') return;
    clearInput(ctx);
    const command = ctx.msg.text.split(/[\s@]/, 1)[0];
    if (command === '/menu') return renderMainMenu(ctx);
    if (command === '/catalog') {
      await upsertUser(ctx);
      return renderShopMenu(ctx);
    }
    const ui = await getBotConfig();
    if (command === '/orders' && ui.showOrdersBtn) return renderOrders(ctx);
    if (command === '/deposit' && ui.showDepositBtn) return renderDeposit(ctx);
    if (command === '/support' && ui.showWarrantyBtn) return renderWarranty(ctx);
    return renderMainMenu(ctx);
  });

  bot.command(['search', 'tim'], async ctx => {
    if (ctx.chat.type !== 'private' || !ctx.from) return;
    clearInput(ctx);
    const term = ctx.match.trim();
    if (term) return searchProducts(ctx, term);
    const english = await usesEnglish(ctx);
    const expires = Date.now() + 5 * 60_000;
    const id = ctx.from.id;
    searchUntil.set(id, expires);
    setTimeout(() => {
      if (searchUntil.get(id) === expires) searchUntil.delete(id);
    }, 5 * 60_000).unref();
    await ctx.reply(english ? 'Type a product name to search.' : 'Nhập tên sản phẩm bạn muốn tìm.', {
      reply_markup: new InlineKeyboard().text(english ? 'Cancel' : 'Huỷ tìm kiếm', 'menu:shop'),
    });
  });

  async function searchProducts(ctx: Context, query: string) {
    const term = query.trim().slice(0, 100);
    const [user, ui, matches] = await Promise.all([
      upsertUser(ctx), getUi(ctx),
      deps.prisma.product.findMany({
        where: { botId, isActive: true, isArchived: false, priceVnd: { gt: 0 },
          OR: [{ categoryId: null }, { category: { isActive: true } }],
          name: { contains: term, mode: 'insensitive' } },
        orderBy: [{ isFeatured: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }], take: 50,
      }),
    ]);
    const kb = new InlineKeyboard();
    let count = 0;
    for (const p of matches) {
      const terms = saleTerms(p, user?.groupId);
      if (ui.hideOutOfStock && formSoldOut(p.settingsJson)) continue;
      if (ui.hideOutOfStock && p.stockMode === StockMode.ACCOUNT_POOL && p.availableCount < terms.minQuantity &&
          !readProductSettings(p.settingsJson).preorder) continue;
      kb.text(formatProductBtn(ui, { ...p, priceVnd: salePrice(terms) }), 'prod:' + p.id).row();
      if (++count === 15) break;
    }
    const { english } = ui;
    kb.text(english ? 'Catalog' : 'Xem cửa hàng', 'menu:shop');
    const heading = english ? 'Products matching “' : 'Sản phẩm phù hợp với “';
    const empty = english ? 'No results. Try /search with another name.' : 'Không tìm thấy sản phẩm. Dùng /search để thử từ khoá khác.';
    return ctx.reply(count ? heading + term + '”' : empty, { reply_markup: kb });
  }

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

  bot.callbackQuery('ord:new', async ctx => {
    clearPendingQty(ctx);
    await acknowledgeCallback(ctx, { text: translator(await usesEnglish(ctx))('Đơn cũ vẫn được giữ đến hạn thanh toán.', 'Your previous order remains open until the payment deadline.') });
    await renderShopMenu(ctx, false, true);
  });

  bot.callbackQuery('menu:shop:refresh', async (ctx) => {
    clearPendingQty(ctx);
    await upsertUser(ctx);
    await renderShopMenu(ctx, true);
  });

  bot.callbackQuery('menu:deposit', ctx => renderDeposit(ctx));
  bot.callbackQuery('deposit:cancel', ctx => renderMainMenu(ctx));
  bot.callbackQuery(/^deposit:usd:(amount|UID|BSC|TRX|ETH):(\d+(?:\.\d{1,2})?):(\d+)$/, ctx =>
    renderDeposit(ctx, { input: ctx.match[2], rate: Number(ctx.match[3]),
      method: ctx.match[1] === 'amount' ? undefined : ctx.match[1] as BinanceMethod }));
  bot.callbackQuery(/^deposit:amount:(\d+)$/, async ctx => {
    const amount = Number(ctx.match[1]);
    if (!parseDepositAmount(String(amount))) return acknowledgeCallback(ctx);
    return renderDepositMethods(ctx, amount);
  });
  bot.callbackQuery(/^deposit:pay:qr:(\d+)$/, async ctx => {
    const amount = parseDepositAmount(ctx.match[1]);
    if (!amount) return acknowledgeCallback(ctx);
    const channel = await deps.prisma.paymentChannel.findFirst({
      where: { botId, ...domesticChannelWhere(), isActive: true }, orderBy: { id: 'desc' }, select: { id: true },
    });
    if (!channel || !ctx.from) return acknowledgeCallback(ctx, { text: 'VietQR đang tạm dừng.', show_alert: true });
    await acknowledgeCallback(ctx);
    return sendBankDeposit(ctx, channel.id, amount, await usesEnglish(ctx));
  });
  bot.callbackQuery(/^deposit:pay:binance:(\d+)$/, async ctx => {
    const amount = parseDepositAmount(ctx.match[1]);
    if (!amount) return acknowledgeCallback(ctx);
    return renderUsdtMethods(ctx, amount);
  });
  bot.callbackQuery(/^deposit:usdt:(UID|BSC|TRX|ETH):(\d+):(\d+)$/, async ctx => {
    const amount = parseDepositAmount(ctx.match[2]);
    const user = await upsertUser(ctx);
    if (!amount || !user) return acknowledgeCallback(ctx);
    await acknowledgeCallback(ctx);
    return sendBinanceDeposit(ctx, user.id, ctx.match[1] as BinanceMethod, amount, Number(ctx.match[3]), await usesEnglish(ctx));
  });
  // Old keyboards are kept safe and simply return to the new amount screen.
  bot.callbackQuery(/^deposit:(qr|momo|binance|UID|BSC|TRX)(?::\d+(?::\d+)?)?$/, ctx => renderDeposit(ctx));

  async function sendBinanceDeposit(ctx: Context, userId: bigint, method: BinanceMethod, amount: number, rate: number, english: boolean) {
    const tr = translator(english);
    let deposit;
    try {
      deposit = await createBinanceDeposit(deps.prisma, deps.crypto, botId, userId, method, amount, rate);
    } catch (error) {
      return ctx.reply(!english && error instanceof ConflictException ? error.message :
        tr('Chưa xác minh được nơi nhận USDT. Vui lòng thử lại sau.', 'Could not verify the deposit details. Please try again later.'),
      { reply_markup: new InlineKeyboard().text(tr('⬅️ Chọn lại', '⬅️ Choose again'), 'menu:deposit') });
    }
    const { text, ...options } = binanceDepositMessage(deposit, amount, english);
    if (method === 'UID') return ctx.reply(text, options);
    const qr = await QRCode.toBuffer(deposit.quote.walletAddress, { width: 480, margin: 4 });
    await ctx.replyWithPhoto(new InputFile(qr, 'usdt.png'), { caption: text, ...options });
  }

  bot.callbackQuery(/^deposit:ref:([1-9]\d{0,17})$/, async ctx => {
    if (ctx.chat?.type !== 'private' || ctx.chat.id !== ctx.from.id) return acknowledgeCallback(ctx);
    clearInput(ctx);
    const id = BigInt(ctx.match[1]);
    const english = await usesEnglish(ctx);
    const row = await deps.prisma.walletDeposit.findFirst({
      where: { id, user: { botId, telegramUserId: BigInt(ctx.from.id), adminBlocked: false }, channelId: null, transactionId: null },
      select: { binanceJson: true },
    });
    if (!row?.binanceJson) return acknowledgeCallback(ctx, {
      text: english ? 'Deposit unavailable or already credited.' : 'Yêu cầu không khả dụng hoặc đã được cộng ví.', show_alert: true,
    });
    await acknowledgeCallback(ctx);
    pendingDeposit.set(`${botId}:${ctx.from.id}`, { method: 'reference', id });
    const uid = (row.binanceJson as { method: string }).method === 'UID';
    await ctx.reply(english ? `Deposit #${id} · Send the ${uid ? 'Binance transaction ID' : 'TxID'} only. Never share a password or private key.`
      : `Nạp ví #${id} · Chỉ gửi ${uid ? 'mã giao dịch Binance' : 'TxID'}. Không gửi mật khẩu hoặc khóa ví.`,
    { reply_markup: new InlineKeyboard().text(english ? 'Cancel' : 'Huỷ', 'menu:deposit') });
  });

  async function sendBankDeposit(ctx: Context, channelId: bigint, amount: number, english: boolean) {
    const tr = translator(english);
    const channel = await deps.prisma.paymentChannel.findFirst({
      where: { id: channelId, botId, isActive: true, ...domesticChannelWhere() },
      select: { provider: true, bankBin: true, accountNumber: true, bankCode: true, accountHolder: true,
        bot: { select: { paymentSettingsJson: true } } },
    });
    if (!channel || !paymentSettings(channel.bot.paymentSettingsJson, 10).vietQrEnabled) {
      return ctx.reply(tr('VietQR đang tạm dừng. Vui lòng chọn lại phương thức nạp tiền.',
        'VietQR is unavailable. Please choose another deposit method.'),
      { reply_markup: new InlineKeyboard().text(tr('⬅️ Chọn lại', '⬅️ Choose again'), 'menu:deposit') });
    }
    const memo = 'NAP ' + ctx.from!.id;
    const payload = buildVietQrPayload({ ...channel, amountVnd: amount, memo });
    const caption = [
      '🏦 <b>VietQR · ' + escapeHtml(channel.bankCode) + '</b>',
      tr('Số tài khoản', 'Account') + ': <code>' + escapeHtml(channel.accountNumber) + '</code>',
      tr('Chủ tài khoản', 'Holder') + ': ' + escapeHtml(channel.accountHolder),
      tr('Nội dung CK', 'Memo') + ': <code>' + memo + '</code>',
      tr('Số tiền nạp', 'Deposit amount') + ': <b>' + formatVnd(amount) + '</b>', '',
      ...(channel.provider === 'THUEAPIBANK' ? [] : [tr(
        'Kênh này cần shop kiểm tra giao dịch. Giữ lại biên lai và không chuyển lần hai.',
        'The shop must verify this transfer. Keep the receipt and do not pay twice.',
      )]),
      tr('Dùng ứng dụng ngân hàng và giữ nguyên nội dung chuyển khoản. Liên hệ hỗ trợ nếu ví chưa được cộng tiền.',
        'Use your banking app and keep the memo unchanged. Contact support if your balance is not updated.'),
    ].join('\n');
    const photo = await vietQrPhoto(payload, channel.bankCode);
    return ctx.replyWithPhoto(photo, { caption, parse_mode: 'HTML', reply_markup: new InlineKeyboard()
      .text(tr('⬅️ Đổi số tiền', '⬅️ Change amount'), 'deposit:qr')
      .text(tr('💁 Hỗ trợ', '💁 Support'), 'menu:support') });
  }

  bot.callbackQuery('menu:language', async (ctx) => {
    clearPendingQty(ctx);
    if (ctx.chat?.type !== 'private') return acknowledgeCallback(ctx);
    const ui = await getUi(ctx);
    const { english } = ui;
    const kb = new InlineKeyboard()
      .text(english ? '🇻🇳 Tiếng Việt' : '✅ 🇻🇳 Tiếng Việt', 'language:vi')
      .text(english ? '✅ 🇬🇧 English' : '🇬🇧 English', 'language:en')
      .row()
      .text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await safeEditOrReply(
      ctx,
      english ? '🌐 <b>Language</b>\n\nChoose your preferred language below.' : '🌐 <b>Chọn ngôn ngữ / Choose Language</b>\n\nVui lòng chọn ngôn ngữ hiển thị bên dưới:',
      kb,
    );
  });

  bot.callbackQuery('menu:guide', async (ctx) => {
    clearPendingQty(ctx);
    const ui = await getUi(ctx);
    const { english } = ui;
    const kb = new InlineKeyboard()
      .text(ui.shopBtnLabel, 'menu:shop')
      .text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await safeEditOrReply(
      ctx,
      `<b>${english ? '⁉️ Shopping Guide' : '⁉️ Hướng dẫn sử dụng'}</b>\n\n${escapeHtml(ui.guideMessage)}`,
      kb,
    );
  });

  bot.callbackQuery('menu:support', async (ctx) => {
    clearPendingQty(ctx);
    const [ui, botRow] = await Promise.all([
      getUi(ctx),
      deps.prisma.bot.findUnique({ where: { id: botId }, select: { channelUrl: true } }),
    ]);
    const { english } = ui;
    const kb = new InlineKeyboard();
    if (ctx.chat?.type === 'private') {
      kb.text(ui.warrantyBtnLabel, 'tickets:help');
    }
    if (botRow?.channelUrl) {
      kb.url(withIcon('📣', ui.channelBtnLabel), botRow.channelUrl);
    }
    kb.row().text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await safeEditOrReply(
      ctx,
      `<b>${english ? '💁 Customer Support' : '💁 Hỗ trợ khách hàng'}</b>\n\n${escapeHtml(ui.supportContact)}`,
      kb,
    );
  });

  async function renderPartnerApi(ctx: Context, action = 'menu:api') {
    if (ctx.chat?.type !== 'private' || ctx.chat.id !== ctx.from?.id) {
      return acknowledgeCallback(ctx, { text: translator(await usesEnglish(ctx))('Mở chat riêng với bot để quản lý API Key.', 'Open a private chat with the bot to manage your API key.'), show_alert: true });
    }
    clearInput(ctx);
    const [ui, user] = await Promise.all([getUi(ctx), upsertUser(ctx)]);
    const { tr } = ui;
    const home = withIcon('🏠', ui.homeBtnLabel);
    const unavailable = () => safeEditOrReply(ctx,
      tr('API hiện không khả dụng cho tài khoản này. Vui lòng liên hệ hỗ trợ.', 'API access is unavailable. Please contact support.'),
      new InlineKeyboard().text(tr('Hỗ trợ', 'Support'), 'menu:support').text(home, 'menu:home'));
    if (!ui.showApiBtn || !user || user.adminBlocked) return unavailable();
    const { endpoint, docsUrl } = partnerLinks();
    // Old messages still send partner:docs. Refresh the panel with the new URL button.
    if (action.startsWith('partner:rotate:')) {
      return safeEditOrReply(ctx, tr('Đổi API Key? Key cũ sẽ mất hiệu lực ngay. Bạn cần cập nhật tất cả shop đang kết nối.',
        'Rotate your API key? The previous key will stop working immediately. Update all connected shops.'),
        new InlineKeyboard().text(tr('Xác nhận đổi key', 'Confirm rotation'), action.replace(':rotate:', ':confirm:'))
          .text(tr('Hủy', 'Cancel'), 'menu:api'));
    }
    const rotateId = action.startsWith('partner:confirm:') ? BigInt(action.split(':')[2]) : undefined;
    const credentials = await deps.partnerService.telegramCredentials(botId, user.id, rotateId);
    if (!credentials) return unavailable();
    const { token, tokenId, partnerId, balanceVnd, rotated } = credentials;
    const kb = new InlineKeyboard()
      .copyText(tr('📋 Sao chép key', '📋 Copy key'), token)
      .text(tr('🔄 Đổi API Key', '🔄 Rotate API key'), 'partner:rotate:' + tokenId).row();
    const docsLabel = tr('📘 Tài liệu API', '📘 API documentation');
    if (docsUrl) kb.url(docsLabel, docsUrl).row();
    if (ui.showDepositBtn) kb.text(ui.depositBtnLabel, 'menu:deposit').row();
    kb.text(ui.supportBtnLabel, 'menu:support').text(home, 'menu:home');
    await safeEditOrReply(ctx, [
      '<b>🔑 ' + tr('API Key của bạn', 'Your API key') + '</b>',
      '<code>' + escapeHtml(token) + '</code>',
      '💰 ' + tr('Số dư chung của bot và API', 'Shared bot and API balance') + ': <b>' + formatVnd(balanceVnd, 'VND') + '</b>\n' +
        tr('Mã ví', 'Wallet ID') + ': <code>' + partnerId + '</code>',
      endpoint && 'API: <code>' + escapeHtml(endpoint) + '</code>',
      ui.apiMessage && ui.apiMessage !== DEFAULT_BOT_UI_CONFIG.apiMessage && escapeHtml(ui.apiMessage.slice(0, 700)),
      rotated ? tr('✅ Key cũ đã mất hiệu lực. Hãy cập nhật key mới ở các shop đã kết nối.', '✅ Previous key revoked. Update your connected shops.')
        : tr('Giữ bí mật key. Đơn API trừ tiền trực tiếp từ ví của bạn trong bot.', 'Keep your key private. API purchases debit your bot wallet directly.'),
    ].filter(Boolean).join('\n\n'), kb);
  }

  bot.callbackQuery(/^(?:menu:api|partner:docs|partner:(?:rotate|confirm):[1-9]\d{0,18})$/, ctx =>
    renderPartnerApi(ctx, ctx.callbackQuery.data));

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

  bot.callbackQuery(/^(pre|unpre):(\d+)$/, async ctx => {
    clearPendingQty(ctx);
    const user = await upsertUser(ctx);
    if (!user || ctx.chat?.type !== 'private') return;
    const tr = translator(isEnglish(ctx, user.menuLanguage));
    const productId = BigInt(ctx.match[2]);
    if (ctx.match[1] === 'unpre') {
      await deps.ordersService.preorder(botId, user.id, productId, 0);
      return renderProduct(ctx, productId);
    }
    const p = await deps.prisma.product.findFirst({ where: { id: productId, botId, isActive: true, isArchived: false } });
    const s = readProductSettings(p?.settingsJson);
    if (!p || !s.preorder || p.availableCount >= s.minQuantity) return renderProduct(ctx, productId);
    pendingQtyProductByUser.set(`${botId}:${ctx.from.id}`, { productId, minQty: s.minQuantity, maxQty: p.maxQuantityPerOrder, preorder: true });
    return safeEditOrReply(ctx, tr(`Nhập số lượng đặt trước từ ${s.minQuantity} đến ${p.maxQuantityPerOrder}. Bạn chưa phải trả tiền. Khi hàng về, bot sẽ mời bạn xác nhận giá và thanh toán.`, `Enter a preorder quantity from ${s.minQuantity} to ${p.maxQuantityPerOrder}. No payment is due now. When stock arrives, you can confirm the price and pay.`),
      new InlineKeyboard().text(tr('Quay lại', 'Back'), 'prod:' + productId));
  });

  bot.callbackQuery(/^restock:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const productId = BigInt(ctx.match[1]);

    const tr = translator(isEnglish(ctx, user.menuLanguage));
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
      text: tr('Đã đăng ký. Bot sẽ nhắn ngay khi có hàng về.', 'We will notify you when this product is back in stock.'),
      show_alert: true,
    });
  });

  async function renderPaymentMethods(
    ctx: Context,
    user: { id: bigint; pointsBalance: bigint; groupId: bigint | null },
    productId: bigint,
    quantity: number,
    preserveReceipt = false,
    chooseUsdt = false,
  ) {
    clearPendingQty(ctx);
    const [ui, prod, botRow, channel] = await Promise.all([
      getUi(ctx),
      deps.prisma.product.findFirst({
        where: { id: productId, botId, isActive: true, isArchived: false },
        include: { category: { select: { isActive: true } } },
      }),
      deps.prisma.bot.findUnique({ where: { id: botId }, select: { paymentSettingsJson: true } }),
      getCheckoutChannel(),
    ]);
    const { tr } = ui;
    const form = readProductSettings(prod?.settingsJson).orderForm;
    if (!prod || prod.category?.isActive === false || prod.priceVnd <= 0n
      || (prod.stockMode === StockMode.INFINITE && !form && !prod.infiniteContentEncrypted)) {
      if (ctx.callbackQuery) return acknowledgeCallback(ctx, { text: tr('Sản phẩm không còn tồn tại.', 'This product is no longer available.'), show_alert: true });
      return ctx.reply(tr('Sản phẩm hiện tạm ngưng giao dịch hoặc không tồn tại.', 'This product is unavailable.'));
    }
    const isSupplier = prod.stockMode === StockMode.SUPPLIER_API;
    const available = isSupplier
      ? await deps.ordersService.availableFromSupplier(prod, prod.maxQuantityPerOrder).catch(() => 0)
      : prod.availableCount;
    const maxQty = prod.stockMode === StockMode.INFINITE
      ? Math.min(form?.remaining ?? Infinity, prod.maxQuantityPerOrder)
      : Math.min(available, prod.maxQuantityPerOrder);
    const terms = saleTerms(prod, user.groupId);
    if (!Number.isSafeInteger(quantity) || quantity < terms.minQuantity || quantity > maxQty) {
      const msg = maxQty >= terms.minQuantity
        ? tr(`Số lượng hợp lệ từ ${terms.minQuantity} đến ${maxQty}. Vui lòng chọn lại.`, `Enter a quantity between ${terms.minQuantity} and ${maxQty}.`)
        : tr('Sản phẩm hiện đã hết hàng.', 'This product is out of stock.');
      if (ctx.callbackQuery) return acknowledgeCallback(ctx, { text: msg, show_alert: true });
      return ctx.reply(msg);
    }

    const unitPrice = salePrice(terms, quantity);
    const totalVnd = unitPrice * BigInt(quantity);
    const settings = paymentSettings(botRow?.paymentSettingsJson ?? null, 10);
    const binanceReady = isBinanceReady(settings) && !!binanceCredentials(botId, botRow?.paymentSettingsJson, deps.crypto);
    const usdt = binanceReady ? formatUsdtAmount(totalVnd, settings.usdtRateVnd!) : null;
    const kb = new InlineKeyboard();
    if (chooseUsdt) {
      if (!usdt) return acknowledgeCallback(ctx, { text: tr('Thanh toán USDT đang tạm dừng.', 'USDT payments are temporarily unavailable.'), show_alert: true });
      for (const route of settings.binanceRoutes.filter(r => r.enabled)) {
        addBinanceButton(kb, route.method, `buy:${prod.id}:${quantity}:${route.method}:${unitPrice}`);
      }
      kb.text(tr('⬅️ Quay lại', '⬅️ Back'), `pay:${prod.id}:${quantity}`);
      return safeEditOrReply(ctx, [
        tr('🟡 <b>Chọn cách thanh toán USDT</b>', '🟡 <b>Choose a USDT payment method</b>'), '',
        `${escapeHtml(prod.name)} × ${quantity}`,
        `${tr('Tổng tiền', 'Total')}: <b>${usdt} USDT</b> (${formatVnd(totalVnd, ui.currencyLabel)})`,
        '', tr('Binance ID dùng để chuyển nội bộ. Nếu chuyển từ ví, chọn đúng mạng gửi.', 'Use Binance ID for internal transfers. For wallet transfers, select the correct network.'),
      ].join('\n'), kb);
    }
    let methodCount = 0;

    if (settings.walletEnabled) {
      kb.text(`💰 ${tr('Số dư', 'Balance')} (${formatVnd(user.pointsBalance, ui.currencyLabel)})`, `buy:${prod.id}:${quantity}:bal:${unitPrice}`).row();
      methodCount++;
    }
    if (settings.vietQrEnabled && channel) {
      kb.text(tr('🏦 Chuyển khoản ngân hàng (VietQR)', '🏦 Bank transfer (VietQR)'), `buy:${prod.id}:${quantity}:qr:${unitPrice}`).row();
      methodCount++;
      if (momoAmountsEnabled(channel)) {
        kb.text(tr('🟣 MoMo (+1–99đ)', '🟣 MoMo (+1–99 VND)'), `buy:${prod.id}:${quantity}:momo:${unitPrice}`).row();
        methodCount++;
      }
    }
    if (binanceReady && usdt) {
      kb.text(`🟡 Binance / USDT (${usdt} USDT)`, `buy:${prod.id}:${quantity}:binance`).row();
      methodCount++;
    }
    kb.text(tr('⬅️ Đổi số lượng', '⬅️ Change quantity'), `qty:${prod.id}`).text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');

    const lines = [
      tr('💳 <b>Chọn phương thức thanh toán</b>', '💳 <b>Choose a payment method</b>'),
      '',
      `<b>${tr('Sản phẩm', 'Product')}:</b> ${escapeHtml(prod.name)}`,
      `<b>${tr('Số lượng', 'Quantity')}:</b> ${quantity}`,
      ...(unitPrice < prod.priceVnd ? [`${tr('Đơn giá', 'Unit price')}: <s>${formatVnd(prod.priceVnd, ui.currencyLabel)}</s> ${formatVnd(unitPrice, ui.currencyLabel)} · ${tr('Tiết kiệm', 'You save')} ${formatVnd((prod.priceVnd - unitPrice) * BigInt(quantity), ui.currencyLabel)}`] : []),
      `<b>${tr('Tổng tiền', 'Total')}:</b> <b>${escapeHtml(formatVnd(totalVnd, ui.currencyLabel))}</b>`,
    ];
    if (settings.walletEnabled) {
      lines.push(`<b>${tr('Số dư hiện tại', 'Current balance')}:</b> ${escapeHtml(formatVnd(user.pointsBalance, ui.currencyLabel))}`);
    }
    if (usdt) lines.push(`<b>${tr('Quy đổi USDT', 'USDT equivalent')}:</b> ~${usdt} USDT`);
    if (settings.vietQrEnabled && channel && momoAmountsEnabled(channel)) {
      lines.push(tr('Chuyển khoản ngân hàng giữ nguyên giá. MoMo cộng 1–99đ để nhận diện đơn. Chuyển đúng số tiền trên QR.', 'Bank transfers use the listed price. MoMo adds 1–99 VND to identify the order. Pay the exact amount shown on the QR code.'));
    }
    if (methodCount === 0) lines.push('', tr('⚠️ Hiện shop chưa bật phương thức thanh toán nào.', '⚠️ No payment methods are available.'));

    if (preserveReceipt) {
      await acknowledgeCallback(ctx);
      await ctx.reply(lines.join('\n'), { parse_mode: 'HTML', reply_markup: kb });
      return;
    }
    await safeEditOrReply(ctx, lines.join('\n'), kb);
  }

  // Existing “Mua lại” buttons carry the product and quantity only.
  bot.callbackQuery(/^(?:pay|buy):(\d+):(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    await renderPaymentMethods(ctx, user, BigInt(ctx.match[1]), Number(ctx.match[2]), ctx.match[0].startsWith('buy:'));
  });

  bot.callbackQuery(/^buy:(\d+):(\d+):(qr|momo|bal|binance|UID|BSC|TRX|ETH)(?::(\d+))?$/, async (ctx) => {
    clearPendingQty(ctx);
    const productId = BigInt(ctx.match[1]);
    const user = await upsertUser(ctx);
    if (!user) return;

    const english = isEnglish(ctx, user.menuLanguage);
    const tr = translator(english);
    const quantity = Number(ctx.match[2]);
    const method = ctx.match[3] as 'qr' | 'momo' | 'bal' | 'binance' | BinanceMethod;
    if (method === 'binance') return renderPaymentMethods(ctx, user, productId, quantity, false, true);
    const binance = method === 'qr' || method === 'momo' || method === 'bal' ? undefined : method;
    const isQr = method === 'qr' || method === 'momo';
    // A new picker can place the same order immediately. Repeated taps on one
    // picker must still resolve to the same checkout, even across time buckets.
    const pickerId = ctx.callbackQuery.message?.message_id ?? ctx.callbackQuery.id;
    const idempotencyKey = `tg:${user.id}:${productId}:${quantity}:checkout:msg:${pickerId}`;

    try {
      if (method === 'bal') {
        // Pre-upgrade buttons have no quote. Show a fresh price before charging.
        if (!ctx.match[4]) return renderPaymentMethods(ctx, user, productId, quantity, false);
        const { order } = await deps.ordersService.createAndPayWithBalance({
          quotedUnitPriceVnd: BigInt(ctx.match[4]),
          botId,
          botUserId: user.id,
          productId,
          quantity,
          idempotencyKey,
        });
        await safeEditOrReply(ctx, tr('⏳ Đang xử lý giao dịch...', '⏳ Processing payment…'), new InlineKeyboard());
        const statusMsgId = ctx.callbackQuery.message?.message_id;
        if (statusMsgId) {
          await deps.prisma.order.updateMany({
            where: { id: order.id, status: OrderStatus.PAID },
            data: { paymentMessageId: statusMsgId },
          });
        }
        // The paid order's DELIVERY_FORM job sends the prompt even if this callback times out.
        return;
      }

      const channel = isQr ? await getCheckoutChannel() : null;
      if (isQr && !channel) {
        await acknowledgeCallback(ctx, {
          text: tr('Thanh toán chuyển khoản (VietQR) hiện tạm gián đoạn. Vui lòng thử lại sau hoặc chọn phương thức khác.', 'VietQR is temporarily unavailable. Try later or choose another payment method.'),
          show_alert: true,
        });
        return;
      }
      const order = await deps.ordersService.createAndReserve({
        botId,
        botUserId: user.id,
        productId,
        quantity,
        quotedUnitPriceVnd: ctx.match[4] ? BigInt(ctx.match[4]) : undefined,
        paymentChannelId: channel?.id,
        qrMethod: isQr ? (method === 'momo' ? 'MOMO' : 'BANKING') : undefined,
        binance,
        idempotencyKey,
      });

      await renderOrder(ctx, user.id, order.id);
      const question = deliveryStep(order);
      if (question && awaitingPayment(order)) await requestDeliveryAnswer(ctx, order.orderCode, question.prompt, english);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Không thể tạo đơn';
      const msg = !english ? reason
        : reason.includes('Số dư tài khoản không đủ') ? 'Insufficient balance. Deposit funds or choose another payment method.'
        : reason.includes('Giá đã thay đổi') ? 'The price has changed. Reopen the product to confirm the new price.'
        : 'Unable to complete checkout. Check My Orders before trying again or contact support.';
      await acknowledgeCallback(ctx, { text: msg.slice(0, 190), show_alert: true });
    }
  });

  const findOwnedOrder = (userId: bigint, orderId: bigint) => deps.prisma.order.findFirst({
    where: { id: orderId, botId, botUserId: userId, ...customerOrders },
    include: { allocations: { select: { allocatedVnd: true } } },
  });
  const awaitingPayment = (order: { status: OrderStatus; reservedUntil: Date | null }) =>
    order.status === OrderStatus.PENDING_PAYMENT && (!order.reservedUntil || order.reservedUntil > new Date());
  const paidSoFar = (order: { allocations: { allocatedVnd: bigint }[] }) =>
    order.allocations.reduce((sum, a) => sum + a.allocatedVnd, 0n);
  const navigationRow = (kb: InlineKeyboard, ui: BotUiConfig, page = 1) =>
    kb.text(withIcon('📦', ui.ordersBtnLabel), page > 1 ? `orders:page:${page}` : 'orders:list')
      .text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');

  bot.callbackQuery(/^ord:chk:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const tr = translator(isEnglish(ctx, user.menuLanguage));
    const orderId = BigInt(ctx.match[1]);
    const order = await findOwnedOrder(user.id, orderId);
    if (!order) return acknowledgeCallback(ctx, { text: tr('Không tìm thấy đơn hàng', 'Order not found') });
    // Reopen an invoice whose separate UID message or QR was not recorded.
    const usdt = binanceInvoice(order);
    const paymentShown = (!order.paymentChannelId && order.paymentMethod !== 'BINANCE_USDT') || order.paymentMessageId !== null;
    if (usdt?.method && awaitingPayment(order) && paymentShown) {
      return acknowledgeCallback(ctx, { show_alert: true,
        text: tr(`Shop chưa xác nhận đơn ${order.orderCode}. Nếu đã chuyển, gửi mã giao dịch qua Liên hệ hỗ trợ. Không chuyển lại.`, `Order ${order.orderCode} is unconfirmed. If you paid, send your transaction ID via Contact support. Do not pay again.`) });
    }
    if (!usdt && awaitingPayment(order) && paidSoFar(order) === 0n && paymentShown) {
      const minutes = order.reservedUntil
        ? Math.max(1, Math.ceil((order.reservedUntil.getTime() - Date.now()) / 60_000)) : null;
      return acknowledgeCallback(ctx, {
        show_alert: true,
        text: [tr(`⏳ Chưa nhận được tiền khớp với đơn ${order.orderCode}.`, `⏳ No matching payment for order ${order.orderCode} yet.`),
          tr('Nếu đã bị trừ tiền, đừng chuyển lại. Bấm Liên hệ hỗ trợ và gửi biên lai.', 'If charged, do not pay again. Tap Contact support and send your receipt.'),
          minutes ? tr(`Còn ${minutes} phút để thanh toán.`, `${minutes} min left to pay.`) : ''].filter(Boolean).join('\n'),
      });
    }
    await renderOrder(ctx, user.id, orderId);
  });

  bot.callbackQuery(/^ord:cancel:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const tr = translator(isEnglish(ctx, user.menuLanguage));
    const orderId = BigInt(ctx.match[1]);
    const order = await findOwnedOrder(user.id, orderId);
    if (!order) return acknowledgeCallback(ctx, { text: tr('Không tìm thấy đơn hàng', 'Order not found') });
    if (!awaitingPayment(order) || paidSoFar(order) > 0n) {
      await renderOrder(ctx, user.id, orderId);
      return;
    }
    const kb = new InlineKeyboard()
      .text(tr('✅ Xác nhận huỷ', '✅ Confirm cancellation'), `ord:cancelok:${order.id}`)
      .text(tr('↩️ Không huỷ', '↩️ Keep order'), `ord:view:${order.id}`);
    const prompt = binanceInvoice(order)
      ? tr(`Huỷ đơn ${order.orderCode}? Nếu đã gửi USDT, hãy giữ đơn và liên hệ hỗ trợ. Huỷ đơn không thể thu hồi tiền đã chuyển.`, `Cancel order ${order.orderCode}? If you already sent USDT, keep the order and contact support. Cancelling cannot reverse a transfer.`)
      : tr(`Bạn chắc chắn muốn huỷ đơn ${order.orderCode}?\nSau khi huỷ, mã QR hết hiệu lực. Vui lòng không chuyển khoản cho đơn này nữa.`, `Cancel order ${order.orderCode}?\nThe QR code will expire. Do not pay for this order after cancelling.`);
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
    const tr = translator(isEnglish(ctx, user.menuLanguage));
    const orderId = BigInt(ctx.match[1]);
    const owned = await findOwnedOrder(user.id, orderId);
    if (!owned) return acknowledgeCallback(ctx, { text: tr('Không tìm thấy đơn hàng', 'Order not found') });
    if (!awaitingPayment(owned)) {
      await renderOrder(ctx, user.id, orderId);
      return;
    }

    try {
      await deps.ordersService.cancelOrder(orderId);
      const ui = await getUi(ctx);
      const usdt = owned.paymentMethod === 'BINANCE_USDT';
      const kb = usdt ? new InlineKeyboard().text(tr('💬 Liên hệ hỗ trợ', '💬 Contact support'), `ord:help:${owned.id}`).row()
        : new InlineKeyboard().text(tr('🔁 Mua lại', '🔁 Buy again'), `buy:${owned.productId}:${owned.quantity}`).row();
      const warning = usdt ? tr('\nKhông chuyển USDT cho đơn này. Nếu đã gửi, hãy liên hệ hỗ trợ và cung cấp mã giao dịch.', '\nDo not send USDT for this order. If you already paid, contact support with your transaction ID.') : '';
      await safeEditOrReply(ctx, tr(`Đơn hàng <b>${escapeHtml(owned.orderCode)}</b> đã được huỷ.${warning}`, `Order <b>${escapeHtml(owned.orderCode)}</b> has been cancelled.${warning}`), navigationRow(kb, ui));
      const current = ctx.callbackQuery.message?.message_id;
      if (isPhotoCallback(ctx)) await ctx.deleteMessage().catch(() => undefined);
      if (owned.paymentMessageId && owned.paymentMessageId !== current && ctx.chat) {
        await ctx.api.deleteMessage(ctx.chat.id, owned.paymentMessageId).catch(() => undefined);
      }
    } catch (err) {
      const msg = tr(err instanceof Error ? err.message : 'Không thể huỷ đơn', 'Unable to cancel. Check the order status or contact support.');
      await acknowledgeCallback(ctx, { text: msg.slice(0, 190), show_alert: true });
    }
  });

  bot.callbackQuery(/^ord:help:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const order = await findOwnedOrder(user.id, BigInt(ctx.match[1]));
    const ui = await getUi(ctx);
    const { tr } = ui;
    if (!order) return acknowledgeCallback(ctx, { text: tr('Không tìm thấy đơn hàng', 'Order not found') });
    await acknowledgeCallback(ctx);
    await ctx.reply([
      tr(`💬 <b>Hỗ trợ đơn ${escapeHtml(order.orderCode)}</b>`, `💬 <b>Support for order ${escapeHtml(order.orderCode)}</b>`),
      escapeHtml(ui.supportContact),
      '',
      binanceInvoice(order)
        ? tr('Bấm <b>Gửi yêu cầu hỗ trợ</b> rồi gửi mã giao dịch Binance hoặc TxID, mạng, số USDT và thời gian chuyển. Không gửi mật khẩu hoặc khóa ví.', 'Tap <b>Open a ticket</b> and send your Binance transaction ID or TxID, network, USDT amount and transfer time. Never share passwords or private keys.')
        : tr('Đã chuyển khoản nhưng chưa nhận được hàng? Bấm <b>Gửi yêu cầu hỗ trợ</b> rồi nhắn thời gian, số tiền và ngân hàng bạn đã chuyển.', 'Paid but still waiting for delivery? Tap <b>Open a ticket</b> and send the transfer time, amount and bank.'),
    ].join('\n'), {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text(tr('📝 Gửi yêu cầu hỗ trợ', '📝 Open a ticket'), `ticket:open:${order.id}`),
    });
  });

  bot.callbackQuery(/^orders:(?:list|page:(\d+))$/, ctx => renderOrders(ctx, Number(ctx.match[1] ?? 1)));

  async function renderOrders(ctx: Context, requestedPage = 1) {
    const user = await upsertUser(ctx);
    if (!user) return;

    const where = { botId, botUserId: user.id, ...customerOrders };
    const [ui, total] = await Promise.all([
      getUi(ctx),
      deps.prisma.order.count({ where }),
    ]);
    const labels = ui.english ? englishOrderLabels : customerOrderLabels;
    const { page, pages, skip, take, navigation } = orderListPage(total, requestedPage, ui.english);
    const orders = await deps.prisma.order.findMany({
      where, skip, take,
      orderBy: { id: 'desc' },
      select: { id: true, orderCode: true, productSnapshotJson: true, status: true, reservedUntil: true },
    });

    const kb = new InlineKeyboard();
    for (const o of orders) {
      const snap = o.productSnapshotJson as { name?: string };
      const status = o.status === 'PENDING_PAYMENT' && !awaitingPayment(o) ? 'EXPIRED' : o.status;
      kb.text(
        `${o.orderCode} · ${labels[status]} · ${snap.name ?? ''}`.slice(0, 64),
        `ord:view:${o.id}${page > 1 ? ':' + page : ''}`,
      ).row();
    }
    for (const button of navigation) kb.text(button.label, button.data);
    if (navigation.length) kb.row();
    kb.text(ui.homeBtnLabel, 'menu:home');

    const text = ui.english
      ? orders.length > 0
        ? `<b>My Orders${pages > 1 ? ' · Page ' + page + '/' + pages : ''}</b>\nSelect an order to view its details or retrieve your purchase.`
        : 'You have no orders yet.'
      : orders.length > 0
        ? `<b>Đơn hàng của bạn${pages > 1 ? ' · Trang ' + page + '/' + pages : ''}</b>\nBấm vào đơn để xem chi tiết hoặc lấy lại tài khoản:`
        : 'Bạn chưa có đơn hàng nào.';
    await safeEditOrReply(ctx, text, kb);
  }

  async function renderOrder(ctx: Context, botUserId: bigint, orderId: bigint, page = 1) {
    const [ui, order] = await Promise.all([
      getUi(ctx),
      deps.prisma.order.findFirst({
        where: { id: orderId, botId, botUserId, ...customerOrders },
        include: {
          product: true,
          deliveryContent: true,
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
    const { tr, english, locale } = ui;
    if (!order) {
      await acknowledgeCallback(ctx, { text: tr('Không tìm thấy đơn hàng', 'Order not found') });
      return;
    }

    const labels = english ? englishOrderLabels : customerOrderLabels;
    const snap = order.productSnapshotJson as DeliverySnapshot & { name?: string; stockMode?: StockMode };
    const purchase = order.supplierPurchase;
    const pending = order.status === OrderStatus.PENDING_PAYMENT;
    const expired = pending && !!order.reservedUntil && order.reservedUntil <= new Date();
    const review = tr('Đã thanh toán · Shop đang kiểm tra', 'Paid · Under review');
    let status = expired ? labels.EXPIRED : labels[order.status];
    if (order.status === OrderStatus.PAID) {
      status = snap.deliveryPrompt && !order.deliveryAnswer
        ? tr('Đã thanh toán · Chờ thông tin nhận hàng', 'Paid · Awaiting delivery details')
        : purchase?.status === 'REVIEW' ? review : tr('Đã thanh toán · Chờ giao hàng', 'Paid · Awaiting delivery');
    } else if (order.status === 'EXCEPTION' && order.paidAt) status = review;
    let lines = [
      `<b>${tr('Đơn hàng', 'Order')} ${escapeHtml(order.orderCode)}</b>`,
      `${tr('Sản phẩm', 'Product')}: ${escapeHtml(snap.name ?? order.product.name)} × ${order.quantity}`,
      `${tr('Tổng tiền', 'Total')}: <b>${formatVnd(order.totalVnd, ui.currencyLabel)}</b>`,
      `${tr('Trạng thái', 'Status')}: <b>${status}</b>`,
    ];

    if (order.warrantyExpiresAt) {
      lines.push(
        `${tr('Hạn bảo hành', 'Warranty expires')}: ${order.warrantyExpiresAt.toLocaleString(locale, { timeZone: 'Asia/Ho_Chi_Minh' })}`,
      );
    }

    const kb = new InlineKeyboard();
    const invoice = order.paymentChannel && vietQrPaymentDetails(order);
    const bank = invoice?.payable ? order.paymentChannel : null;
    // The MoMo identifier is valid only for the original total. A partial
    // payment needs a bank transfer with the order code for the remainder.
    const momoOffset = invoice?.paidVnd === 0n ? invoice.momoOffsetVnd : 0;
    const usdt = order.paymentMethod === 'BINANCE_USDT';
    const snapshot = binanceInvoice(order);
    const binance = usdt && pending && !expired && order.reservedUntil && snapshot?.method ? snapshot : undefined;
    const closed = expired || order.status === 'EXPIRED' || order.status === 'CANCELLED';
    const unavailable = usdt && pending && !expired && !binance;
    if (bank && invoice) {
      const due = escapeHtml(formatVnd(invoice.dueVnd, ui.currencyLabel));
      lines = [
        momoOffset ? tr('🟣 <b>Thanh toán MoMo</b>', '🟣 <b>MoMo payment</b>') : tr('🏦 <b>Chuyển khoản ngân hàng (VietQR)</b>', '🏦 <b>Bank transfer (VietQR)</b>'),
        '',
        `${tr('Mã đơn', 'Order ID')}: <b>#${escapeHtml(order.orderCode)}</b>`,
        `${tr('Sản phẩm', 'Product')}: ${escapeHtml(snap.name ?? order.product.name)}`,
        `${tr('Số lượng', 'Quantity')}: ${order.quantity}`,
        ...(invoice.paidVnd > 0n ? [
          `${tr('Tổng đơn', 'Order total')}: ${escapeHtml(formatVnd(order.totalVnd, ui.currencyLabel))}`,
          `${tr('Đã nhận', 'Received')}: ${escapeHtml(formatVnd(invoice.paidVnd, ui.currencyLabel))}`,
        ] : []),
        '',
        tr('ℹ️ <b>Thông tin chuyển khoản:</b>', 'ℹ️ <b>Transfer details:</b>'),
        `🏦 ${tr('Ngân hàng', 'Bank')}: ${escapeHtml(bank.bankCode)}`,
        `🔢 ${tr('Số tài khoản', 'Account number')}: <code>${escapeHtml(bank.accountNumber)}</code>`,
        `👤 ${tr('Chủ tài khoản', 'Account holder')}: ${escapeHtml(bank.accountHolder)}`,
        `💰 ${invoice.paidVnd > 0n ? tr('Còn phải trả', 'Balance due') : tr('Số tiền', 'Amount')}: <b>${due}</b>`,
        `📝 ${tr('Nội dung CK', 'Transfer memo')}: <code>${escapeHtml(invoice.transferContent)}</code>`,
      ];
    } else if (binance) {
      lines = [
        tr('🟡 <b>Thanh toán Binance (USDT)</b>', '🟡 <b>Binance payment (USDT)</b>'),
        '',
        `${tr('Mã đơn', 'Order ID')}: <b>#<code>${escapeHtml(order.orderCode)}</code></b>`,
        `${tr('Sản phẩm', 'Product')}: ${escapeHtml(snap.name ?? order.product.name)} × ${order.quantity}`,
        `${tr('Tổng tiền', 'Total')}: <b>${escapeHtml(formatVnd(order.totalVnd, ui.currencyLabel))}</b>`,
        `${tr('Số tiền USDT', 'USDT amount')}: <b><code>${escapeHtml(binance.usdtAmount)}</code> USDT</b> (1 USDT = ${escapeHtml(formatVnd(BigInt(binance.usdtRateVnd), ui.currencyLabel))})`,
        '',
        tr('ℹ️ <b>Thông tin nhận USDT:</b>', 'ℹ️ <b>USDT payment details:</b>'),
      ];
      // Keep the destination only on the separately tracked message, never on a reusable menu.
      if (binance.walletAddress) {
        lines.push(`${tr('Mạng', 'Network')}: <b>${escapeHtml(binance.network)}</b>`);
        lines.push(tr('⚠️ Chỉ gửi USDT trên đúng mạng ghi trên hóa đơn. Phí rút do người gửi trả. Kiểm tra số tiền thực nhận sau phí.', '⚠️ Send USDT only on the specified network. You cover withdrawal fees. Check the amount the recipient will receive after fees.'));
      } else {
        lines.push(tr('Kiểm tra Binance ID và hạn thanh toán trong tin nhắn riêng của đơn này.', 'Check the Binance ID and payment deadline in the separate message for this order.'));
      }
    } else if (usdt && (closed || unavailable)) {
      lines.push('', tr('Không chuyển USDT cho đơn này. Nếu đã chuyển, hãy liên hệ hỗ trợ và gửi mã giao dịch hoặc TxID.', 'Do not send USDT for this order. If you already paid, contact support with your transaction ID or TxID.'));
    } else if (order.status === 'EXCEPTION') {
      lines.push('', tr('Không chuyển thêm tiền. Liên hệ hỗ trợ để kiểm tra việc giao hàng hoặc hoàn tiền.', 'Do not send more money. Contact support about delivery or a refund.'));
    } else if (pending && !expired && !order.paymentChannelId) {
      lines.push('', escapeHtml(ui.paymentGuide));
    }
    const deadline = pending && !expired && order.reservedUntil
      ? `${tr('Hạn thanh toán', 'Payment deadline')}: ${order.reservedUntil.toLocaleString(locale, { timeZone: 'Asia/Ho_Chi_Minh' })}` : '';
    if ((bank || binance) && deadline && order.reservedUntil) {
      const remainingMinutes = Math.max(1, Math.ceil((order.reservedUntil.getTime() - Date.now()) / 60_000));
      lines.push('', tr(`🔴 Đơn hàng sẽ hết hạn sau ${remainingMinutes} phút.`, `🔴 This order expires in ${remainingMinutes} min.`));
      if (binance) lines.push(english
        ? `After paying, send your ${binance.walletAddress ? 'TxID' : 'Binance transaction ID'} and order code via Contact support. Do not pay again.`
        : 'Sau khi chuyển, gửi ' + (binance.walletAddress ? 'TxID' : 'mã giao dịch Binance')
        + ' kèm mã đơn qua Liên hệ hỗ trợ để shop đối soát. Không chuyển lại.');
    }
    else if (deadline) lines.push(deadline);
    const sourceIsPhoto = isPhotoCallback(ctx);
    const usdtAddress = binance?.method && binance.walletAddress;
    const renderQr = (bank && invoice) || usdtAddress;
    if (bank && momoOffset) {
      lines.push(tr(`Tổng tiền đã bao gồm ${momoOffset}đ định danh đơn. Quét QR bằng MoMo, chuyển đúng số tiền và không làm tròn.`, `The total includes ${momoOffset} VND to identify this order. Scan the QR code with MoMo and pay the exact amount without rounding.`));
    } else if (bank) {
      lines.push(tr('Quét mã QR bên dưới bằng ứng dụng ngân hàng. Giữ nguyên mã đơn trong nội dung chuyển khoản để bot tự giao hàng. Ví điện tử có thể làm mất mã đơn.', 'Scan the QR code with your banking app. Keep the order code in the memo for automatic delivery. E-wallets may remove it.'));
    }

    if (order.status === OrderStatus.DELIVERED) {
      if (purchase?.expiresAt) lines.push(tr('Hạn sớm nhất: ', 'Earliest expiry: ') + purchase.expiresAt.toLocaleString(locale, { timeZone: 'Asia/Ho_Chi_Minh' }));
      if (snap.orderForm) {
        lines.push('', tr('Shop đã xác nhận hoàn tất đơn hàng.', 'The shop has marked this order as complete.'));
      } else if ((snap.stockMode ?? order.product.stockMode) === StockMode.INFINITE) {
        const encrypted = order.deliveryContent?.encrypted ?? order.product.infiniteContentEncrypted;
        const content = encrypted ? deps.crypto.decrypt(encrypted) : tr('(Trống)', '(Empty)');
        lines.push('', `» <b>${tr('Nội dung', 'Content')}:</b>\n<pre><code class="language-${tr('chép', 'copy')}">${escapeHtml(content)}</code></pre>`);
      } else if (await conflictsWithInventory(deps.prisma, order.accounts.map(a => a.credentialHash),
        order.accounts.map(a => a.id))) {
        lines.push('', tr('Shop cần kiểm tra tài khoản. Vui lòng liên hệ hỗ trợ trước khi sử dụng.', 'The shop needs to check this account. Contact support before using it.'));
      } else {
        const credentials = order.accounts.length <= 10
          ? escapeHtml(order.accounts.map(a => deps.crypto.decrypt(a.credentialEncrypted)).join('\n')) : null;
        if (credentials !== null && credentials.length <= 3000) {
          lines.push('', `» <b>${tr('Thông tin tài khoản', 'Account details')} (${order.accounts.length}):</b>\n<pre><code class="language-${tr('chép', 'copy')}">${credentials}</code></pre>`);
        } else {
          lines.push('', tr(`Đơn gồm ${order.accounts.length} tài khoản (bấm tải tệp .txt bên dưới).`, `This order contains ${order.accounts.length} accounts. Download the .txt file below.`));
          kb.text(tr('📄 Tải tệp tài khoản (.txt)', '📄 Download accounts (.txt)'), `ord:txt:${order.id}`).row();
        }
      }

      kb.text(tr('🔁 Mua lại', '🔁 Buy again'), `buy:${order.productId}:${order.quantity}`)
        .text(tr('🛠 Bảo hành', '🛠 Warranty'), `ticket:open:${order.id}`).row();
    } else if (pending && !expired && !unavailable) {
      kb.text(tr('🔄 Kiểm tra thanh toán', '🔄 Check payment'), `ord:chk:${order.id}`);
      if (!invoice || invoice.paidVnd === 0n) kb.text(tr('❌ Huỷ đơn', '❌ Cancel order'), `ord:cancel:${order.id}`);
      if (binance?.method) {
        kb.row().text(binance.method === 'UID' ? tr('📝 Gửi mã giao dịch Binance', '📝 Submit Binance transaction ID') : tr('📝 Gửi TxID', '📝 Submit TxID'), `ticket:open:${order.id}`);
      }
      kb.row().text(tr('💬 Liên hệ hỗ trợ', '💬 Contact support'), `ord:help:${order.id}`).row();
      kb.text(tr('🛒 Mua đơn mới', '🛒 New order'), 'ord:new').row();
    } else if (order.status === OrderStatus.PAID) {
      kb.text(tr('🔄 Kiểm tra lại', '🔄 Check again'), `ord:view:${order.id}`).row();
      kb.text(tr('💬 Liên hệ hỗ trợ', '💬 Contact support'), `ord:help:${order.id}`).row();
    } else if (closed || unavailable || order.status === 'EXCEPTION' || order.status === 'REFUNDED') {
      if (closed && !usdt && !invoice?.paidVnd) kb.text(tr('🔁 Mua lại', '🔁 Buy again'), `buy:${order.productId}:${order.quantity}`).row();
      if (unavailable) kb.text(tr('❌ Huỷ đơn', '❌ Cancel order'), `ord:cancel:${order.id}`).row();
      kb.text(tr('💬 Liên hệ hỗ trợ', '💬 Contact support'), `ord:help:${order.id}`).row();
    }

    if (!closed && !unavailable && deliveryStep(order) && ['PENDING_PAYMENT', 'PAID', 'DELIVERED'].includes(order.status)) {
      kb.text(tr('Gửi thông tin nhận hàng', 'Send delivery details'), 'form:' + order.id).row();
    }
    navigationRow(kb, ui, page);
    if (!sourceIsPhoto || !renderQr) {
      await safeEditOrReply(ctx, lines.join('\n'), renderQr ? new InlineKeyboard() : kb);
      if (sourceIsPhoto && !renderQr) await ctx.deleteMessage().catch(() => undefined);
    }
    // Settlement, expiry and another view can race Telegram uploads. Only keep
    // the latest message for the same pending amount, including text-only UID transfers.
    async function trackPaymentMessage(id: bigint, messageId: number) {
      let obsolete: number | null;
      try {
        obsolete = await deps.prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} FOR UPDATE`;
          const current = await tx.order.findUnique({
            where: { id },
            select: {
              status: true, reservedUntil: true, paymentMessageId: true,
              allocations: { select: { allocatedVnd: true } },
            },
          });
          if (!current || current.status !== 'PENDING_PAYMENT' || !current.reservedUntil
            || current.reservedUntil <= new Date() || paidSoFar(current) !== (invoice?.paidVnd ?? 0n)) return messageId;
          await tx.order.update({ where: { id }, data: { paymentMessageId: messageId } });
          return current.paymentMessageId !== messageId ? current.paymentMessageId : null;
        });
      } catch (err) {
        if (ctx.chat) await ctx.api.deleteMessage(ctx.chat.id, messageId).catch(() => undefined);
        throw err;
      }
      if (obsolete && ctx.chat) await ctx.api.deleteMessage(ctx.chat.id, obsolete).catch(() => undefined);
    }
    if (binance?.method === 'UID') {
      const uidText = [
        `${tr('Đơn', 'Order')} <b>#${escapeHtml(order.orderCode)}</b> · ${escapeHtml(binance.usdtAmount)} USDT`,
        `🆔 Binance ID: <code>${escapeHtml(binance.payId)}</code>`,
        ...(binance.accountName ? [`${tr('Tên tài khoản', 'Account name')}: ${escapeHtml(binance.accountName)}`] : []),
        `${tr('Nội dung', 'Memo')}: <code>${escapeHtml(order.orderCode)}</code>`,
        deadline, tr('Chỉ chuyển một lần. Nếu đã gửi USDT, không chuyển lại.', 'Pay only once. If you already sent USDT, do not send it again.'),
      ].join('\n');
      try {
        const message = await ctx.reply(uidText, { parse_mode: 'HTML', reply_markup: new InlineKeyboard()
          .text(tr('📝 Gửi mã giao dịch Binance', '📝 Submit Binance transaction ID'), `ticket:open:${order.id}`).row()
          .text(tr('🔄 Kiểm tra thanh toán', '🔄 Check payment'), `ord:chk:${order.id}`) });
        await trackPaymentMessage(order.id, message.message_id);
      } catch {
        await ctx.reply(tr('Không thể cập nhật thông tin Binance. Đừng chuyển tiền theo tin nhắn cũ. Mở lại đơn để kiểm tra.', 'Unable to update Binance details. Do not use previous payment instructions. Reopen the order to check.'), {
          reply_markup: new InlineKeyboard().text(tr('Xem đơn', 'View order'), `ord:view:${order.id}`).text(tr('Liên hệ hỗ trợ', 'Contact support'), `ord:help:${order.id}`),
        });
      }
    } else if (usdtAddress || (bank && invoice)) {
      try {
        let photo: InputFile;
        let caption: string;
        if (usdtAddress && binance) {
          photo = new InputFile(await QRCode.toBuffer(usdtAddress, { width: 480, margin: 4 }), 'usdt.png');
          caption = [`${tr('Đơn', 'Order')} #${order.orderCode} · ${binance.usdtAmount} USDT`,
            binance.network, usdtAddress, tr('QR chỉ chứa địa chỉ ví. Kiểm tra mạng và số tiền thực nhận sau phí.', 'The QR code contains only the wallet address. Check the network and the amount after fees.'),
            deadline, tr('Gửi TxID và mã đơn qua Liên hệ hỗ trợ sau khi chuyển.', 'After paying, send the TxID and order code via Contact support.')].join('\n');
        } else if (bank && invoice) {
          const payload = buildVietQrPayload({ ...bank, amountVnd: invoice.dueVnd, memo: invoice.transferContent });
          photo = await vietQrPhoto(payload, bank.bankCode);
          caption = [`${tr('Đơn', 'Order')} #${order.orderCode} · ${invoice.paidVnd > 0n ? tr('Còn phải trả', 'Balance due') : tr('Số tiền', 'Amount')}: ${formatVnd(invoice.dueVnd, ui.currencyLabel)}`,
            invoice.transferContent, momoOffset
              ? tr(`MoMo đã gồm ${momoOffset}đ định danh. Chuyển đúng số tiền một lần trước khi hết hạn. Không dùng lại QR cũ.`, `MoMo includes ${momoOffset} VND to identify the order. Pay the exact amount once before expiry. Do not reuse an old QR code.`)
              : invoice.paidVnd > 0n
                ? tr('Chỉ chuyển phần còn thiếu bằng ứng dụng ngân hàng. Giữ nguyên mã đơn và không dùng lại QR cũ.', 'Use your banking app to pay only the balance due. Keep the order code and do not reuse an old QR code.')
                : tr('Dùng ứng dụng ngân hàng và giữ nguyên mã đơn. MoMo có thể làm mất mã đơn.', 'Use your banking app and keep the order code. MoMo may remove it.'), deadline].filter(Boolean).join('\n');
        } else return;
        let messageId: number;
        if (sourceIsPhoto && (!invoice?.paidVnd || order.paymentMessageId === ctx.callbackQuery?.message?.message_id)) {
          const edited = await ctx.editMessageMedia(InputMediaBuilder.photo(photo, { caption }), { reply_markup: kb });
          messageId = edited === true ? ctx.callbackQuery!.message!.message_id : edited.message_id;
          await acknowledgeCallback(ctx, { text: tr('Đã cập nhật mã QR', 'QR code updated') }).catch(() => undefined);
        } else {
          messageId = (await ctx.replyWithPhoto(photo, { caption, reply_markup: kb })).message_id;
        }
        await trackPaymentMessage(order.id, messageId);
      } catch (err) {
        if (sourceIsPhoto) {
          const unchanged = err instanceof GrammyError && err.description.includes('message is not modified');
          await acknowledgeCallback(ctx, {
            text: unchanged ? tr('Mã QR đã mới nhất', 'QR code is up to date') : tr('Chưa cập nhật được mã QR. Vui lòng thử lại.', 'Unable to update the QR code. Please try again.'),
          }).catch(() => undefined);
          return;
        }
        await ctx.reply(tr('Chưa xác nhận được mã QR. Hãy bấm Kiểm tra thanh toán trước khi chuyển tiền.', 'QR code unconfirmed. Tap Check payment before sending money.'), {
          reply_markup: kb,
        });
      }
    }
  }

  // `ord:qr` stays for QR buttons on messages sent before the QR was shown automatically.
  bot.callbackQuery(/^ord:(view|qr):(\d+)(?::(\d+))?$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (user) await renderOrder(ctx, user.id, BigInt(ctx.match[2]), Number(ctx.match[3] ?? 1));
  });

  bot.callbackQuery(/^form:(\d+)$/, async ctx => {
    const order = await deps.prisma.order.findFirst({ where: {
      botId, id: BigInt(ctx.match[1]), botUser: { telegramUserId: BigInt(ctx.from.id) },
      status: { in: ['PENDING_PAYMENT', 'PAID', 'DELIVERED'] }, deliveryAnswer: null,
    } });
    const english = await usesEnglish(ctx);
    const question = order && deliveryStep(order, english);
    if (!order || !question || (order.status === 'PENDING_PAYMENT' && !awaitingPayment(order))) {
      return acknowledgeCallback(ctx, { text: english ? 'This order no longer accepts delivery details.' : 'Đơn này không còn nhận thông tin.' });
    }
    await acknowledgeCallback(ctx);
    await requestDeliveryAnswer(ctx, order.orderCode, question.prompt, english, question.step);
  });

  bot.callbackQuery(/^ord:txt:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const tr = translator(isEnglish(ctx, user.menuLanguage));
    const orderId = BigInt(ctx.match[1]);

    const order = await deps.prisma.order.findFirst({
      where: {
        id: orderId,
        botId,
        botUserId: user.id,
        status: OrderStatus.DELIVERED,
      },
      include: {
        supplierPurchase: { select: { status: true } },
        product: { select: { stockMode: true } },
        accounts: {
          where: {
            status: { in: [AccountStatus.SOLD, AccountStatus.WARRANTY_REPLACED] },
          },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!order) return;

    const mode = (order.productSnapshotJson as { stockMode?: string }).stockMode ?? order.product.stockMode;
    if (mode === 'INFINITE' || !order.accounts.length) return acknowledgeCallback(ctx);
    if (await conflictsWithInventory(deps.prisma, order.accounts.map(a => a.credentialHash),
      order.accounts.map(a => a.id))) {
      return acknowledgeCallback(ctx, { text: tr('Shop cần kiểm tra tài khoản. Vui lòng liên hệ hỗ trợ.', 'The shop needs to check this account. Please contact support.'), show_alert: true });
    }
    const text = order.accounts
      .map((a) => deps.crypto.decrypt(a.credentialEncrypted))
      .join('\n');
    await ctx.replyWithDocument(
      new InputFile(Buffer.from(text, 'utf8'), `${order.orderCode}.txt`),
      { caption: tr(`Tài khoản đơn ${order.orderCode}`, `Accounts for order ${order.orderCode}`) },
    );
    await acknowledgeCallback(ctx);
  });

  bot.callbackQuery('tickets:help', renderWarranty);

  async function renderWarranty(ctx: Context) {
    clearInput(ctx);
    if (ctx.callbackQuery || ctx.hasCommand('support')) await upsertUser(ctx);
    const ui = await getUi(ctx);
    const origin = process.env.SUPPORT_WEB_ORIGIN?.trim();
    if (origin && /^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(origin) && ctx.chat?.type === 'private') {
      const url = new URL('/support.html', origin);
      url.searchParams.set('bot', String(botId));
      if (ui.english) url.searchParams.set('lang', 'en');
      return safeEditOrReply(
        ctx,
        ui.english ? '<b>📝 Report &amp; Warranty</b>\n\nOpen the support center to report an issue, request a replacement or reply to the support team.'
          : '<b>📝 Báo lỗi &amp; Bảo hành</b>\n\nNhấn nút bên dưới để mở trung tâm hỗ trợ và trao đổi trực tiếp với quản trị viên.',
        new InlineKeyboard().webApp(ui.tr('📝 Mở Báo lỗi & Bảo hành', '📝 Open support center'), url.href),
      );
    }
    const kb = new InlineKeyboard()
      .text(ui.tr('Chọn đơn cần bảo hành', 'Select an order'), 'orders:list')
      .row()
      .text(ui.homeBtnLabel, 'menu:home');
    await safeEditOrReply(
      ctx,
      ui.english ? `<b>Report &amp; Warranty</b>\n${escapeHtml(ui.supportContact)}\n\nOpen <b>My Orders</b>, select the order and tap <b>Warranty</b> to report an issue.`
        : `<b>Hỗ trợ & Bảo hành</b>\n${escapeHtml(ui.supportContact)}\n\nĐể gửi yêu cầu bảo hành, hãy mở <b>${escapeHtml(ui.ordersBtnLabel)}</b> và bấm <b>Báo lỗi / Bảo hành</b> trên đơn cần hỗ trợ.`,
      kb,
    );
  }

  bot.callbackQuery(/^ticket:open:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user || !ctx.from) return;
    const tr = translator(isEnglish(ctx, user.menuLanguage));
    const orderId = BigInt(ctx.match[1]);
    const order = await deps.prisma.order.findFirst({
      where: { id: orderId, botId, botUserId: user.id, ...customerOrders }, select: { orderCode: true, status: true, productSnapshotJson: true },
    });
    if (!order) return acknowledgeCallback(ctx, { text: tr('Không tìm thấy đơn hàng', 'Order not found') });
    clearPendingQty(ctx);
    pendingTicketOrderByUser.set(`${botId}:${ctx.from.id}`, orderId);

    await acknowledgeCallback(ctx);
    const invoice = binanceInvoice(order);
    if (invoice && order.status !== OrderStatus.DELIVERED) {
      const reference = invoice.method ? invoice.method === 'UID' ? tr('mã giao dịch Binance', 'Binance transaction ID') : 'TxID' : tr('mã giao dịch Binance hoặc TxID', 'Binance transaction ID or TxID');
      await ctx.reply(tr(`Mô tả vấn đề của đơn ${order.orderCode}. Nếu đã chuyển USDT, gửi ${reference}, số tiền và thời gian chuyển. Không chuyển lại, không gửi mật khẩu hoặc khóa ví.`,
        `Describe the issue with order ${order.orderCode}. If you sent USDT, include the ${reference}, amount and transfer time. Do not pay again or share a password or private key.`));
      return;
    }
    await ctx.reply(order.status === OrderStatus.DELIVERED
      ? tr('Vui lòng nhắn mô tả lỗi bạn gặp phải (tài khoản sai mật khẩu, checkpoint, hết hạn...) để mở ticket bảo hành ngay:', 'Describe the issue with your purchase (for example, an incorrect password or expired account) to open a warranty ticket.')
      : tr(`Vui lòng nhắn nội dung cần hỗ trợ cho đơn ${order.orderCode} (thời gian chuyển khoản, số tiền, ngân hàng...):`, `Describe the issue with order ${order.orderCode}. For payment issues, include the transfer time, amount and bank.`));
  });

  // Old keyboards can survive a release. Always dismiss the pending click.
  bot.on('callback_query:data', async ctx => acknowledgeCallback(ctx, {
    text: await usesEnglish(ctx) ? 'This button has expired. Type /start to open the menu.' : 'Nút này không còn dùng được. Gõ /start để mở menu mới.',
    show_alert: true,
  }));

  bot.on('message:text', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    const user = await upsertUser(ctx);
    if (!user || !ctx.from) return;
    const text = ctx.message.text.trim();
    if (!text || text.startsWith('/')) return;

    const english = isEnglish(ctx, user.menuLanguage);
    const tr = translator(english);
    const replied = ctx.message.reply_to_message;
    async function replyToTicket(ticketId?: bigint) {
      const where = { botId, botUserId: user!.id, status: { not: TicketStatus.CLOSED }, id: ticketId };
      const open = await deps.prisma.ticket.findMany({
        where, select: { id: true }, orderBy: { id: 'desc' }, take: 2,
      });
      if (!open.length) {
        if (ticketId) await ctx.reply(tr('Yêu cầu đã đóng hoặc không còn khả dụng.', 'This ticket is closed or unavailable.'));
        return;
      }
      if (open.length > 1) {
        await ctx.reply(tr('Bạn có nhiều yêu cầu đang mở. Hãy trả lời trực tiếp tin phản hồi của ticket cần hỗ trợ.', 'You have several open tickets. Reply directly to the message for the ticket you need help with.'));
        return;
      }
      const id = open[0].id;
      const saved = await deps.prisma.$transaction(async tx => {
        const changed = await tx.ticket.updateMany({
          where: { ...where, id }, data: { status: TicketStatus.NEED_REPLY, hasUnreadCustomerMsg: true },
        });
        if (!changed.count) return false;
        await tx.ticketMessage.create({ data: { ticketId: id, senderType: TicketSenderType.CUSTOMER, content: text } });
        return true;
      });
      await ctx.reply(saved ? tr('Đã ghi nhận phản hồi của bạn vào ticket #', 'Reply added to ticket #') + id + '.' : tr('Yêu cầu đã đóng.', 'This ticket is closed.'));
    }

    const replyTicket = replied?.from?.id === ctx.me.id && replied.text?.match(/^(?:Reply to ticket|Support ticket created|Reply added to ticket|Phản hồi ticket|Đã tạo yêu cầu hỗ trợ|Đã ghi nhận phản hồi của bạn vào ticket) #([1-9]\d{0,17})[:.]/);
    if (replyTicket) {
      clearInput(ctx);
      return replyToTicket(BigInt(replyTicket[1]));
    }

    const form = replied?.from?.id === ctx.me.id && replied.text?.match(/^(?:Thông tin nhận hàng|Delivery details) ([A-Z0-9]{3,25})(?: · #(\d+))?\n/);
    if (form) {
      const saved = await deps.ordersService.submitDeliveryAnswer(botId, user.id, form[1], text, form[2] ? Number(form[2]) - 1 : undefined, english);
      if (typeof saved === 'object') {
        await requestDeliveryAnswer(ctx, form[1], saved.prompt, english, saved.step);
        return;
      }
      await ctx.reply(saved ? tr('Đã gửi thông tin nhận hàng cho shop.', 'Delivery details sent to the shop.') : tr('Đơn này đã nhận thông tin hoặc không còn nhận phản hồi.', 'Delivery details have already been submitted or this order no longer accepts replies.'));
      return;
    }

    const mapKey = `${botId}:${ctx.from.id}`;
    const ui = await getBotConfig();
    const action = quickMenu(ui, false).actions.get(text) ?? quickMenu(ui, true).actions.get(text);
    if (action) {
      clearInput(ctx);
      switch (action) {
        case 'shop': return renderShopMenu(ctx);
        case 'orders': return renderOrders(ctx);
        case 'deposit': return renderDeposit(ctx);
        case 'warranty': return renderWarranty(ctx);
      }
    }
    const depositInput = pendingDeposit.get(mapKey);
    if (depositInput && depositInput.method !== 'reference') {
      if (user.adminBlocked || !ui.showDepositBtn || ctx.chat.id !== ctx.from.id) {
        pendingDeposit.delete(mapKey);
        return ctx.reply(isEnglish(ctx, user.menuLanguage) ? 'Deposits unavailable.' : 'Hiện không thể nạp tiền. Vui lòng liên hệ hỗ trợ.');
      }
      if (isEnglish(ctx, user.menuLanguage)) {
        pendingDeposit.delete(mapKey);
        return renderUsdDeposit(ctx, user, depositInput.method === 'usd' ? { input: text, rate: depositInput.rate } : undefined);
      }
      if (depositInput.method === 'usd') return renderDeposit(ctx);
      const amount = parseDepositAmount(text);
      if (!amount) {
        return ctx.reply('Vui lòng nhập số tiền hợp lệ bằng VND, ví dụ 75000 hoặc 75.000.');
      }
      pendingDeposit.delete(mapKey);
      return renderDepositMethods(ctx, amount);
    }
    if (depositInput) {
      const depositId = depositInput.id;
      let saved;
      try {
        saved = await submitDepositReference(deps.prisma, botId, user.id, depositId, text);
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        return ctx.reply(english ? 'Invalid transaction reference. Please try again.' : error.message + ' Vui lòng nhập lại.');
      }
      pendingDeposit.delete(mapKey);
      if (!saved) return ctx.reply(english ? 'Deposit unavailable or already credited.' : 'Yêu cầu không khả dụng hoặc đã được cộng ví.');
      return ctx.reply(english ? `Reference received for deposit #${depositId}. The shop will verify it. Do not transfer again.`
        : `Đã nhận mã giao dịch nạp ví #${depositId}. Shop sẽ đối soát và thông báo khi cộng ví. Không chuyển lại.`);
    }
    const expires = searchUntil.get(ctx.from.id);
    if (expires) {
      searchUntil.delete(ctx.from.id);
      if (expires > Date.now()) return searchProducts(ctx, text);
    }
    const pendingQty = pendingQtyProductByUser.get(mapKey);
    if (pendingQty) {
      if (/^\d+$/.test(text)) {
        const qty = Number(text);
        if (!Number.isSafeInteger(qty) || qty < pendingQty.minQty || qty > pendingQty.maxQty) {
          await ctx.reply(tr(`Vui lòng nhập số lượng hợp lệ từ ${pendingQty.minQty} đến ${pendingQty.maxQty}.`, `Enter a quantity between ${pendingQty.minQty} and ${pendingQty.maxQty}.`));
          return;
        }
        if (pendingQty.preorder) {
          clearPendingQty(ctx);
          try {
            await deps.ordersService.preorder(botId, user.id, pendingQty.productId, qty);
            await ctx.reply(english ? `Preorder saved × ${qty}. No payment or stock reservation yet. We will notify you when stock arrives.`
              : 'Đã ghi nhận đặt trước × ' + qty + '. Chưa thu tiền hoặc giữ kho. Bot sẽ báo khi đủ hàng.',
              { reply_markup: new InlineKeyboard().text(tr('Huỷ đặt trước', 'Cancel preorder'), 'unpre:' + pendingQty.productId) });
          } catch (e) { await ctx.reply(english ? 'Unable to place this preorder.' : e instanceof Error ? e.message : 'Chưa đặt trước được.'); }
          return;
        }
        await renderPaymentMethods(ctx, user, pendingQty.productId, qty);
        return;
      }
      if (!pendingTicketOrderByUser.has(mapKey)) {
        await ctx.reply(tr(`Vui lòng nhập số lượng (số nguyên từ ${pendingQty.minQty} đến ${pendingQty.maxQty}), hoặc bấm Quay lại để huỷ.`, `Enter a whole number from ${pendingQty.minQty} to ${pendingQty.maxQty}, or tap Back to cancel.`));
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
        english ? `Support ticket created <b>#${ticket.id}</b>. Our support team will review your request and reply as soon as possible.`
          : `Đã tạo yêu cầu hỗ trợ <b>#${ticket.id}</b>. Nhân viên hỗ trợ sẽ kiểm tra và phản hồi sớm nhất.`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    await replyToTicket();
  });

  return bot;
}
