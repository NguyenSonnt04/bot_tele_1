import { Bot, Context, InlineKeyboard, InputFile } from 'grammy';
import {
  AccountStatus,
  OrderStatus,
  RestockSubStatus,
  StockMode,
  TicketSenderType,
  TicketStatus,
} from '@prisma/client';
import { BotUiConfig, DEFAULT_BOT_UI_CONFIG, formatVnd } from '@bot/shared';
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
    const raw =
      row?.uiConfigJson && typeof row.uiConfigJson === 'object'
        ? (row.uiConfigJson as Partial<BotUiConfig>)
        : {};
    return { ...DEFAULT_BOT_UI_CONFIG, ...raw };
  };

  const renderMainMenu = async (ctx: Context, isRefresh = false) => {
    const [ui, categories, featured] = await Promise.all([
      getBotConfig(),
      deps.prisma.category.findMany({
        where: { botId, parentId: null, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      deps.prisma.product.findMany({
        where: { botId, isFeatured: true, isActive: true, isArchived: false },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const kb = new InlineKeyboard();

    // Categories grid (max 3 buttons per row)
    for (const row of chunkArray(categories, 3)) {
      for (const cat of row) {
        const label = `${cat.iconEmoji ? `${cat.iconEmoji} ` : ''}${cat.name}`.slice(
          0,
          32,
        );
        kb.text(label, `cat:${cat.id}`);
      }
      kb.row();
    }

    // Featured products (★), 1 row each
    for (const prod of featured) {
      const stockTag =
        prod.stockMode === StockMode.INFINITE
          ? '(Còn ∞)'
          : prod.availableCount > 0
            ? `(Còn ${prod.availableCount})`
            : '(Hết hàng)';
      const label = `⭐ ${prod.name} ${formatVnd(prod.priceVnd)} ${stockTag}`.slice(
        0,
        62,
      );
      kb.text(label, `prod:${prod.id}`).row();
    }

    kb.text('📦 Đơn của tôi', 'orders:list')
      .text('🛠 Bảo hành', 'tickets:help')
      .row();
    kb.text('🔄 Làm mới', 'menu:refresh').text('🏠 Menu chính', 'menu:home');

    await safeEditOrReply(ctx, escapeHtml(ui.welcomeMessage), kb, isRefresh);
  };

  const renderCategory = async (ctx: Context, categoryId: bigint) => {
    const category = await deps.prisma.category.findFirst({
      where: { id: categoryId, botId, isActive: true },
    });
    if (!category) {
      await ctx.answerCallbackQuery({
        text: 'Danh mục hiện tạm ngưng',
        show_alert: true,
      });
      return renderMainMenu(ctx, true);
    }

    const [subCategories, products] = await Promise.all([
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

    const kb = new InlineKeyboard();
    for (const row of chunkArray(subCategories, 2)) {
      for (const sub of row) {
        const label = `${sub.iconEmoji ? `${sub.iconEmoji} ` : ''}${sub.name}`.slice(
          0,
          32,
        );
        kb.text(label, `cat:${sub.id}`);
      }
      kb.row();
    }

    for (const prod of products) {
      const stockTag =
        prod.stockMode === StockMode.INFINITE
          ? '(Còn ∞)'
          : prod.availableCount > 0
            ? `(Còn ${prod.availableCount})`
            : '(Hết hàng)';
      kb.text(
        `${prod.name} ${formatVnd(prod.priceVnd)} ${stockTag}`.slice(0, 62),
        `prod:${prod.id}`,
      ).row();
    }

    if (category.parentId) {
      kb.text('⬅️ Quay lại', `cat:${category.parentId}`);
    }
    kb.text('🔄 Làm mới', `cat:${category.id}`)
      .text('🏠 Menu chính', 'menu:home');

    const title = `${category.iconEmoji ? `${category.iconEmoji} ` : ''}<b>${escapeHtml(category.name)}</b>\nChọn sản phẩm bạn muốn mua:`;
    await safeEditOrReply(ctx, title, kb);
  };

  const renderProduct = async (ctx: Context, productId: bigint) => {
    const prod = await deps.prisma.product.findFirst({
      where: { id: productId, botId, isActive: true, isArchived: false },
      include: { category: true },
    });

    if (!prod) {
      await ctx.answerCallbackQuery({
        text: 'Sản phẩm hiện tạm ngưng giao dịch',
        show_alert: true,
      });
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

    const lines = [
      `<b>${escapeHtml(prod.name)}</b>`,
      `💰 Giá: <b>${formatVnd(prod.priceVnd)}</b>`,
      `📦 Kho: <b>${stockText}</b>`,
      `🛡 Bảo hành: ${escapeHtml(warrantyText)}`,
    ];
    if (prod.description) {
      lines.push('', escapeHtml(prod.description));
    }

    const kb = new InlineKeyboard();
    if (isOutOfStock) {
      kb.text('🔔 Báo cho tôi khi có hàng', `restock:${prod.id}`).row();
    } else {
      const maxQty =
        prod.stockMode === StockMode.INFINITE
          ? Math.min(5, prod.maxQuantityPerOrder)
          : Math.min(prod.availableCount, prod.maxQuantityPerOrder);
      const qtyOptions = [1, 2, 3, 5].filter((q) => q <= maxQty);
      for (const q of qtyOptions) {
        kb.text(`🛒 Mua ${q}`, `buy:${prod.id}:${q}`);
      }
      kb.row();
    }

    kb.text('⬅️ Danh mục', `cat:${prod.categoryId}`)
      .text('🔄 Làm mới', `prod:${prod.id}`)
      .text('🏠 Menu chính', 'menu:home');

    await safeEditOrReply(ctx, lines.join('\n'), kb);
  };

  bot.command('start', async (ctx) => {
    await upsertUser(ctx);
    await renderMainMenu(ctx);
  });

  bot.callbackQuery('menu:home', async (ctx) => {
    await upsertUser(ctx);
    await renderMainMenu(ctx, false);
  });

  bot.callbackQuery('menu:refresh', async (ctx) => {
    await upsertUser(ctx);
    await renderMainMenu(ctx, true);
  });

  bot.callbackQuery(/^cat:(\d+)$/, async (ctx) => {
    await upsertUser(ctx);
    await renderCategory(ctx, BigInt(ctx.match[1]));
  });

  bot.callbackQuery(/^prod:(\d+)$/, async (ctx) => {
    await upsertUser(ctx);
    await renderProduct(ctx, BigInt(ctx.match[1]));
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
      text: '✅ Đã đăng ký! Bot sẽ nhắn ngay khi có hàng về.',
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
        `🧾 <b>Đơn hàng ${escapeHtml(order.orderCode)}</b>`,
        `📦 Sản phẩm: ${escapeHtml(snapshot.name ?? '')}`,
        `🔢 Số lượng: <b>${order.quantity}</b>`,
        `💵 Tổng tiền: <b>${formatVnd(order.totalVnd)}</b>`,
        `⏳ Trạng thái: <b>Đang giữ kho (10 phút)</b>`,
        '',
        escapeHtml(ui.paymentGuide),
      ].join('\n');

      const kb = new InlineKeyboard()
        .text('🔄 Kiểm tra trạng thái', `ord:view:${order.id}`)
        .text('❌ Huỷ đơn', `ord:cancel:${order.id}`)
        .row()
        .text('🏠 Menu chính', 'menu:home');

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
      const kb = new InlineKeyboard().text('🏠 Menu chính', 'menu:home');
      await safeEditOrReply(
        ctx,
        `❌ Đơn hàng <b>${escapeHtml(owned.orderCode)}</b> đã được huỷ và nhả kho giữ.`,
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

    const orders = await deps.prisma.order.findMany({
      where: { botId, botUserId: user.id },
      orderBy: { id: 'desc' },
      take: 10,
    });

    const kb = new InlineKeyboard();
    for (const o of orders) {
      const snap = o.productSnapshotJson as { name?: string };
      kb.text(
        `${o.orderCode} · ${snap.name ?? ''} (${o.status})`.slice(0, 60),
        `ord:view:${o.id}`,
      ).row();
    }
    kb.text('🏠 Menu chính', 'menu:home');

    const text =
      orders.length > 0
        ? '📦 <b>10 đơn hàng gần nhất của bạn</b>\nBấm vào đơn để xem chi tiết hoặc lấy lại tài khoản:'
        : '📦 Bạn chưa có đơn hàng nào.';
    await safeEditOrReply(ctx, text, kb);
  });

  bot.callbackQuery(/^ord:view:(\d+)$/, async (ctx) => {
    const user = await upsertUser(ctx);
    if (!user) return;
    const orderId = BigInt(ctx.match[1]);

    const order = await deps.prisma.order.findFirst({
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
    });
    if (!order) {
      await ctx.answerCallbackQuery({ text: 'Không tìm thấy đơn hàng' });
      return;
    }

    const snap = order.productSnapshotJson as { name?: string };
    const lines = [
      `🧾 <b>Đơn hàng ${escapeHtml(order.orderCode)}</b>`,
      `📦 ${escapeHtml(snap.name ?? order.product.name)} × ${order.quantity}`,
      `💵 Tổng: <b>${formatVnd(order.totalVnd)}</b>`,
      `📌 Trạng thái: <b>${order.status}</b>`,
    ];

    if (order.warrantyExpiresAt) {
      lines.push(
        `🛡 Hạn bảo hành: ${order.warrantyExpiresAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
      );
    }

    const kb = new InlineKeyboard();

    if (order.status === OrderStatus.DELIVERED) {
      if (order.product.stockMode === StockMode.INFINITE) {
        const content = order.product.infiniteContentEncrypted
          ? deps.crypto.decrypt(order.product.infiniteContentEncrypted)
          : '(Trống)';
        lines.push('', `🔑 <b>Nội dung:</b>\n<code>${escapeHtml(content)}</code>`);
      } else if (order.accounts.length <= 10) {
        const creds = order.accounts.map((a) =>
          deps.crypto.decrypt(a.credentialEncrypted),
        );
        lines.push(
          '',
          `🔑 <b>Tài khoản (${creds.length}):</b>\n<code>${escapeHtml(creds.join('\n'))}</code>`,
        );
      } else {
        lines.push(
          '',
          `🔑 Đơn gồm ${order.accounts.length} tài khoản (bấm tải tệp .txt bên dưới).`,
        );
        kb.text('📄 Tải tệp tài khoản (.txt)', `ord:txt:${order.id}`).row();
      }

      kb.text('🛠 Báo lỗi / Bảo hành đơn này', `ticket:open:${order.id}`).row();
    } else if (order.status === OrderStatus.PENDING_PAYMENT) {
      kb.text('🔄 Kiểm tra lại', `ord:view:${order.id}`)
        .text('❌ Huỷ đơn', `ord:cancel:${order.id}`)
        .row();
    }

    kb.text('📦 Danh sách đơn', 'orders:list').text('🏠 Menu chính', 'menu:home');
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
      .text('📦 Chọn đơn cần bảo hành', 'orders:list')
      .row()
      .text('🏠 Menu chính', 'menu:home');
    await safeEditOrReply(
      ctx,
      `🛠 <b>Hỗ trợ & Bảo hành</b>\n${escapeHtml(ui.supportContact)}\n\nĐể gửi yêu cầu bảo hành, hãy mở <b>Đơn của tôi</b> và bấm <b>Báo lỗi / Bảo hành</b> trên đơn cần hỗ trợ.`,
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
      '✍️ Vui lòng nhắn mô tả lỗi bạn gặp phải (tài khoản sai mật khẩu, checkpoint, hết hạn...) để mở ticket bảo hành ngay:',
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
        `✅ Đã tạo yêu cầu bảo hành <b>#${ticket.id}</b>. Nhân viên hỗ trợ sẽ kiểm tra và phản hồi sớm nhất!`,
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
      await ctx.reply(`📩 Đã ghi nhận phản hồi của bạn vào ticket #${openTicket.id}.`);
    }
  });

  return bot;
}
