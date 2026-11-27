import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  AccountStatus,
  OutboxLane,
  OutboxStatus,
  StockMode,
} from '@prisma/client';
import { InputFile, InlineKeyboard } from 'grammy';
import { DEFAULT_BOT_UI_CONFIG, BotUiConfig, formatVnd } from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { TelegramManagerService } from './telegram-manager.service';

@Injectable()
export class OutboxWorker {
  private readonly logger = new Logger(OutboxWorker.name);
  private processing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly telegramManager: TelegramManagerService,
  ) {}

  @Cron('*/3 * * * * *')
  async pollOutbox() {
    if (this.processing) return;
    this.processing = true;
    try {
      // High-priority TRANSACTIONAL lane first, then BROADCAST lane (rate-limited)
      const jobs = await this.prisma.jobOutbox.findMany({
        where: {
          status: OutboxStatus.PENDING,
          nextRunAt: { lte: new Date() },
        },
        orderBy: [{ lane: 'asc' }, { id: 'asc' }],
        take: 15,
      });

      for (const job of jobs) {
        await this.processOne(job.id);
        if (job.lane === OutboxLane.BROADCAST) {
          // ~20 messages/sec max on broadcast lane
          await new Promise((r) => setTimeout(r, 50));
        }
      }
    } finally {
      this.processing = false;
    }
  }

  private async processOne(jobId: bigint) {
    const claimed = await this.prisma.jobOutbox.updateMany({
      where: { id: jobId, status: OutboxStatus.PENDING },
      data: {
        status: OutboxStatus.PROCESSING,
        attempts: { increment: 1 },
      },
    });
    if (claimed.count === 0) return;

    const job = await this.prisma.jobOutbox.findUnique({ where: { id: jobId } });
    if (!job) return;

    try {
      const payload = job.payloadJson as Record<string, unknown>;
      const botUserId = BigInt(Number(payload.botUserId));
      const user = await this.prisma.botUser.findUnique({
        where: { id: botUserId },
      });
      if (!user || user.isBlocked) {
        await this.prisma.jobOutbox.update({
          where: { id: job.id },
          data: { status: OutboxStatus.DONE, lastError: 'User blocked or missing' },
        });
        return;
      }

      const bot = await this.telegramManager.getOrCreateBot(job.botId);
      const chatId = Number(user.telegramUserId);

      if (job.jobType === 'DELIVER_ORDER') {
        await this.deliverOrder(bot, chatId, BigInt(Number(payload.orderId)));
      } else if (job.jobType === 'DELIVER_WARRANTY_SWAP') {
        await this.deliverWarrantySwap(
          bot,
          chatId,
          String(payload.orderCode ?? ''),
          BigInt(Number(payload.newAccountId)),
        );
      } else if (job.jobType === 'TICKET_ADMIN_REPLY') {
        await bot.api.sendMessage(
          chatId,
          `<b>Phản hồi ticket #${payload.ticketId}:</b>\n${String(payload.content ?? '')}`,
          { parse_mode: 'HTML' },
        );
      } else if (job.jobType === 'RESTOCK_ALERT') {
        await this.sendRestockAlert(
          bot,
          chatId,
          BigInt(Number(payload.productId)),
        );
      } else if (job.jobType === 'BROADCAST_MESSAGE') {
        const text = String(payload.text ?? '');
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

      await this.prisma.jobOutbox.update({
        where: { id: job.id },
        data: { status: OutboxStatus.DONE, lastError: null },
      });
    } catch (err) {
      await this.handleError(job, err);
    }
  }

  private async deliverOrder(
    bot: Awaited<ReturnType<TelegramManagerService['getOrCreateBot']>>,
    chatId: number,
    orderId: bigint,
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        bot: { select: { uiConfigJson: true } },
        product: true,
        accounts: {
          where: { status: AccountStatus.SOLD },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!order) return;

    const ui: BotUiConfig = {
      ...DEFAULT_BOT_UI_CONFIG,
      ...((order.bot.uiConfigJson as Partial<BotUiConfig>) ?? {}),
    };
    const snap = order.productSnapshotJson as {
      name?: string;
      warrantyCode?: string;
      warrantyHours?: number;
    };
    const warrantyInfo = order.warrantyExpiresAt
      ? `${snap.warrantyCode ?? 'BH'} đến ${order.warrantyExpiresAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`
      : 'Bao đăng nhập lần đầu';

    let creds: string[] = [];
    if (order.product.stockMode === StockMode.INFINITE) {
      if (order.product.infiniteContentEncrypted) {
        creds = [this.crypto.decrypt(order.product.infiniteContentEncrypted)];
      }
    } else {
      creds = order.accounts.map((a) =>
        this.crypto.decrypt(a.credentialEncrypted),
      );
    }

    if (creds.length > 10) {
      const header = ui.deliveryTemplate
        .replace('{{orderCode}}', order.orderCode)
        .replace('{{productName}}', snap.name ?? order.product.name)
        .replace('{{warrantyInfo}}', warrantyInfo)
        .replace('{{credentials}}', `(Xem tệp đính kèm ${order.orderCode}.txt)`);
      await bot.api.sendMessage(chatId, header);
      await bot.api.sendDocument(
        chatId,
        new InputFile(Buffer.from(creds.join('\n'), 'utf8'), `${order.orderCode}.txt`),
      );
    } else {
      const msg = ui.deliveryTemplate
        .replace('{{orderCode}}', order.orderCode)
        .replace('{{productName}}', snap.name ?? order.product.name)
        .replace('{{warrantyInfo}}', warrantyInfo)
        .replace('{{credentials}}', creds.join('\n'));
      await bot.api.sendMessage(chatId, msg);
    }
  }

  private async deliverWarrantySwap(
    bot: Awaited<ReturnType<TelegramManagerService['getOrCreateBot']>>,
    chatId: number,
    orderCode: string,
    newAccountId: bigint,
  ) {
    const acc = await this.prisma.productAccount.findUnique({
      where: { id: newAccountId },
    });
    if (!acc) return;
    const plain = this.crypto.decrypt(acc.credentialEncrypted);
    await bot.api.sendMessage(
      chatId,
      `Bảo hành đơn ${orderCode}: shop đã cấp tài khoản đổi mới cho bạn:\n\n${plain}`,
    );
  }

  private async sendRestockAlert(
    bot: Awaited<ReturnType<TelegramManagerService['getOrCreateBot']>>,
    chatId: number,
    productId: bigint,
  ) {
    const prod = await this.prisma.product.findUnique({
      where: { id: productId },
    });
    if (!prod || !prod.isActive) return;

    const kb = new InlineKeyboard().text('Mua ngay', `prod:${prod.id}`);
    const stockText =
      prod.stockMode === StockMode.INFINITE
        ? 'Còn ∞'
        : `Còn ${prod.availableCount}`;
    await bot.api.sendMessage(
      chatId,
      `Hàng đã về kho.\n\nSản phẩm: ${prod.name}\nGiá: ${formatVnd(prod.priceVnd)}\nTồn kho: ${stockText}`,
      { reply_markup: kb },
    );
  }

  private async handleError(
    job: { id: bigint; attempts: number; payloadJson: unknown },
    err: unknown,
  ) {
    const errObj = err as {
      error_code?: number;
      description?: string;
      parameters?: { retry_after?: number };
      message?: string;
    };

    // 403 Forbidden: user blocked the bot -> mark isBlocked = true and stop retrying
    if (errObj?.error_code === 403) {
      const payload = job.payloadJson as Record<string, unknown>;
      if (payload?.botUserId) {
        await this.prisma.botUser.update({
          where: { id: BigInt(Number(payload.botUserId)) },
          data: { isBlocked: true },
        });
      }
      await this.prisma.jobOutbox.update({
        where: { id: job.id },
        data: { status: OutboxStatus.DONE, lastError: '403 Blocked by user' },
      });
      return;
    }

    // 429 Too Many Requests: honor Telegram retry_after
    if (errObj?.error_code === 429) {
      const retrySec = Number(errObj?.parameters?.retry_after ?? 5);
      await this.prisma.jobOutbox.update({
        where: { id: job.id },
        data: {
          status: OutboxStatus.PENDING,
          nextRunAt: new Date(Date.now() + (retrySec + 1) * 1000),
          lastError: `429 retry after ${retrySec}s`,
        },
      });
      return;
    }

    const msg = errObj?.description ?? errObj?.message ?? String(err);
    const maxAttempts = 5;
    const isFinal = job.attempts >= maxAttempts;
    this.logger.warn(`Outbox job #${job.id} error (attempt ${job.attempts}): ${msg}`);

    await this.prisma.jobOutbox.update({
      where: { id: job.id },
      data: {
        status: isFinal ? OutboxStatus.FAILED : OutboxStatus.PENDING,
        nextRunAt: new Date(Date.now() + job.attempts * 15_000),
        lastError: msg.slice(0, 500),
      },
    });
  }
}
