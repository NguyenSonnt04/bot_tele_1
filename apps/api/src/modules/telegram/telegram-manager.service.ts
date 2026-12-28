import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Bot, GrammyError } from 'grammy';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { OrdersService } from '../orders/orders.service';
import { TicketsService } from '../tickets/tickets.service';
import { PartnerService } from '../partners/partner.service';
import { registerCommandMenu } from './command-menu';
import { createShopBot } from './telegram.builder';

@Injectable()
export class TelegramManagerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramManagerService.name);
  private readonly bots = new Map<string, Bot>();
  private readonly loading = new Map<string, Promise<Bot>>();
  private readonly pollingActive = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly ordersService: OrdersService,
    private readonly ticketsService: TicketsService,
    private readonly partnerService: PartnerService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    void this.autoStartActiveBots();
  }

  private async autoStartActiveBots() {
    try {
      const activeBots = await this.prisma.bot.findMany({
        where: { isActive: true },
        select: { id: true },
      });
      for (const b of activeBots) {
        try {
          await this.startPolling(b.id);
        } catch (err) {
          this.logger.warn(
            `Không thể tự chạy Polling cho Bot #${b.id.toString()}: ${
              err instanceof GrammyError ? 'Telegram ' + err.error_code : 'Lỗi kết nối'
            }`,
          );
        }
      }
    } catch (err) {
      this.logger.warn(
        `Không thể tải danh sách Bot để tự chạy Polling: ${
          err instanceof GrammyError ? 'Telegram ' + err.error_code : 'Lỗi kết nối'
        }`,
      );
    }
  }

  async getOrCreateBot(botId: bigint): Promise<Bot> {
    const key = botId.toString();
    const cached = this.bots.get(key);
    if (cached) return cached;
    const pending = this.loading.get(key);
    if (pending) return pending;
    const loading = this.createBot(botId);
    this.loading.set(key, loading);
    try {
      const bot = await loading;
      if (this.loading.get(key) !== loading) throw new NotFoundException('Cấu hình bot đã thay đổi.');
      this.bots.set(key, bot);
      return bot;
    } finally {
      if (this.loading.get(key) === loading) this.loading.delete(key);
    }
  }

  private async createBot(botId: bigint): Promise<Bot> {
    const key = botId.toString();
    const record = await this.prisma.bot.findUnique({ where: { id: botId } });
    if (!record) throw new NotFoundException(`Bot #${key} không tồn tại`);

    const token = this.crypto.decrypt(record.tokenEncrypted);
    const bot = createShopBot(botId, token, {
      prisma: this.prisma,
      crypto: this.crypto,
      ordersService: this.ordersService,
      ticketsService: this.ticketsService,
      partnerService: this.partnerService,
    });
    bot.catch(({ error, ctx }) => {
      const reason = error instanceof GrammyError
        ? `Telegram ${error.method} (HTTP ${error.error_code})`
        : error instanceof Error ? error.name : 'Lỗi không xác định';
      this.logger.error(`Bot #${key}, update ${ctx.update.update_id}: ${reason}`);
    });

    return bot;
  }

  // Menu synchronization is independent of polling and must not block a customer's update.
  async syncCommandMenu(botId: bigint) {
    try {
      const record = await this.prisma.bot.findUnique({
        where: { id: botId }, select: { isActive: true, uiConfigJson: true },
      });
      if (!record?.isActive) return;
      const bot = await this.getOrCreateBot(botId);
      await registerCommandMenu(bot.api, record.uiConfigJson);
    } catch (err) {
      const reason = err instanceof GrammyError ? err.method + ' ' + err.error_code : 'lỗi kết nối';
      this.logger.warn(`Chưa đồng bộ Menu cho Bot #${botId} (${reason}).`);
    }
  }

  invalidateCache(botId: bigint) {
    const key = botId.toString();
    this.loading.delete(key);
    const existing = this.bots.get(key);
    if (existing && this.pollingActive.has(key)) {
      void existing.stop().catch(() => this.logger.warn(`Không thể dừng phiên polling cũ của bot #${key}.`));
      this.pollingActive.delete(key);
    }
    this.bots.delete(key);
  }

  async handleWebhookUpdate(botId: bigint, secretHeader: string | undefined, update: unknown) {
    const record = await this.prisma.bot.findUnique({ where: { id: botId } });
    if (!record || !record.isActive) return { ok: false, reason: 'inactive' };
    if (!record.webhookSecret?.trim() || secretHeader !== record.webhookSecret) {
      return { ok: false, reason: 'invalid_secret' };
    }

    const bot = await this.getOrCreateBot(botId);
    if (!bot.isInited()) {
      await bot.init();
      void this.syncCommandMenu(botId);
    }
    await bot.handleUpdate(update as Parameters<Bot['handleUpdate']>[0]);
    return { ok: true };
  }

  async checkConnection(botId: bigint) {
    const start = performance.now();
    try {
      const bot = await this.getOrCreateBot(botId);
      const [me, webhookInfo] = await Promise.all([
        bot.api.getMe(),
        bot.api.getWebhookInfo(),
      ]);
      const latencyMs = Math.round(performance.now() - start);

      await this.prisma.bot.update({
        where: { id: botId },
        data: {
          telegramBotId: BigInt(me.id),
          username: me.username ?? null,
        },
      });

      return {
        ok: true,
        latencyMs,
        telegramBotId: String(me.id),
        username: me.username ?? null,
        firstName: me.first_name,
        pollingRunning: this.isPolling(botId),
        webhookUrl: webhookInfo.url || null,
        pendingUpdateCount: webhookInfo.pending_update_count ?? 0,
        lastErrorMessage: webhookInfo.last_error_message ?? null,
      };
    } catch (err) {
      const msg = err instanceof GrammyError ? 'Telegram ' + err.error_code : 'Lỗi kết nối';
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        pollingRunning: this.isPolling(botId),
        error: msg,
      };
    }
  }

  async startPolling(botId: bigint) {
    const key = botId.toString();
    const bot = await this.getOrCreateBot(botId);
    const me = await bot.api.getMe();

    if (!this.pollingActive.has(key)) {
      await bot.api.deleteWebhook({ drop_pending_updates: false });
    }
    await this.prisma.bot.update({
      where: { id: botId },
      data: {
        telegramBotId: BigInt(me.id),
        username: me.username ?? null,
        isActive: true,
      },
    });

    void this.syncCommandMenu(botId);
    if (this.pollingActive.has(key)) {
      return {
        running: true,
        isActive: true,
        telegramBotId: String(me.id),
        username: me.username,
        message: 'Bot đang chạy polling',
      };
    }

    this.pollingActive.add(key);
    void bot
      .start({
        onStart: () => {
            this.logger.log(`Started polling for Bot #${key}`);
        },
      })
      .catch(() => {
        if (this.bots.get(key) === bot) {
          this.pollingActive.delete(key);
          this.logger.error(`Polling stopped for Bot #${key}`);
        }
      });

    return {
      running: true,
      isActive: true,
      telegramBotId: String(me.id),
      username: me.username,
    };
  }

  async stopPolling(botId: bigint) {
    const key = botId.toString();
    const bot = this.bots.get(key);
    if (bot && this.pollingActive.has(key)) {
      await bot.stop();
      this.pollingActive.delete(key);
    }
    await this.prisma.bot.update({
      where: { id: botId },
      data: { isActive: false },
    });
    return { running: false, isActive: false };
  }

  isPolling(botId: bigint): boolean {
    return this.pollingActive.has(botId.toString());
  }

  async onModuleDestroy() {
    this.loading.clear();
    for (const [key, bot] of this.bots.entries()) {
      if (this.pollingActive.has(key)) {
        await bot.stop().catch(() => undefined);
      }
    }
    this.pollingActive.clear();
    this.bots.clear();
  }
}
