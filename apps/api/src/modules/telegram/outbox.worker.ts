import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  AccountStatus,
  JobOutbox,
  OutboxLane,
  OutboxStatus,
  Prisma,
  StockMode,
} from '@prisma/client';
import { HttpError, InputFile, InlineKeyboard } from 'grammy';
import { DEFAULT_BOT_UI_CONFIG, BotUiConfig, formatVnd } from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { TelegramManagerService } from './telegram-manager.service';
import { allocateRewards, AwaitingStock, markRewardSent, productChannelJobs, productNoticeJobs, referralPost } from './community';
import { dueProductNoticeIds } from './product-notice-queue';
import { noticeTopics, queueShopNotice, submittedFormNotice } from './shop-notices';
import { ORDER_PAYMENT_UI, withIcon } from './payment-message';
import { shopUi, translator } from './shop-language';
import { deliveryQuestion, deliveryStep, type DeliverySnapshot } from '../orders/order-form';
import { deliveryInFlight, fulfillmentPaid, uncertainDelivery } from '../orders/fulfillment-proof';
import { assertNotRefunding } from '../orders/pending-refund';
import { supplierHasEnoughTime } from '../suppliers/supplier-api';
import { conflictsWithInventory, DUPLICATE_SUPPLIER_ITEMS } from '../suppliers/supplier-credentials';
import { DELIVER_SUPPLIER_ORDER, SUPPLIER_PURCHASE } from '../suppliers/supplier-fulfillment';

class DeliveryError extends Error {}
class DuplicateDelivery extends Error {}

const jobLeaseMs = 300_000;
const pollLimit = 15;
const maxNoticeAttempts = 2; // Initial send plus one automatic retry per recipient.
const orderJobs = [ORDER_PAYMENT_UI, 'DELIVER_ORDER', DELIVER_SUPPLIER_ORDER, 'DELIVER_WARRANTY_SWAP'];

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function isDefaultDeliveryTemplate(template: string): boolean {
  const trimmed = template.trim();
  return !trimmed
    || trimmed === DEFAULT_BOT_UI_CONFIG.deliveryTemplate.trim()
    || /^✅?\s*Đơn hàng \{\{orderCode\}\} đã hoàn tất[.!]/.test(trimmed);
}

@Injectable()
export class OutboxWorker {
  private readonly logger = new Logger(OutboxWorker.name);
  private readonly processing = new Set<'orders' | 'other'>();
  private readonly busyProducts = new Set<string>();
  private nextBroadcastAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly telegramManager: TelegramManagerService,
  ) {}

  @Cron('* * * * * *')
  async pollOutbox() {
    await Promise.all([this.pollGroup('orders'), this.pollGroup('other'), this.pollProductNotices()]);
  }

  // Reserve slots before awaiting so all broadcasts share ~20 starts/sec per worker.
  private async waitForBroadcastSlot() {
    const now = Date.now();
    const slot = Math.max(now, this.nextBroadcastAt);
    this.nextBroadcastAt = slot + 50;
    if (slot > now) await new Promise(resolve => setTimeout(resolve, slot - now));
  }

  private async pollProductNotices(botId?: bigint) {
    const capacity = pollLimit - this.busyProducts.size;
    if (capacity <= 0) return;
    const now = new Date();
    const ids = await dueProductNoticeIds(this.prisma, now, capacity, botId, [...this.busyProducts]);
    if (!ids.length) return;
    const jobs = await this.prisma.jobOutbox.findMany({
      where: { id: { in: ids }, status: { in: ['PENDING', 'PROCESSING'] }, nextRunAt: { lte: now } },
      orderBy: [{ lane: 'asc' }, { id: 'asc' }],
    });
    const groups = new Map<string, JobOutbox[]>();
    for (const job of jobs) {
      const productId = String((job.payloadJson as Prisma.JsonObject).productId);
      const group = groups.get(productId);
      if (group) group.push(job);
      else groups.set(productId, [job]);
    }
    // A slow Telegram response holds only its own product, even across cron ticks.
    await Promise.all([...groups].map(async ([productId, group]) => {
      if (this.busyProducts.has(productId) || this.busyProducts.size >= pollLimit) return;
      this.busyProducts.add(productId);
      try {
        for (const job of group) {
          await this.waitForBroadcastSlot();
          await this.processOne(job);
        }
      } finally {
        this.busyProducts.delete(productId);
      }
    }));
  }

  private async pollGroup(group: 'orders' | 'other') {
    if (this.processing.has(group)) return;
    this.processing.add(group);
    try {
      // Preserve receipt/delivery order without waiting for broadcasts or shop notices.
      const now = new Date();
      const filter: Prisma.JobOutboxWhereInput = group === 'orders'
        ? { jobType: { in: orderJobs } }
        : { jobType: { notIn: [SUPPLIER_PURCHASE, ...orderJobs, ...productNoticeJobs] } };
      const jobs = await this.prisma.jobOutbox.findMany({
        where: {
          nextRunAt: { lte: now },
          status: { in: [OutboxStatus.PENDING, OutboxStatus.PROCESSING] },
          ...filter,
        },
        orderBy: [{ lane: 'asc' }, { id: 'asc' }],
        take: pollLimit,
      });

      for (const job of jobs) {
        if (job.lane === OutboxLane.BROADCAST) await this.waitForBroadcastSlot();
        await this.processOne(job);
      }
    } finally {
      this.processing.delete(group);
    }
  }

  private updateClaimed(
    db: Pick<Prisma.TransactionClient, 'jobOutbox'>,
    job: Pick<JobOutbox, 'id' | 'attempts' | 'nextRunAt'>,
    data: Prisma.JobOutboxUpdateManyMutationInput,
  ) {
    return db.jobOutbox.updateMany({
      where: { id: job.id, attempts: job.attempts, nextRunAt: job.nextRunAt, status: OutboxStatus.PROCESSING },
      data,
    });
  }

  private async processOne(candidate: JobOutbox) {
    // A worker may have stopped after claiming the final attempt.
    if (productNoticeJobs.includes(candidate.jobType) && candidate.attempts >= maxNoticeAttempts) {
      await this.prisma.jobOutbox.updateMany({
        where: {
          id: candidate.id, attempts: candidate.attempts, nextRunAt: { lte: new Date() },
          status: { in: ['PENDING', 'PROCESSING'] },
        },
        data: { status: 'FAILED', lastError: 'Không xác nhận được kết quả sau khi gửi lại.' },
      });
      return;
    }
    const supplierDelivery = candidate.jobType === DELIVER_SUPPLIER_ORDER;
    const warrantyDelivery = candidate.jobType === 'DELIVER_WARRANTY_SWAP';
    const orderDelivery = supplierDelivery || candidate.jobType === 'DELIVER_ORDER';
    const leaseUntil = new Date(Date.now() + jobLeaseMs);
    const claimed = await this.prisma.jobOutbox.updateMany({
      where: {
        id: candidate.id,
        attempts: candidate.attempts,
        // A stale reader must not reclaim a lease after another worker marked the send.
        ...((orderDelivery || warrantyDelivery) ? { lastError: candidate.lastError } : {}),
        status: { in: [OutboxStatus.PENDING, OutboxStatus.PROCESSING] },
        nextRunAt: { lte: new Date() },
      },
      data: {
        status: OutboxStatus.PROCESSING,
        attempts: { increment: 1 },
        nextRunAt: leaseUntil,
      },
    });
    if (claimed.count === 0) return;

    const job = { ...candidate, attempts: candidate.attempts + 1, nextRunAt: leaseUntil };
    let sending = false;
    let sent = false;
    const beginDelivery = async () => {
      // Commit before the external side effect. A crash after this point requires review.
      const owned = await this.prisma.$transaction(async tx => {
        const payload = job.payloadJson as Prisma.JsonObject;
        const orderId = BigInt(String(payload.orderId));
        // A job lease protects just one row. Different jobs for the same order
        // must also agree which one may send credentials before contacting Telegram.
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND bot_id = ${job.botId} FOR UPDATE`;
        const current = await tx.order.findFirst({ where: { id: orderId, botId: job.botId,
          botUserId: BigInt(String(payload.botUserId)) } });
        if (!current || (warrantyDelivery ? current.status !== 'DELIVERED' : current.status !== 'PAID')) {
          throw new DuplicateDelivery();
        }
        const prior = await tx.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM job_outbox WHERE bot_id = ${job.botId} AND id <> ${job.id}
            AND payload_json->>'orderId' = ${String(orderId)}
            AND ((${warrantyDelivery} AND job_type = 'DELIVER_WARRANTY_SWAP'
                AND payload_json->>'newAccountId' = ${String(payload.newAccountId)})
              OR (${orderDelivery} AND job_type IN ('DELIVER_ORDER','DELIVER_SUPPLIER_ORDER')))
            AND (status = 'DONE' OR last_error IN (${deliveryInFlight}, ${uncertainDelivery})) LIMIT 1`;
        if (prior.length) throw new DuplicateDelivery();
        if (warrantyDelivery) await assertNotRefunding(tx, orderId);
        else if (!await fulfillmentPaid(tx, current)) {
          throw new DeliveryError('Thiếu chứng từ thanh toán hoặc đơn đang hoàn tiền. Cần đối soát trước khi giao.');
        }
        return this.updateClaimed(tx, job, { lastError: deliveryInFlight });
      });
      if (!owned.count) throw new DeliveryError('Tác vụ đã chuyển sang worker khác.');
      sending = true;
    };

    try {
      if ((orderDelivery || warrantyDelivery) && candidate.lastError === deliveryInFlight) {
        throw new DeliveryError(uncertainDelivery);
      }
      const payload = job.payloadJson as Record<string, unknown>;
      if (job.jobType === 'ALLOCATE_REFERRAL' || job.jobType.startsWith('CHANNEL_')) {
        if (job.jobType === 'ALLOCATE_REFERRAL') {
          await allocateRewards(this.prisma, job.botId, BigInt(String(payload.newcomerId)));
        } else {
          const receipt = await this.postToChannel(job.botId, job.jobType, payload);
          await this.updateClaimed(this.prisma, job, {
            status: 'DONE', lastError: null, payloadJson: { ...(job.payloadJson as Prisma.JsonObject), ...receipt },
          });
          return;
        }
        await this.updateClaimed(this.prisma, job, { status: 'DONE', lastError: null });
        return;
      }
      if (job.jobType === 'SHOP_NOTICE') {
        const topic = String(payload.topic);
        if (!noticeTopics.some(key => key === topic)) throw new Error('Loại thông báo không hợp lệ');
        const recipient = await this.prisma.notificationRecipient.findFirst({ where: {
          botId: job.botId, id: BigInt(String(payload.recipientId)), threadId: Number(payload.threadId ?? 0), [topic]: true,
        } });
        const form = topic === 'forms' && typeof payload.formOrderId === 'string';
        const text = recipient && form
          ? await submittedFormNotice(this.prisma, job.botId, BigInt(String(payload.formOrderId)),
            payload.includeAnswer === true && recipient.includeFormAnswer)
          : String(payload.text);
        if (recipient && text) {
          const bot = await this.telegramManager.getOrCreateBot(job.botId);
          await bot.api.sendMessage(recipient.chatId, text, {
            message_thread_id: recipient.threadId || undefined,
            ...(form || topic === 'newOrders' || topic === 'deposits'
              ? { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } } : {}),
          });
        }
        await this.updateClaimed(this.prisma, job, { status: 'DONE', lastError: null });
        return;
      }
      const botUserId = BigInt(String(payload.botUserId));
      const user = await this.prisma.botUser.findFirst({
        where: { id: botUserId, botId: job.botId },
      });
      const marketing = job.jobType === 'RESTOCK_ALERT' || job.jobType === 'BROADCAST_MESSAGE';
      if (!user || user.isBlocked || (marketing && user.adminBlocked)) {
        if (job.jobType === 'TICKET_ADMIN_REPLY') return await this.failTicketReply(job, !!user?.isBlocked);
        if (orderDelivery || warrantyDelivery) throw new DeliveryError('Khách đã chặn bot hoặc không còn trong danh sách.');
        await this.updateClaimed(this.prisma, job, {
          status: OutboxStatus.DONE,
          lastError: job.jobType === 'RESTOCK_ALERT' ? 'Khách bị chặn hoặc không còn trong danh sách.' : 'User blocked or missing',
        });
        return;
      }

      const bot = await this.telegramManager.getOrCreateBot(job.botId);
      const chatId = Number(user.telegramUserId);
      const english = user.menuLanguage === 'en';
      const tr = translator(english);
      const messageText = english && typeof payload.textEn === 'string' ? payload.textEn : payload.text;

      let sentOrder: Awaited<ReturnType<OutboxWorker['deliverOrder']>> | undefined;
      if (orderDelivery) {
        sentOrder = await this.deliverOrder(bot, chatId, BigInt(String(payload.orderId)), job.botId, user.id, !!payload.referralId, beginDelivery, supplierDelivery, english);
        sent = !!sentOrder;
      } else if (warrantyDelivery) {
        await this.deliverWarrantySwap(bot, chatId, job.botId, user.id, payload, beginDelivery, english);
        sent = true;
      } else if (job.jobType === 'PREORDER_READY' && !user.adminBlocked) {
        const request = await this.prisma.restockSubscription.findFirst({
          where: { id: BigInt(String(payload.subscriptionId)), botId: job.botId, botUserId, status: 'NOTIFIED',
            notifiedAt: new Date(String(payload.notifiedAt)), product: { isActive: true, isArchived: false } },
          include: { product: { select: { name: true, availableCount: true } } },
        });
        if (request?.preorderQuantity) {
          if (request.product.availableCount < request.preorderQuantity) {
            await this.prisma.restockSubscription.updateMany({
              where: { id: request.id, status: 'NOTIFIED', notifiedAt: request.notifiedAt },
              data: { status: 'WAITING', notifiedAt: null },
            });
          } else {
            await bot.api.sendMessage(chatId, tr(`Đã có hàng cho yêu cầu đặt trước ${request.product.name} × ${request.preorderQuantity}. Kiểm tra giá và xác nhận mua để giữ hàng.`, `Your preorder is in stock: ${request.product.name} × ${request.preorderQuantity}. Review the price and confirm your purchase to reserve it.`),
              { reply_markup: new InlineKeyboard().text(tr('Xem giá và mua', 'Review price and buy'), `buy:${request.productId}:${request.preorderQuantity}`) });
          }
        }
      } else if (job.jobType === 'DELIVERY_FORM') {
        const order = await this.prisma.order.findFirst({ where: {
          id: BigInt(String(payload.orderId)), botId: job.botId, botUserId, status: 'PAID', deliveryAnswer: null,
        } });
        const question = order && deliveryStep(order, english);
        if (order && question && question.step !== undefined) {
          await bot.api.sendMessage(chatId, deliveryQuestion(order.orderCode, question.prompt, question.step, english), {
            reply_markup: { force_reply: true },
          });
        } else if (order) await bot.api.sendMessage(chatId,
          tr(`Đã nhận tiền đơn ${order.orderCode}. Vui lòng gửi thông tin để shop giao hàng.`, `Payment received for order ${order.orderCode}. Please send your delivery details.`),
          { reply_markup: new InlineKeyboard().text(tr('Gửi thông tin nhận hàng', 'Send delivery details'), 'form:' + order.id) });
      } else if (job.jobType === 'TICKET_ADMIN_REPLY') {
        const ticket = await this.prisma.ticket.findFirst({
          where: { id: BigInt(String(payload.ticketId)), botId: job.botId, botUserId: user.id }, select: { id: true },
        });
        if (!ticket) return await this.failTicketReply(job, false);
        await bot.api.sendMessage(
          chatId,
          `<b>${tr('Phản hồi ticket', 'Reply to ticket')} #${payload.ticketId}:</b>\n${escapeHtml(String(payload.content ?? ''))}`,
          { parse_mode: 'HTML' },
        );
      } else if (job.jobType === 'RESTOCK_ALERT') {
        const sent = await this.sendRestockAlert(
          bot,
          chatId,
          job.botId,
          BigInt(String(payload.productId)),
          typeof messageText === 'string' ? messageText : undefined,
          typeof payload.buttonLabel === 'string' ? payload.buttonLabel : undefined,
          english,
        );
        await this.updateClaimed(this.prisma, job, {
          status: 'DONE', lastError: sent ? null : 'Sản phẩm đã ngừng bán.',
        });
        return;
      } else if (job.jobType === 'PAYMENT_NOTICE') {
        if (payload.kind === 'PARTIAL') {
          const currentOrder = typeof payload.orderId === 'string' && /^\d+$/.test(payload.orderId) && await this.prisma.order.findFirst({
            where: {
              id: BigInt(payload.orderId), botId: job.botId, botUserId: user.id,
              status: 'PENDING_PAYMENT', reservedUntil: { gt: new Date() },
            },
            select: {
              orderCode: true,
              allocations: { orderBy: { id: 'desc' }, take: 1, select: { id: true } },
            },
          });
          if (!currentOrder || !currentOrder.allocations.length
            || (payload.allocationId != null && String(currentOrder.allocations[0].id) !== payload.allocationId)) {
            await this.updateClaimed(this.prisma, job, { status: OutboxStatus.DONE, lastError: 'Skipped stale partial notice' });
            return;
          }
          // A balance embedded in a message (including older queued messages)
          // can become stale while Telegram retries. Open the live invoice instead.
          await bot.api.sendMessage(chatId,
            tr(`Đơn ${currentOrder.orderCode} đã nhận một phần tiền. Kiểm tra số tiền còn thiếu trước khi chuyển tiếp. Không dùng lại mã QR cũ.`, `Partial payment received for order ${currentOrder.orderCode}. Check the remaining balance before paying. Do not reuse the old QR code.`),
            { reply_markup: new InlineKeyboard().text(tr('Kiểm tra thanh toán', 'Check payment'), `ord:chk:${payload.orderId}`) },
          );
        } else {
          const helpOrderId = typeof payload.helpOrderId === 'string' && /^\d+$/.test(payload.helpOrderId)
            ? payload.helpOrderId
            : undefined;
          if (payload.kind === 'BINANCE_REVIEW' && (!helpOrderId || !await this.prisma.order.findFirst({
            where: { id: BigInt(helpOrderId), botId: job.botId, botUserId: user.id, status: 'EXCEPTION', paymentMethod: 'BINANCE_USDT', paidAt: { not: null } },
            select: { id: true },
          }))) {
            await this.updateClaimed(this.prisma, job, { status: OutboxStatus.DONE, lastError: null });
            return;
          }
          await bot.api.sendMessage(
            chatId,
            String(messageText),
            helpOrderId ? { reply_markup: new InlineKeyboard().text(tr('💬 Liên hệ hỗ trợ', '💬 Contact support'), `ord:help:${helpOrderId}`) } : undefined,
          );
        }
      } else if (job.jobType === ORDER_PAYMENT_UI) {
        await this.updatePaymentMessage(bot, chatId, job.botId, payload, english);
      } else if (job.jobType === 'BROADCAST_MESSAGE') {
        const text = String(messageText ?? '');
        const buttonLabel = payload.buttonLabel
          ? String(payload.buttonLabel)
          : '';
        const buttonUrl = payload.buttonUrl ? String(payload.buttonUrl) : '';
        const replyMarkup =
          buttonLabel && /^https?:\/\//i.test(buttonUrl)
            ? new InlineKeyboard().url(buttonLabel.slice(0, 48), buttonUrl)
            : undefined;
        await bot.api.sendMessage(chatId, text, {
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      }

      await this.prisma.$transaction(async tx => {
        const owned = await this.updateClaimed(tx, job, { status: 'DONE', lastError: null });
        if (!owned.count || !sentOrder) return;
        const delivered = await tx.order.updateMany({
          where: { id: sentOrder.id, botId: job.botId, status: 'PAID' },
          data: {
            status: 'DELIVERED', adminStatus: null, deliveredAt: sentOrder.deliveredAt, warrantyExpiresAt: sentOrder.warrantyExpiresAt,
            paymentMessageId: null,
          },
        });
        if (payload.referralId) {
          await markRewardSent(tx, job.botId, BigInt(String(payload.referralId)), String(payload.side));
        } else if (delivered.count) {
          await queueShopNotice(tx, job.botId, 'orders', (supplierDelivery ? 'Đã giao đơn API ' : 'Đã hoàn tất đơn ') + sentOrder.orderCode);
        }
      });
    } catch (err) {
      if (err instanceof DuplicateDelivery) {
        await this.updateClaimed(this.prisma, job, { status: 'FAILED', lastError: 'Tác vụ trùng hoặc đơn không còn đủ điều kiện giao.' });
      } else if (orderDelivery || warrantyDelivery) {
        const transport = err as { name?: string; code?: string; cause?: { code?: string } } | null;
        const ambiguous = sent || (sending && (err instanceof HttpError || err instanceof TypeError ||
          ['AbortError', 'TimeoutError'].includes(transport?.name ?? '') ||
          /^(EPIPE|ECONNRESET|ETIMEDOUT|UND_ERR_)/.test(transport?.code ?? transport?.cause?.code ?? '')));
        await this.handleDeliveryError(job, ambiguous ? new DeliveryError(uncertainDelivery) : err, supplierDelivery);
      } else if (err instanceof AwaitingStock) {
        if (err.blocked) {
          await this.updateClaimed(this.prisma, job, {
            status: 'PENDING', nextRunAt: new Date(Date.now() + 300_000),
            attempts: { decrement: 1 }, lastError: 'Tạm dừng cấp quà vì có thành viên bị chặn.',
          });
          return;
        }
        await this.prisma.$transaction(async tx => {
          const payload = job.payloadJson as { newcomerId: string; notified?: boolean };
          const owned = await this.updateClaimed(tx, job, {
            status: 'PENDING', payloadJson: { ...payload, notified: true }, nextRunAt: new Date(Date.now() + 60_000),
            attempts: { decrement: 1 }, lastError: 'Đang chờ nhập quà',
          });
          if (!owned.count) return;
          if (!payload.notified) {
            const ref = await tx.referral.findUniqueOrThrow({ where: { newcomerId: BigInt(payload.newcomerId) } });
            await tx.jobOutbox.create({ data: { botId: job.botId, jobType: 'BROADCAST_MESSAGE', payloadJson: {
              textEn: `🎁 Referral REF-${ref.id} recorded. Both rewards will be sent when stock is available.`,
              botUserId: String(ref.inviterId), text: `🎁 Lượt mời REF-${ref.id} đã được ghi nhận. Quà của hai bạn sẽ được gửi khi shop nhập đủ hàng.`,
            } } });
          }
        });
      } else await this.handleError(job, err);
    }
  }

  private async postToChannel(botId: bigint, type: string, payload: Record<string, unknown>) {
    const settings = await this.prisma.bot.findUniqueOrThrow({ where: { id: botId },
      select: { channelChat: true, postRestocks: true, postReferrals: true, enableReferrals: true },
    });
    if (!settings.channelChat || settings.channelChat !== payload.channelChat) return { skipped: 'Kênh đã thay đổi.' };
    let text: string, label: string, target: string;
    if (productChannelJobs.includes(type) && (payload.explicit === true || (type === 'CHANNEL_RESTOCK' && settings.postRestocks))) {
      const product = await this.prisma.product.findFirst({ where: { id: BigInt(String(payload.productId)), botId, isActive: true, isArchived: false } });
      if (!product) return { skipped: 'Sản phẩm đã ngừng bán.' };
      text = String(payload.text);
      const soldOut = product.stockMode === StockMode.ACCOUNT_POOL && product.availableCount === 0;
      label = typeof payload.buttonLabel === 'string' ? payload.buttonLabel : soldOut ? 'Xem sản phẩm' : '🛒 Mua ngay';
      target = 'product_' + product.id;
    } else if (type === 'CHANNEL_REFERRAL' && settings.postReferrals && settings.enableReferrals) {
      const ref = await this.prisma.referral.findFirstOrThrow({ where: { id: BigInt(String(payload.referralId)), newcomer: { botId }, status: 'COMPLETED' },
        include: { inviter: { select: { telegramUserId: true } }, newcomer: { select: { telegramUserId: true } } },
      });
      text = referralPost(ref);
      label = '🎁 Mời bạn - Nhận quà ngay';
      target = 'invite';
    } else return { skipped: 'Đã tắt đăng bài.' };
    const bot = await this.telegramManager.getOrCreateBot(botId);
    if (!bot.isInited()) bot.botInfo = await bot.api.getMe();
    const message = await bot.api.sendMessage(settings.channelChat, text, {
      reply_markup: new InlineKeyboard().url(label, `https://t.me/${bot.botInfo.username}?start=${target}`),
    });
    return { postedChatId: String(message.chat.id), messageId: message.message_id };
  }

  private async deliverOrder(
    bot: Awaited<ReturnType<TelegramManagerService['getOrCreateBot']>>,
    chatId: number,
    orderId: bigint,
    botId: bigint,
    botUserId: bigint,
    reward: boolean,
    beginDelivery: () => Promise<void>,
    supplierDelivery = false,
    english = false,
  ) {
    const order = await this.prisma.order.findFirstOrThrow({
      where: { id: orderId, botId, botUserId },
      include: {
        bot: { select: { uiConfigJson: true } },
        product: true,
        deliveryContent: true,
        supplierPurchase: true,
        accounts: {
          where: { status: AccountStatus.SOLD },
          orderBy: { id: 'asc' },
        },
      },
    });
    // Never infer that a historical DELIVERED record is safe to send again.
    if (order.status !== 'PAID') return;
    if (order.supplierPurchase && !supplierDelivery) throw new DeliveryError('Đơn nguồn cần tác vụ giao hàng API.');
    if (supplierDelivery) {
      const purchase = order.supplierPurchase;
      if (order.status !== 'PAID' || purchase?.status !== 'ACQUIRED' || order.accounts.length !== order.quantity) {
        throw new DeliveryError('Đơn chưa có đủ hàng API để giao.');
      }
      if (!supplierHasEnoughTime(purchase.expiresAt, purchase.minMinutes)) {
        throw new DeliveryError('Hàng không còn đủ hạn tại thời điểm gửi Telegram.');
      }
    }

    const ui = shopUi({
      ...DEFAULT_BOT_UI_CONFIG,
      ...((order.bot.uiConfigJson as Partial<BotUiConfig>) ?? {}),
    }, english);
    const { tr, locale } = ui;
    const snap = order.productSnapshotJson as {
      name?: string;
      customerNote?: string;
      requireDeliveryAnswer?: boolean;
      testOnly?: boolean;
      warrantyCode?: string;
      warrantyHours?: number;
      stockMode?: StockMode;
    };
    if (snap.testOnly || (snap as DeliverySnapshot).orderForm || (snap.requireDeliveryAnswer && !order.deliveryAnswer)) return;
    const warrantyHours = Number(snap.warrantyHours ?? 0);
    const warrantyInfo = warrantyHours > 0
      ? english ? `${snap.warrantyCode ? snap.warrantyCode + ' · ' : ''}${warrantyHours} h from delivery` : `${snap.warrantyCode ?? 'BH'} · ${warrantyHours} giờ kể từ khi giao`
      : tr('Bao đăng nhập lần đầu', 'First login guaranteed');

    const infinite = !reward && !supplierDelivery && (snap.stockMode ?? order.product.stockMode) === StockMode.INFINITE;
    // Also protect previously queued deliveries and legacy data predating the database guard.
    if (!infinite && order.accounts.length && await conflictsWithInventory(
      this.prisma, order.accounts.map(a => a.credentialHash), order.accounts.map(a => a.id),
    )) throw new DeliveryError(DUPLICATE_SUPPLIER_ITEMS);
    let creds: string[] = [];
    if (infinite) {
      const encrypted = order.deliveryContent?.encrypted ?? order.product.infiniteContentEncrypted;
      if (encrypted) creds = [this.crypto.decrypt(encrypted)];
    } else {
      creds = order.accounts.map((a) =>
        this.crypto.decrypt(a.credentialEncrypted),
      );
    }

    if (!creds.length || (!infinite && creds.length !== order.quantity)) {
      throw new DeliveryError('Đơn chưa có đủ nội dung đã cấp để giao.');
    }
    const expiry = supplierDelivery ? order.supplierPurchase?.expiresAt : null;
    const productName = snap.name ?? order.product.name;
    const useRichDefault = english || isDefaultDeliveryTemplate(ui.deliveryTemplate);
    const renderBody = (credentialsBlock: string, fileNote?: string) => {
      if (useRichDefault) {
        const lines = [
          reward ? tr('🎁 <b>Quà tặng đã sẵn sàng!</b>', '🎁 <b>Your reward is ready!</b>') : tr('✅ <b>Thanh toán thành công!</b>', '✅ <b>Payment successful!</b>'),
          '',
          reward ? tr('Chúc mừng bạn đã nhận được phần thưởng.', 'Congratulations on your reward!') : tr('Cảm ơn bạn đã mua hàng.', 'Thank you for your purchase.'),
          '',
          `<b>${tr('Mã đơn hàng', 'Order ID')}:</b> <code>#${escapeHtml(order.orderCode)}</code>`,
          `<b>${tr('Sản phẩm', 'Product')}:</b> ${escapeHtml(productName)}${order.quantity > 1 ? ` × ${order.quantity}` : ''}`,
        ];
        if (!reward) lines.push(`<b>${tr('Tổng tiền', 'Total')}:</b> ${escapeHtml(formatVnd(order.totalVnd, ui.currencyLabel))}`);
        lines.push(`<b>${tr('Bảo hành', 'Warranty')}:</b> ${escapeHtml(warrantyInfo)}`);
        if (expiry) lines.push(`<b>${tr('Hạn sớm nhất', 'Earliest expiry')}:</b> ${escapeHtml(expiry.toLocaleString(locale, { timeZone: 'Asia/Ho_Chi_Minh' }))}`);
        lines.push('', `» <b>${tr('Thông tin tài khoản', 'Account details')}:</b>`, credentialsBlock);
        if (fileNote) lines.push('', fileNote);
        return lines.join('\n');
      }
      const template = !ui.deliveryTemplate.includes('{{credentials}}')
        ? ui.deliveryTemplate + '\n\n{{credentials}}' : ui.deliveryTemplate;
      const body = escapeHtml(template)
        .replace('{{orderCode}}', () => escapeHtml(order.orderCode))
        .replace('{{productName}}', () => escapeHtml(productName))
        .replace('{{warrantyInfo}}', () => escapeHtml(warrantyInfo))
        .replace('{{credentials}}', () => credentialsBlock);
      return [
        body,
        expiry ? `<b>${tr('Hạn sớm nhất', 'Earliest expiry')}:</b> ${escapeHtml(expiry.toLocaleString(locale, { timeZone: 'Asia/Ho_Chi_Minh' }))}` : '',
        fileNote ?? '',
      ].filter(Boolean).join('\n\n');
    };

    const renderHtml = (credentialsBlock: string, fileNote?: string) => {
      const body = renderBody(credentialsBlock, fileNote);
      return snap.customerNote ? body + tr('\n\n<b>Ghi chú của shop</b>\n', '\n\n<b>Shop note</b>\n') + escapeHtml(snap.customerNote) : body;
    };

    const kb = new InlineKeyboard().text(tr('🛒 Mua tiếp', '🛒 Continue shopping'), 'menu:home');
    if (!reward) kb.text(tr('🔁 Mua lại', '🔁 Buy again'), `buy:${order.productId}:${order.quantity}`);
    kb.row()
      .text(tr('🛠 Bảo hành', '🛠 Warranty'), `ticket:open:${order.id}`)
      .text(withIcon('📦', ui.ordersBtnLabel), 'orders:list');

    const rawCreds = creds.join('\n');
    const codeBlock = `<pre><code class="language-${tr('chép', 'copy')}">${escapeHtml(rawCreds)}</code></pre>`;
    const attachFile = !infinite && creds.length > 1;
    const inlineMsg = renderHtml(
      codeBlock,
      attachFile ? tr('💬 Thông tin tài khoản được đính kèm trong file bên dưới.', '💬 Your account details are in the attached file.') : undefined,
    );
    const sendAsFileOnly = creds.length > 10 || inlineMsg.length > 3800;

    if (order.paymentMessageId) {
      await bot.api.deleteMessage(chatId, order.paymentMessageId).catch(() => undefined);
    }

    if (sendAsFileOnly) {
      const summary = renderHtml(
        tr(`<i>Đơn gồm ${creds.length} tài khoản.</i>`, `<i>Accounts in this order: ${creds.length}.</i>`),
        tr('💬 Thông tin tài khoản được đính kèm trong file bên dưới.', '💬 Your account details are in the attached file.'),
      );
      await bot.api.sendMessage(chatId, summary, { parse_mode: 'HTML', reply_markup: kb });
      await beginDelivery();
      await bot.api.sendDocument(
        chatId,
        new InputFile(Buffer.from(rawCreds, 'utf8'), `order_${order.orderCode}.txt`),
        { caption: tr(`Đơn hàng #${order.orderCode}`, `Order #${order.orderCode}`) },
      );
    } else {
      await beginDelivery();
      await bot.api.sendMessage(chatId, inlineMsg, { parse_mode: 'HTML', reply_markup: kb });
      if (attachFile) {
        // Inline message already delivered all credentials; a secondary file upload failure must not trigger duplicate sends.
        await bot.api.sendDocument(
          chatId,
          new InputFile(Buffer.from(rawCreds, 'utf8'), `order_${order.orderCode}.txt`),
          { caption: tr(`Đơn hàng #${order.orderCode}`, `Order #${order.orderCode}`) },
        ).catch(() => {
          this.logger.warn(`Đã gửi tin nhắn tài khoản đơn ${order.orderCode} nhưng chưa đính kèm được file .txt.`);
        });
      }
    }
    const deliveredAt = new Date();
    return {
      id: order.id, orderCode: order.orderCode, deliveredAt,
      warrantyExpiresAt: warrantyHours > 0 ? new Date(deliveredAt.getTime() + warrantyHours * 3600000) : null,
    };
  }

  private async removePaymentMessage(
    bot: Awaited<ReturnType<TelegramManagerService['getOrCreateBot']>>,
    chatId: number, messageId: number, english: boolean,
  ) {
    const tr = translator(english);
    const warning = tr('Thông tin thanh toán này đã hết hiệu lực. Không chuyển tiền theo tin nhắn cũ. Mở mục Đơn hàng để kiểm tra.', 'These payment details have expired. Do not use the old instructions. Check My Orders for the current status.');
    // Telegram can refuse deletion of older messages. Replace the instructions
    // where possible. Keep rate limits and network failures visible to the retry queue.
    for (const operation of ['delete', 'text', 'caption'] as const) {
      try {
        if (operation === 'delete') await bot.api.deleteMessage(chatId, messageId);
        else if (operation === 'text') await bot.api.editMessageText(chatId, messageId, warning, { reply_markup: new InlineKeyboard() });
        else await bot.api.editMessageCaption(chatId, messageId, { caption: warning, reply_markup: new InlineKeyboard() });
        return true;
      } catch (err) {
        const failure = err as { error_code?: number; description?: string };
        if (failure?.error_code !== 400) throw err;
        if (/message (?:to (?:delete|edit) )?not found|message is not modified/i.test(failure.description ?? '')) return true;
      }
    }
    return false;
  }

  private async updatePaymentMessage(
    bot: Awaited<ReturnType<TelegramManagerService['getOrCreateBot']>>,
    chatId: number,
    botId: bigint,
    payload: Record<string, unknown>,
    english = false,
  ) {
    const tr = translator(english);
    const messageId = Number(payload.messageId);
    if (Number.isSafeInteger(messageId) && messageId > 0) {
      const removed = await this.removePaymentMessage(bot, chatId, messageId, english);
      if (!removed) {
        await bot.api.sendMessage(chatId, tr('Không dùng lại thông tin thanh toán trong tin nhắn cũ. Hãy mở Đơn hàng để kiểm tra trạng thái.', 'Do not reuse the old payment instructions. Check My Orders for the current status.'), {
          reply_parameters: { message_id: messageId, allow_sending_without_reply: true },
          reply_markup: new InlineKeyboard().text(tr('📦 Đơn hàng', '📦 My Orders'), 'orders:list'),
        });
      }
    }
    if (payload.purpose === 'removeOnly') return;
    const order = await this.prisma.order.findFirst({
      where: { id: BigInt(String(payload.orderId)), botId, botUserId: BigInt(String(payload.botUserId)) },
      include: {
        bot: { select: { uiConfigJson: true } }, supplierPurchase: { select: { orderId: true } },
        allocations: { select: { allocatedVnd: true } },
      },
    });
    if (!order || (payload.purpose === 'expiry' && order.status !== 'EXPIRED')) return;
    const ui = shopUi({ ...DEFAULT_BOT_UI_CONFIG, ...((order.bot.uiConfigJson as Partial<BotUiConfig>) ?? {}) }, english);
    const code = order.orderCode;
    const kb = new InlineKeyboard();
    let text: string;
    if (order.status === 'EXPIRED' || order.status === 'CANCELLED') {
      const paid = order.allocations.reduce((sum, row) => sum + row.allocatedVnd, 0n);
      if (order.paymentMethod === 'BINANCE_USDT') {
        text = tr(`Đơn ${code} đã ${order.status === 'EXPIRED' ? 'hết hạn thanh toán' : 'huỷ'}. Không chuyển USDT theo thông tin cũ. Nếu đã gửi, hãy liên hệ hỗ trợ và cung cấp mã giao dịch hoặc TxID.`, `Order ${code} ${order.status === 'EXPIRED' ? 'has expired' : 'was cancelled'}. Do not send USDT using the old instructions. If you paid, contact support with the transaction ID or TxID.`);
      } else if (order.status === 'EXPIRED' && paid > 0n) {
        text = tr(`⌛ Đơn ${code} đã hết hạn thanh toán. Shop đã nhận một phần tiền (${formatVnd(paid)}).\nKhông chuyển thêm tiền. Bấm Liên hệ hỗ trợ và gửi biên lai để shop kiểm tra.`, `⌛ Order ${code} expired after a partial payment of ${formatVnd(paid, 'VND')}.\nDo not send more money. Tap Contact support and send your receipt.`);
      } else {
        text = order.status === 'EXPIRED'
          ? tr(`⌛ Đơn ${code} đã hết hạn thanh toán, mã QR đã được gỡ.\nNếu bạn đã chuyển khoản, bấm Liên hệ hỗ trợ để shop kiểm tra.`, `⌛ Order ${code} has expired. The QR code was removed.\nIf you already paid, tap Contact support.`)
          : tr(`Đơn ${code} đã được shop huỷ, mã QR không còn hiệu lực.`, `The shop cancelled order ${code}. The QR code is no longer valid.`);
        kb.text(tr('🔁 Mua lại', '🔁 Buy again'), `buy:${order.productId}:${order.quantity}`).row();
      }
      kb.text(tr('💬 Liên hệ hỗ trợ', '💬 Contact support'), `ord:help:${order.id}`).row();
    } else if (order.status === 'PAID' && order.supplierPurchase &&
        !((order.productSnapshotJson as { requireDeliveryAnswer?: boolean }).requireDeliveryAnswer && !order.deliveryAnswer)) {
      // Local orders deliver immediately with the unified payment-success message.
      text = tr(`✅ Đã nhận thanh toán đơn ${code}. Hệ thống đang lấy hàng và sẽ gửi ngay cho bạn.`, `✅ Payment received for order ${code}. Your purchase is being prepared for delivery.`);
    } else return;
    kb.text(withIcon('📦', ui.ordersBtnLabel), 'orders:list').text(withIcon('🏠', ui.homeBtnLabel), 'menu:home');
    await bot.api.sendMessage(chatId, text, { reply_markup: kb });
  }

  private async handleDeliveryError(
    job: JobOutbox,
    err: unknown,
    supplierDelivery: boolean,
  ) {
    const { orderId, botUserId } = job.payloadJson as { orderId: string; botUserId: string };
    const response = err as { error_code?: number; parameters?: { retry_after?: number } } | undefined;
    const blocked = response?.error_code === 403;
    const cooldown = response?.error_code === 429;
    const terminal = blocked || err instanceof DeliveryError || (!cooldown && job.attempts >= 5);
    const issue = err instanceof DeliveryError ? err.message
      : blocked ? 'Khách đã chặn bot Telegram.' : 'Chưa gửi được hàng qua Telegram.';
    await this.prisma.$transaction(async tx => {
      const owned = await this.updateClaimed(tx, job, {
        status: terminal ? 'FAILED' : 'PENDING', lastError: issue,
        nextRunAt: new Date(Date.now() + (cooldown ? (response?.parameters?.retry_after ?? 5) + 1 : job.attempts * 15) * 1000),
      });
      if (!owned.count || !terminal) return;
      if (blocked) await tx.botUser.updateMany({ where: { id: BigInt(botUserId), botId: job.botId }, data: { isBlocked: true } });
      const warranty = job.jobType === 'DELIVER_WARRANTY_SWAP';
      const order = await tx.order.findFirst({ where: {
        id: BigInt(orderId), botId: job.botId, botUserId: BigInt(botUserId), status: warranty ? 'DELIVERED' : 'PAID',
      } });
      if (!order) return;
      if (warranty) {
        const ticketId = BigInt(String((job.payloadJson as Prisma.JsonObject).ticketId));
        const ticket = await tx.ticket.updateMany({
          where: { id: ticketId, botId: job.botId, orderId: order.id, botUserId: order.botUserId },
          data: { isUrgent: true, status: 'NEED_REPLY', closedAt: null },
        });
        if (ticket.count) await tx.ticketMessage.create({ data: {
          ticketId, senderType: 'SYSTEM',
          content: 'Chưa gửi được tài khoản đổi qua Telegram. ' + issue + ' Kiểm tra giao hàng trước khi cấp đổi tiếp.',
        } });
      }
      if (supplierDelivery) {
        await tx.supplierPurchase.updateMany({
          where: { orderId: order.id, status: 'ACQUIRED' }, data: { status: 'REVIEW', issue },
        });
      }
      await queueShopNotice(tx, job.botId, 'orders', 'Đơn ' + order.orderCode + ' cần kiểm tra. ' + issue);
    });
  }

  private async deliverWarrantySwap(
    bot: Awaited<ReturnType<TelegramManagerService['getOrCreateBot']>>,
    chatId: number,
    botId: bigint,
    botUserId: bigint,
    payload: Record<string, unknown>,
    beginDelivery: () => Promise<void>,
    english = false,
  ) {
    const tr = translator(english);
    const acc = await this.prisma.productAccount.findFirst({
      where: {
        id: BigInt(String(payload.newAccountId)), botId, status: AccountStatus.WARRANTY_REPLACED,
        orderId: BigInt(String(payload.orderId)),
        order: {
          botId, botUserId, orderCode: String(payload.orderCode), status: 'DELIVERED',
          tickets: { some: { id: BigInt(String(payload.ticketId)), botId, botUserId } },
        },
      },
      select: { id: true, credentialHash: true, credentialEncrypted: true, product: { select: { stockMode: true } } },
    });
    if (!acc) throw new DeliveryError('Tài khoản đổi không còn khớp với đơn hàng đã giao.');
    if (await conflictsWithInventory(this.prisma, [acc.credentialHash], [acc.id])) {
      throw new DeliveryError(DUPLICATE_SUPPLIER_ITEMS);
    }
    const plain = this.crypto.decrypt(acc.credentialEncrypted);
    const orderCode = String(payload.orderCode);
    await beginDelivery();
    if (plain.length > 3800) {
      await bot.api.sendDocument(chatId, new InputFile(Buffer.from(plain, 'utf8'), `warranty_${orderCode}.txt`),
        { caption: tr(`Tài khoản đổi bảo hành đơn ${orderCode}`, `Warranty replacement for order ${orderCode}`) });
      return;
    }
    await bot.api.sendMessage(
      chatId,
      tr(`Bảo hành đơn ${orderCode}: shop đã cấp tài khoản đổi mới cho bạn:\n\n${plain}`, `Here is your replacement account for order ${orderCode}:\n\n${plain}`),
    );
  }

  private async sendRestockAlert(
    bot: Awaited<ReturnType<TelegramManagerService['getOrCreateBot']>>,
    chatId: number,
    botId: bigint,
    productId: bigint,
    text?: string,
    buttonLabel?: string,
    english = false,
  ) {
    const tr = translator(english);
    const prod = await this.prisma.product.findFirst({
      where: { id: productId, botId, isActive: true, isArchived: false }, include: { bot: { select: { uiConfigJson: true } } },
    });
    if (!prod) return;

    const soldOut = prod.stockMode === StockMode.ACCOUNT_POOL && prod.availableCount === 0;
    const heading = soldOut ? '🔔 Thông báo hàng về' : 'Hàng đã về kho.';
    const kb = new InlineKeyboard().text(buttonLabel ?? (soldOut ? tr('Xem sản phẩm', 'View product') : tr('Mua ngay', 'Buy now')), `prod:${prod.id}`);
    const stockText =
      prod.stockMode === StockMode.INFINITE
        ? 'Còn ∞'
        : prod.stockMode === StockMode.SUPPLIER_API ? 'Theo nhà cung cấp' : `Còn ${prod.availableCount}`;
    return bot.api.sendMessage(
      chatId,
      text ?? (english ? `${soldOut ? 'Stock update' : 'Back in stock'}\n\nProduct: ${prod.name}\nPrice: ${formatVnd(prod.priceVnd, 'VND')}\nStock: ${prod.stockMode === StockMode.INFINITE ? 'Unlimited' : prod.stockMode === StockMode.SUPPLIER_API ? 'Check availability' : prod.availableCount}`
        : `${heading}\n\nSản phẩm: ${prod.name}\nGiá: ${formatVnd(prod.priceVnd, (prod.bot.uiConfigJson as Partial<BotUiConfig>)?.currencyLabel)}\nTồn kho: ${stockText}`),
      { reply_markup: kb },
    );
  }

  private async failTicketReply(job: JobOutbox, blocked: boolean) {
    const data = job.payloadJson as Prisma.JsonObject;
    const ticketId = BigInt(String(data.ticketId));
    const botUserId = BigInt(String(data.botUserId));
    await this.prisma.$transaction(async tx => {
      const owned = await this.updateClaimed(tx, job, {
        status: 'FAILED', lastError: blocked ? 'Khách đã chặn bot.' : 'Không gửi được phản hồi Telegram.',
      });
      if (!owned.count) return;
      const ticket = await tx.ticket.findFirst({ where: { id: ticketId, botId: job.botId, botUserId }, select: { id: true } });
      if (!ticket) return;
      if (blocked) await tx.botUser.updateMany({ where: { id: botUserId, botId: job.botId }, data: { isBlocked: true } });
      // A delayed failure must not reopen a closed ticket or supersede a newer reply.
      const latest = await tx.ticketMessage.findFirst({
        where: { ticketId, senderType: 'ADMIN' }, orderBy: { id: 'desc' }, select: { id: true, content: true },
      });
      if (!latest || (data.messageId ? String(latest.id) !== data.messageId : latest.content !== data.content)) return;
      const updated = await tx.ticket.updateMany({
        where: { id: ticketId, status: 'WAITING_CUSTOMER', messages: { none: { senderType: 'ADMIN', id: { gt: latest.id } } } },
        data: { status: 'NEED_REPLY' },
      });
      if (updated.count) await tx.ticketMessage.create({ data: {
        ticketId, senderType: 'SYSTEM', content: blocked
          ? 'Không gửi được phản hồi qua Telegram vì khách đã chặn bot.'
          : 'Không gửi được phản hồi qua Telegram. Vui lòng kiểm tra và gửi lại.',
      } });
    });
  }

  private async handleError(
    job: JobOutbox,
    err: unknown,
  ) {
    const errObj = err as {
      error_code?: number;
      description?: string;
      parameters?: { retry_after?: number };
      message?: string;
    };

    if (job.jobType === 'TICKET_ADMIN_REPLY' && (errObj?.error_code === 403 || (errObj?.error_code !== 429 && job.attempts >= 5))) {
      return this.failTicketReply(job, errObj?.error_code === 403);
    }

    // 403 Forbidden: user blocked the bot -> mark isBlocked = true and stop retrying
    if (errObj?.error_code === 403 && (job.payloadJson as Record<string, unknown>)?.botUserId) {
      const payload = job.payloadJson as Record<string, unknown>;
      await this.prisma.$transaction(async tx => {
        const owned = await this.updateClaimed(tx, job, {
          status: OutboxStatus.DONE,
          lastError: job.jobType === 'RESTOCK_ALERT' ? '403 · Khách đã chặn bot.' : '403 Blocked by user',
        });
        if (!owned.count) return;
        await tx.botUser.updateMany({
          where: { id: BigInt(String(payload.botUserId)), botId: job.botId },
          data: { isBlocked: true },
        });
      });
      return;
    }

    if (productNoticeJobs.includes(job.jobType)) {
      const code = errObj?.error_code;
      const limited = code === 429;
      const permanent = code !== undefined && code >= 400 && code < 500 && !limited && code !== 408;
      const final = permanent || job.attempts >= maxNoticeAttempts;
      const retryAfter = Number(errObj?.parameters?.retry_after);
      const delay = limited && Number.isFinite(retryAfter) && retryAfter > 0
          ? (retryAfter + 1) * 1000 : 5000;
      // Keep raw errors (which may contain bot tokens or customer data) out of the status UI.
      const reason = limited ? 'Telegram giới hạn tốc độ gửi.'
        : code === 403 ? 'Bot không có quyền đăng lên kênh.'
        : code === 401 ? 'Telegram từ chối mã truy cập của bot.'
        : code === 400 ? 'Telegram từ chối nội dung hoặc địa chỉ nhận.'
        : code ? `Telegram trả lỗi ${code}.` : 'Không gửi được thông báo qua Telegram.';
      const lastError = final ? `${reason} Đã dừng sau ${job.attempts} lần gửi.` : reason;
      await this.updateClaimed(this.prisma, job, {
        status: final ? 'FAILED' : 'PENDING', lastError,
        ...(!final && { nextRunAt: new Date(Date.now() + delay) }),
      });
      this.logger.warn(`Product notice #${job.id} attempt ${job.attempts}: ${lastError}`);
      return;
    }

    // 429 Too Many Requests: honor Telegram retry_after
    if (errObj?.error_code === 429) {
      const retrySec = Number(errObj?.parameters?.retry_after ?? 5);
      await this.updateClaimed(this.prisma, job, {
        status: OutboxStatus.PENDING,
        nextRunAt: new Date(Date.now() + (retrySec + 1) * 1000),
        lastError: `429 retry after ${retrySec}s`,
      });
      return;
    }

    const msg = job.jobType === ORDER_PAYMENT_UI ? 'Chưa cập nhật được tin thanh toán trên Telegram.'
      : Number.isInteger(errObj?.error_code) ? 'Telegram trả lỗi ' + errObj.error_code : 'Không gửi được tin Telegram.';
    const maxAttempts = 5;
    const isFinal = job.attempts >= maxAttempts;
    this.logger.warn(`Outbox job #${job.id} error (attempt ${job.attempts}): ${msg}`);

    await this.updateClaimed(this.prisma, job, {
      status: isFinal ? OutboxStatus.FAILED : OutboxStatus.PENDING,
      nextRunAt: new Date(Date.now() + job.attempts * 15_000),
      lastError: msg.slice(0, 500),
    });
  }
}
