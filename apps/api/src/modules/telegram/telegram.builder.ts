import { Bot, Context, GrammyError, InlineKeyboard, InputFile } from 'grammy';
import { localBannerPath } from '../categories/category-banner';
import { communityFields, joinPrompt, qualifyReferral, rememberStart } from './community';
import {
  AccountStatus,
  OrderStatus,
  RestockSubStatus,
  StockMode,
  TicketSenderType,
  TicketStatus,
} from '@prisma/client';
import { BotUiConfig, categoryHeaderParts, formatVnd, mergeBotUiConfig, productDetailParts, readProductSettings } from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { OrdersService } from '../orders/orders.service';
import { TicketsService } from '../tickets/tickets.service';

export interface TelegramBotDeps {
  prisma: PrismaService;
  crypto: CryptoService;
  ordersService: OrdersService;
  ticketsService: TicketsService;
}

const pendingTicketOrderByUser = new Map<string, bigint>();

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

async function safeEditOrReply(
  ctx: Context,
  text: string,
  replyMarkup: InlineKeyboard,
  isRefresh = false,
) {
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.editMessageText(text, {
        reply_markup: replyMarkup,
        parse_mode: 'HTML',
      });
      await ctx.answerCallbackQuery(
        isRefresh ? { text: 'Đã cập nhật mới nhất' } : undefined,
      );
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('message is not modified')) {
        await ctx.answerCallbackQuery({ text: 'Đã cập nhật mới nhất' });
        return;
      }
    }
  }
  await ctx.reply(text, { reply_markup: replyMarkup, parse_mode: 'HTML' });
  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery().catch(() => undefined);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function addCategoryButton(kb: InlineKeyboard, category: { id: bigint; name: string; iconEmoji: string | null }) {
  const icon = category.iconEmoji;
  const custom = icon?.match(/^\{\{(\d{1,20})\}\}$/);
  const label = icon && !custom ? `${icon} ${category.name}` : category.name;
  kb.text(label.slice(0, 32), `cat:${category.id}`);
  if (custom) kb.icon(custom[1]);
}

function categoryHtml(text: string) {
  return escapeHtml(text).replace(/\{\{(\d{1,20})\}\}/g, '<tg-emoji emoji-id="$1">📁</tg-emoji>');
}

export function createShopBot(
  botId: bigint,
  token: string,
  deps: TelegramBotDeps,
): Bot {
  const bot = new Bot(token);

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

  const formatStockTag = (
    ui: BotUiConfig,
    stockMode: StockMode,
    availableCount: number,
  ) => {
    if (stockMode === StockMode.INFINITE) return ui.stockInfiniteLabel;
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
      .replace(/\{\{price\}\}/g, formatVnd(prod.priceVnd))
      .replace(/\{\{stock\}\}/g, stock);
    return `${prefix ? `${prefix} ` : ''}${rendered}`.trim().slice(0, 62);
  };

  const renderMainMenu = async (ctx: Context, isRefresh = false) => {
    const [ui, categories, featured] = await Promise.all([
      getBotConfig(),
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
    ]);

    const kb = new InlineKeyboard();

    // Categories grid using configured column count (1, 2 or 3)
    for (const row of chunkArray(categories, ui.mainMenuColumns)) {
      for (const cat of row) {
        addCategoryButton(kb, cat);
      }
      kb.row();
    }

    for (const prod of featured) {
      if (prod.categoryId !== null && !ui.showFeaturedOnMain) continue;
      if (ui.hideOutOfStock && prod.stockMode === StockMode.ACCOUNT_POOL && prod.availableCount <= 0) continue;
      kb.text(formatProductBtn(ui, prod, prod.isFeatured ? ui.featuredPrefix : ''), `prod:${prod.id}`).row();
    }

    // Quick actions row 1 (Orders / Warranty)
    if (ui.showOrdersBtn || ui.showWarrantyBtn) {
      if (ui.showOrdersBtn) kb.text(ui.ordersBtnLabel, 'orders:list');
      if (ui.showWarrantyBtn) kb.text(ui.warrantyBtnLabel, 'tickets:help');
      kb.row();
    }

    const community = await deps.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: communityFields });
    if (community.enableReferrals && ui.showReferralBtn) kb.text(ui.referralBtnLabel, 'referral:share');
    if (community.channelUrl && ui.showChannelBtn) kb.url(ui.channelBtnLabel, community.channelUrl);
    kb.row();

    // Custom quick URL buttons (2 per row)
    const validCustom = ui.customQuickButtons.filter(
      (b) => b.label.trim() && /^https?:\/\//i.test(b.url.trim()),
    );
    for (const row of chunkArray(validCustom, 2)) {
      for (const btn of row) {
        kb.url(btn.label.trim().slice(0, 32), btn.url.trim());
      }
      kb.row();
    }

    // Quick actions row 2 (Refresh / Home)
    if (ui.showRefreshBtn || ui.showHomeBtn) {
      if (ui.showRefreshBtn) kb.text(ui.refreshBtnLabel, 'menu:refresh');
      if (ui.showHomeBtn) kb.text(ui.homeBtnLabel, 'menu:home');
    }

    await safeEditOrReply(ctx, escapeHtml(ui.welcomeMessage), kb, isRefresh);
  };

  const renderCategory = async (ctx: Context, categoryId: bigint) => {
    const [ui, category] = await Promise.all([
      getBotConfig(),
      deps.prisma.category.findFirst({
        where: { id: categoryId, botId, isActive: true },
      }),
    ]);
    if (!category) {
      await ctx.answerCallbackQuery({
        text: 'Danh mục hiện tạm ngưng',
        show_alert: true,
      });
      return renderMainMenu(ctx, true);
    }

    const [subCategories, rawProducts] = await Promise.all([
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
    ]);

    const products = ui.hideOutOfStock
      ? rawProducts.filter(
          (p) => p.stockMode === StockMode.INFINITE || p.availableCount > 0,
        )
      : rawProducts;

    const kb = new InlineKeyboard();
    for (const row of chunkArray(subCategories, ui.subCategoryColumns)) {
      for (const sub of row) {
        addCategoryButton(kb, sub);
      }
      kb.row();
    }

    for (const prod of products) {
      kb.text(formatProductBtn(ui, prod), `prod:${prod.id}`).row();
    }

    if (category.parentId) {
      kb.text(ui.backCategoryLabel, `cat:${category.parentId}`);
    }
    if (ui.showRefreshBtn) kb.text(ui.refreshBtnLabel, `cat:${category.id}`);
    kb.text(ui.homeBtnLabel, 'menu:home');

    const headerRendered = categoryHeaderParts(ui.categoryHeaderTemplate, category.name, category.iconEmoji)
      .map(part => part.bold ? `<b>${categoryHtml(part.text)}</b>` : categoryHtml(part.text)).join('');
    const description = ctx.from?.language_code?.toLowerCase().startsWith('en')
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
      try {
        if (/\.gif(?:$|[?#])/i.test(category.imageUrl)) await ctx.replyWithAnimation(media, options);
        else await ctx.replyWithPhoto(media, options);
      } catch (err) {
        if (!(err instanceof GrammyError && err.error_code === 400) && (err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
        return safeEditOrReply(ctx, bodyText, kb);
      }
      if (!shortCaption) await ctx.reply(bodyText, { parse_mode: 'HTML', reply_markup: kb });
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery().catch(() => undefined);
        await ctx.editMessageReplyMarkup().catch(() => undefined);
      }
      return;
    }
    await safeEditOrReply(ctx, bodyText, kb);
  };

  const renderProduct = async (ctx: Context, productId: bigint, chooseQuantity = false) => {
    const [ui, prod] = await Promise.all([
      getBotConfig(),
      deps.prisma.product.findFirst({
        where: { id: productId, botId, isActive: true, isArchived: false },
      }),
    ]);

    if (!prod) {
      await ctx.reply('Sản phẩm hiện tạm ngưng giao dịch.');
      return renderMainMenu(ctx, true);
    }

    const isOutOfStock =
      prod.stockMode === StockMode.ACCOUNT_POOL && prod.availableCount <= 0;
    const stockText =
      prod.stockMode === StockMode.INFINITE
        ? 'Còn ∞ (giao ngay)'
        : isOutOfStock
          ? 'Hết hàng (0)'
          : `Còn ${prod.availableCount}`;
    const warrantyText = prod.warrantyCode
      ? `${prod.warrantyCode} (${prod.warrantyHours}h)`
      : prod.warrantyHours > 0
        ? `${prod.warrantyHours} giờ`
        : 'Bao đăng nhập lần đầu';

    const kb = new InlineKeyboard();
    if (chooseQuantity && !isOutOfStock) {
      const maxQty =
        prod.stockMode === StockMode.INFINITE
          ? Math.min(5, prod.maxQuantityPerOrder)
          : Math.min(prod.availableCount, prod.maxQuantityPerOrder);
      const qtyOptions = [1, 2, 3, 5].filter((q) => q <= maxQty);
      for (const q of qtyOptions) {
        kb.text(`${ui.buyButtonPrefix} ${q}`.trim(), `buy:${prod.id}:${q}`);
      }
      kb.row();
      kb.text(ui.backCategoryLabel, `prod:${prod.id}`);
      return safeEditOrReply(ctx, `<b>${escapeHtml(prod.name)}</b>\nChọn số lượng muốn mua:`, kb);
    }

    const settings = readProductSettings(prod.settingsJson);
    let sold = settings.displaySold ?? prod.soldCount;
    if (settings.displaySold === null && prod.stockMode === StockMode.INFINITE && ui.productDetailTemplate.includes('{{sold}}')) {
      const delivered = await deps.prisma.order.aggregate({
        where: { botId, productId, status: OrderStatus.DELIVERED }, _sum: { quantity: true },
      });
      sold = delivered._sum.quantity ?? 0;
    }
    const parts = productDetailParts(ui.productDetailTemplate, {
      emoji: settings.emoji || '🛍️', name: prod.name, description: prod.description ?? '',
      price: formatVnd(prod.priceVnd), stock: stockText, warranty: warrantyText,
      remaining: prod.stockMode === StockMode.INFINITE ? '∞' : `${prod.availableCount.toLocaleString('vi-VN')} sản phẩm`,
      sold: sold.toLocaleString('vi-VN'),
    });
    const html = parts.map(part => {
      const text = escapeHtml(part.text).replace(/\{\{(\d{1,20})\}\}/g, '<tg-emoji emoji-id="$1">🛍️</tg-emoji>');
      return part.bold ? `<b>${text}</b>` : text;
    }).join('');

    if (isOutOfStock) kb.text(ui.restockButtonLabel, `restock:${prod.id}`).row();
    else kb.text(ui.buyButtonPrefix === 'Mua' ? '💳 Mua ngay' : ui.buyButtonPrefix || '💳 Mua ngay', `qty:${prod.id}`).row();
    if (prod.categoryId !== null) kb.text(ui.backCategoryLabel === 'Quay lại' ? '⬅️ Quay lại' : ui.backCategoryLabel, `cat:${prod.categoryId}`);
    kb.text(ui.homeBtnLabel === 'Menu chính' ? '🏠 Menu chính' : ui.homeBtnLabel, 'menu:home');
    await safeEditOrReply(ctx, html, kb);
  };

  const shareInvitation = async (ctx: Context) => {
    const settings = await deps.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: communityFields });
    if (!settings.enableReferrals) return renderMainMenu(ctx);
    const user = await upsertUser(ctx);
    if (!user) return;
    const products = await deps.prisma.product.findMany({ where: {
      botId, isActive: true, isArchived: false,
      id: { in: [settings.inviterProductId!, settings.newcomerProductId!] },
    } });
    const inviter = products.find(p => p.id === settings.inviterProductId);
    const newcomer = products.find(p => p.id === settings.newcomerProductId);
    if (!inviter || !newcomer) return safeEditOrReply(ctx, 'Shop đang cập nhật quà mời bạn.', new InlineKeyboard().text('Menu chính', 'menu:home'));
    const link = `https://t.me/${ctx.me.username}?start=ref_${user.id}`;
    const message = `🎁 Mời bạn nhận quà\n\nBạn nhận: ${settings.inviterQuantity} × ${escapeHtml(inviter.name)}\nBạn mới nhận: ${settings.newcomerQuantity} × ${escapeHtml(newcomer.name)}\n\nLink mời của bạn:\n${link}`;
    await safeEditOrReply(ctx, message, new InlineKeyboard().url('Chia sẻ link mời', 'https://t.me/share/url?url=' + encodeURIComponent(link)).row().text('Menu chính', 'menu:home'));
  };

  const enter = async (ctx: Context) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    await deps.prisma.botUser.update({ where: { id: user.id }, data: { needsStart: false, pendingTarget: null } });
    if (await qualifyReferral(deps.prisma, botId, user.id)) await ctx.reply('🎁 Đã ghi nhận lượt mời. Shop sẽ gửi quà cho hai bạn khi kho có đủ hàng.');
    if (user.pendingTarget?.startsWith('product_')) return renderProduct(ctx, BigInt(user.pendingTarget.slice(8)));
    if (user.pendingTarget === 'invite') return shareInvitation(ctx);
    return renderMainMenu(ctx);
  };

  bot.use(async (ctx, next) => {
    if (!ctx.from || ctx.chat?.type !== 'private') return;
    const settings = await deps.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: communityFields });
    const start = ctx.hasCommand('start');
    const action = ctx.callbackQuery?.data;
    const user = start
      ? await rememberStart(deps.prisma, botId, ctx, String(ctx.match ?? ''), settings)
      : settings.requireMembership ? await upsertUser(ctx) : null;
    if (settings.requireMembership && user) {
      if (!await joinPrompt(ctx, settings)) {
        await deps.prisma.botUser.update({ where: { id: user.id }, data: { needsStart: true } });
        return;
      }
      if ((user.needsStart || action === 'channel:check') && action !== 'channel:begin') {
        return safeEditOrReply(ctx, '✅ Đã xác nhận thành viên. Bấm Bắt đầu để vào shop.', new InlineKeyboard().text('▶️ Bắt đầu', 'channel:begin'));
      }
    }
    if (start || action === 'channel:check' || action === 'channel:begin') return enter(ctx);
    return next();
  });

  bot.callbackQuery('referral:share', shareInvitation);

  bot.callbackQuery('menu:home', async (ctx) => {
    await upsertUser(ctx);
    await renderMainMenu(ctx, false);
  });

  bot.callbackQuery('menu:refresh', async (ctx) => {
    await upsertUser(ctx);
    await renderMainMenu(ctx, true);
  });

  bot.callbackQuery(/^cat:(\d+)(?::(\d+))?$/, async (ctx) => {
    await upsertUser(ctx);
    await renderCategory(ctx, BigInt(ctx.match[1]));
  });

  bot.callbackQuery(/^prod:(\d+)$/, async (ctx) => {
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

    await ctx.answerCallbackQuery({
      text: 'Đã đăng ký. Bot sẽ nhắn ngay khi có hàng về.',
      show_alert: true,
    });
  });

  bot.callbackQuery(/^buy:(\d+):(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;

    const productId = BigInt(ctx.match[1]);
    const quantity = Number(ctx.match[2]);
    // 5-second bucket idempotency key prevents double-tap duplicate lock
    const bucket = Math.floor(Date.now() / 5000);
    const idempotencyKey = `tg:${user.id}:${productId}:${quantity}:${bucket}`;

    try {
      const order = await deps.ordersService.createAndReserve({
        botId,
        botUserId: user.id,
        productId,
        quantity,
        idempotencyKey,
      });

      const ui = await getBotConfig();
      const snapshot = order.productSnapshotJson as { name?: string };
      const text = [
        `<b>Đơn hàng ${escapeHtml(order.orderCode)}</b>`,
        `Sản phẩm: ${escapeHtml(snapshot.name ?? '')}`,
        `Số lượng: <b>${order.quantity}</b>`,
        `Tổng tiền: <b>${formatVnd(order.totalVnd)}</b>`,
        `Trạng thái: <b>Đang giữ kho (10 phút)</b>`,
        '',
        escapeHtml(ui.paymentGuide),
      ].join('\n');

      const kb = new InlineKeyboard()
        .text('Kiểm tra trạng thái', `ord:view:${order.id}`)
        .text('Huỷ đơn', `ord:cancel:${order.id}`)
        .row()
        .text(ui.homeBtnLabel, 'menu:home');

      await safeEditOrReply(ctx, text, kb);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tạo đơn';
      await ctx.answerCallbackQuery({ text: msg.slice(0, 190), show_alert: true });
    }
  });

  bot.callbackQuery(/^ord:cancel:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const orderId = BigInt(ctx.match[1]);

    const owned = await deps.prisma.order.findFirst({
      where: { id: orderId, botId, botUserId: user.id },
    });
    if (!owned) {
      await ctx.answerCallbackQuery({ text: 'Không tìm thấy đơn hàng' });
      return;
    }

    try {
      await deps.ordersService.cancelOrder(orderId);
      const ui = await getBotConfig();
      const kb = new InlineKeyboard().text(ui.homeBtnLabel, 'menu:home');
      await safeEditOrReply(
        ctx,
        `Đơn hàng <b>${escapeHtml(owned.orderCode)}</b> đã được huỷ và nhả kho giữ.`,
        kb,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể huỷ đơn';
      await ctx.answerCallbackQuery({ text: msg.slice(0, 190), show_alert: true });
    }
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

  bot.callbackQuery(/^ord:view:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const orderId = BigInt(ctx.match[1]);

    const [ui, order] = await Promise.all([
      getBotConfig(),
      deps.prisma.order.findFirst({
        where: { id: orderId, botId, botUserId: user.id },
        include: {
          product: true,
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
      await ctx.answerCallbackQuery({ text: 'Không tìm thấy đơn hàng' });
      return;
    }

    const snap = order.productSnapshotJson as { name?: string };
    const lines = [
      `<b>Đơn hàng ${escapeHtml(order.orderCode)}</b>`,
      `Sản phẩm: ${escapeHtml(snap.name ?? order.product.name)} × ${order.quantity}`,
      `Tổng tiền: <b>${formatVnd(order.totalVnd)}</b>`,
      `Trạng thái: <b>${order.status}</b>`,
    ];

    if (order.warrantyExpiresAt) {
      lines.push(
        `Hạn bảo hành: ${order.warrantyExpiresAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
      );
    }

    const kb = new InlineKeyboard();

    if (order.status === OrderStatus.DELIVERED) {
      if (order.product.stockMode === StockMode.INFINITE) {
        const content = order.product.infiniteContentEncrypted
          ? deps.crypto.decrypt(order.product.infiniteContentEncrypted)
          : '(Trống)';
        lines.push('', `<b>Nội dung:</b>\n<code>${escapeHtml(content)}</code>`);
      } else if (order.accounts.length <= 10) {
        const creds = order.accounts.map((a) =>
          deps.crypto.decrypt(a.credentialEncrypted),
        );
        lines.push(
          '',
          `<b>Tài khoản (${creds.length}):</b>\n<code>${escapeHtml(creds.join('\n'))}</code>`,
        );
      } else {
        lines.push(
          '',
          `Đơn gồm ${order.accounts.length} tài khoản (bấm tải tệp .txt bên dưới).`,
        );
        kb.text('Tải tệp tài khoản (.txt)', `ord:txt:${order.id}`).row();
      }

      kb.text('Báo lỗi / Bảo hành đơn này', `ticket:open:${order.id}`).row();
    } else if (order.status === OrderStatus.PENDING_PAYMENT) {
      kb.text('Kiểm tra lại', `ord:view:${order.id}`)
        .text('Huỷ đơn', `ord:cancel:${order.id}`)
        .row();
    }

    kb.text('Danh sách đơn', 'orders:list').text(ui.homeBtnLabel, 'menu:home');
    await safeEditOrReply(ctx, lines.join('\n'), kb);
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
    await ctx.answerCallbackQuery();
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
    pendingTicketOrderByUser.set(`${botId}:${ctx.from.id}`, orderId);

    await ctx.answerCallbackQuery();
    await ctx.reply(
      'Vui lòng nhắn mô tả lỗi bạn gặp phải (tài khoản sai mật khẩu, checkpoint, hết hạn...) để mở ticket bảo hành ngay:',
    );
  });

  bot.on('message:text', async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user || !ctx.from) return;
    const text = ctx.message.text.trim();
    if (!text || text.startsWith('/')) return;

    const mapKey = `${botId}:${ctx.from.id}`;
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
        `Đã tạo yêu cầu bảo hành <b>#${ticket.id}</b>. Nhân viên hỗ trợ sẽ kiểm tra và phản hồi sớm nhất.`,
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
