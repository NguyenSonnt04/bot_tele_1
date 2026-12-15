import { Context, InlineKeyboard } from 'grammy';
import { randomInt } from 'node:crypto';
import { Prisma, Referral } from '@prisma/client';
import { BotUiConfig, formatVnd } from '@bot/shared';
import { queueShopNotice } from './shop-notices';
import { PrismaService } from '../../common/prisma/prisma.service';

export const communityFields = {
  channelChat: true, channelUrl: true, requireMembership: true, enableReferrals: true,
  inviterProductId: true, newcomerProductId: true, inviterQuantity: true, newcomerQuantity: true,
} as const;
type Settings = Prisma.BotGetPayload<{ select: typeof communityFields }>;

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export async function getShortInviteCode(prisma: PrismaService, user: { id: bigint; shortInviteCode: string | null }) {
  const previous = user.shortInviteCode;
  if (previous && previous === previous.toUpperCase()) return previous;
  let preferred = previous?.toUpperCase();
  for (let attempt = 0; attempt < 64; attempt++) {
    const code = preferred ?? Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
    preferred = undefined;
    if (!/[A-Z]/.test(code) || !/\d/.test(code)) continue;
    try {
      const result = await prisma.botUser.updateMany({
        where: { id: user.id, shortInviteCode: previous },
        data: { shortInviteCode: code, ...(previous ? { legacyShortInviteCode: previous } : {}) },
      });
      if (result.count) return code;
      const saved = await prisma.botUser.findUniqueOrThrow({ where: { id: user.id }, select: { shortInviteCode: true } });
      if (saved.shortInviteCode) return saved.shortInviteCode;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
  }
  throw new Error('Chưa cấp được mã mời. Vui lòng thử lại.');
}

export async function rememberStart(prisma: PrismaService, botId: bigint, ctx: Context, target: string, settings: Settings) {
  const from = ctx.from!;
  const telegramUserId = BigInt(from.id);
  const destination = /^(product_[1-9]\d{0,17}|invite)$/.test(target) ? target : undefined;
  return prisma.$transaction(async tx => {
    // Only the transaction that inserts this bot's customer can attribute a referral.
    const inserted = await tx.botUser.createMany({ skipDuplicates: true, data: {
      botId, telegramUserId, username: from.username, firstName: from.first_name, lastName: from.last_name,
    } });
    const user = await tx.botUser.update({ where: { botId_telegramUserId: { botId, telegramUserId } }, data: {
      isBlocked: false, lastSeenAt: new Date(), pendingTarget: destination,
      username: from.username ?? null, firstName: from.first_name, lastName: from.last_name ?? null,
    } });
    if (!inserted.count || !settings.enableReferrals || !target.startsWith('ref_')) return user;
    const code = target.slice(4);
    let lookup: Prisma.BotUserWhereInput;
    if (/^[a-zA-Z0-9]{6}$/.test(code) && /[a-zA-Z]/.test(code)) {
      lookup = { OR: [{ shortInviteCode: code }, { legacyShortInviteCode: code }] };
    } else if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(code)) {
      lookup = { inviteCode: code };
    } else if (/^[1-9]\d{0,17}$/.test(code)) {
      // Previously shared links used the inviter's internal customer ID.
      lookup = { id: BigInt(code) };
    } else return user;
    const inviter = await tx.botUser.findFirst({ where: { botId, ...lookup } });
    if (!inviter || inviter.id === user.id) return user;
    const products = await tx.product.findMany({ where: {
      botId, stockMode: 'ACCOUNT_POOL', isActive: true, isArchived: false,
      id: { in: [settings.inviterProductId, settings.newcomerProductId].filter((n): n is bigint => n !== null) },
    } });
    const inviterProduct = products.find(p => p.id === settings.inviterProductId);
    const newcomerProduct = products.find(p => p.id === settings.newcomerProductId);
    if (inviterProduct && newcomerProduct) await tx.referral.create({ data: {
      botId, inviterId: inviter.id, newcomerId: user.id,
      inviterProductId: inviterProduct.id, inviterProductName: inviterProduct.name, inviterQuantity: settings.inviterQuantity,
      newcomerProductId: newcomerProduct.id, newcomerProductName: newcomerProduct.name, newcomerQuantity: settings.newcomerQuantity,
    } });
    return user;
  });
}

export async function joinPrompt(ctx: Context, settings: Settings) {
  const keyboard = new InlineKeyboard().url('📣 Tham gia kênh', settings.channelUrl).row().text('✅ Tôi đã tham gia', 'channel:check');
  let message = '🔐 Bạn cần tham gia kênh của shop trước khi sử dụng bot.\nSau khi tham gia, bấm Tôi đã tham gia để xác nhận.';
  try {
    const member = await ctx.api.getChatMember(settings.channelChat, ctx.from!.id);
    if (['creator', 'administrator', 'member'].includes(member.status) || (member.status === 'restricted' && member.is_member)) return true;
  } catch {
    message = 'Bot chưa kiểm tra được thành viên kênh. Bạn có thể thử lại hoặc liên hệ shop.';
  }
  if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => undefined);
  await ctx.reply(message, { reply_markup: keyboard });
  return false;
}

export async function qualifyReferral(prisma: PrismaService, botId: bigint, userId: bigint) {
  return prisma.$transaction(async tx => {
    const claimed = await tx.referral.updateMany({
      where: { newcomerId: userId, newcomer: { botId, bot: { enableReferrals: true } }, status: 'JOINING' }, data: { status: 'WAITING_STOCK' },
    });
    if (!claimed.count) return false;
    await tx.jobOutbox.create({ data: { botId, jobType: 'ALLOCATE_REFERRAL', payloadJson: { newcomerId: String(userId) } } });
    return true;
  });
}

export class AwaitingStock extends Error {}

export async function allocateRewards(prisma: PrismaService, botId: bigint, newcomerId: bigint) {
  await prisma.$transaction(async tx => {
    const claimed = await tx.referral.updateMany({
      where: { newcomerId, newcomer: { botId }, status: 'WAITING_STOCK' }, data: { status: 'DELIVERING' },
    });
    if (!claimed.count) return;
    const ref = await tx.referral.findUniqueOrThrow({ where: { newcomerId } });
    for (const side of ['inviter', 'newcomer'] as const) {
      const productId = ref[`${side}ProductId`];
      const quantity = ref[`${side}Quantity`];
      const userId = ref[`${side}Id`];
      const product = await tx.product.findFirst({ where: { id: productId, botId, stockMode: 'ACCOUNT_POOL' } });
      if (!product) throw new AwaitingStock();
      const accounts = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM product_accounts WHERE product_id = ${productId} AND bot_id = ${botId} AND status = 'AVAILABLE'
        ORDER BY id LIMIT ${quantity} FOR UPDATE SKIP LOCKED`;
      if (accounts.length < quantity) throw new AwaitingStock();
      const now = new Date();
      const order = await tx.order.create({ data: {
        botId, botUserId: userId, productId, orderCode: `REF-${ref.id}-${side === 'inviter' ? 'A' : 'B'}`,
        quantity, unitPriceVnd: 0, totalVnd: 0, status: 'PAID', paidAt: now,
        productSnapshotJson: { name: ref[`${side}ProductName`], priceVnd: 0, stockMode: product.stockMode, warrantyCode: product.warrantyCode, warrantyHours: product.warrantyHours },
      } });
      await tx.productAccount.updateMany({ where: { id: { in: accounts.map(a => a.id) } }, data: { status: 'SOLD', soldAt: now, orderId: order.id } });
      await tx.jobOutbox.create({ data: { botId, jobType: 'DELIVER_ORDER', payloadJson: {
        botUserId: String(userId), orderId: String(order.id), referralId: String(ref.id), side,
      } } });
    }
  });
}

export async function markRewardSent(tx: Prisma.TransactionClient, botId: bigint, referralId: bigint, side: string) {
  const ref = await tx.referral.update({
    where: { id: referralId, botId }, data: side === 'inviter' ? { inviterSent: true } : { newcomerSent: true },
  });
  if (!ref.inviterSent || !ref.newcomerSent || ref.status !== 'DELIVERING') return;
  await tx.referral.update({ where: { id: ref.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
  const bot = await tx.bot.findUniqueOrThrow({ where: { id: botId }, select: { postReferrals: true, channelChat: true, enableReferrals: true } });
  if (bot.enableReferrals && bot.postReferrals && bot.channelChat) await tx.jobOutbox.create({ data: {
    botId, jobType: 'CHANNEL_REFERRAL', payloadJson: { referralId: String(ref.id), channelChat: bot.channelChat },
  } });
}

export function referralPost(ref: Referral & { inviter: { telegramUserId: bigint }; newcomer: { telegramUserId: bigint } }) {
  const mask = (id: bigint) => '***' + String(id).slice(-3) + '***';
  return [
    '🎉 Vừa có lượt mời thành công!', '',
    '👑 Người mời: ' + mask(ref.inviter.telegramUserId),
    `🎁 Phần thưởng: +${ref.inviterQuantity} ${ref.inviterProductName}`,
    '🆕 Bạn mới: ' + mask(ref.newcomer.telegramUserId),
    `🎁 Quà chào mừng: +${ref.newcomerQuantity} ${ref.newcomerProductName}`,
    '🧾 Mã GD: REF-' + String(ref.id).padStart(5, '0'),
    ref.completedAt?.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
  ].join('\n');
}

export async function queueRestock(tx: Prisma.TransactionClient, productId: bigint, added: number) {
  if (!added) return;
  const p = await tx.product.findFirst({ where: { id: productId, isArchived: false, isActive: true },
    select: { botId: true, name: true, priceVnd: true, availableCount: true, bot: { select: { channelChat: true, postRestocks: true, uiConfigJson: true } } },
  });
  if (!p) return;
  await queueShopNotice(tx, p.botId, 'restocks', `Đã nhập ${added} · ${p.name}\nTồn kho: ${p.availableCount}`);
  if (p.bot.postRestocks && p.bot.channelChat) await tx.jobOutbox.create({ data: { botId: p.botId, jobType: 'CHANNEL_RESTOCK', payloadJson: {
    productId: String(productId), channelChat: p.bot.channelChat,
    text: `📦 Có hàng mới\n\nSản phẩm: ${p.name}\nGiá: ${formatVnd(p.priceVnd, (p.bot.uiConfigJson as Partial<BotUiConfig>)?.currencyLabel)}\nVừa nhập: +${added}\nCòn lại: ${p.availableCount}`,
  } } });
}
