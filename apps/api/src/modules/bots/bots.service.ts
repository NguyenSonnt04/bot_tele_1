import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { assertBotAccess } from '../../common/guards/bot-access';
import { Prisma } from '@prisma/client';
import { DEFAULT_BOT_UI_CONFIG } from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { PlanService } from '../../common/plan/plan.service';
import { TelegramManagerService } from '../telegram/telegram-manager.service';
import { saveBotUi, templateHistory, validateTemplates } from './bot-templates';

@Injectable()
export class BotsService {
  private customEmojiCache: { expiresAt: number; items: { emoji: string; customEmojiId: string }[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly telegramManager: TelegramManagerService,
    @Optional() private readonly planService?: PlanService,
  ) {}

  async list(admin: { id: bigint; isSuperAdmin: boolean }) {
    const bots = await this.prisma.bot.findMany({
      where: admin.isSuperAdmin
        ? undefined
        : { permissions: { some: { adminUserId: admin.id } } },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        name: true,
        telegramBotId: true,
        username: true,
        isActive: true,
        uiConfigJson: true,
        createdAt: true,
        updatedAt: true,
        enableReferrals: true,
        channelUrl: true,
        _count: {
          select: {
            categories: true,
            products: true,
            botUsers: true,
            orders: true,
          },
        },
      },
    });
    return bots.map((b) => ({
      ...b,
      telegramBotId: b.telegramBotId ? b.telegramBotId.toString() : null,
      pollingRunning: this.telegramManager.isPolling(b.id),
    }));
  }

  async getById(botId: bigint, actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId);
    const bot = await this.prisma.bot.findUnique({
      where: { id: botId },
      select: {
        id: true,
        name: true,
        telegramBotId: true,
        username: true,
        isActive: true,
        uiConfigJson: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!bot) throw new NotFoundException('Không tìm thấy Bot');
    return bot;
  }

  async listCustomEmojis(botId: bigint, actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId);
    if (this.customEmojiCache && this.customEmojiCache.expiresAt > Date.now()) {
      return this.customEmojiCache.items;
    }
    const bot = await this.prisma.bot.findUnique({
      where: { id: botId },
      select: { tokenEncrypted: true },
    });
    if (!bot) throw new NotFoundException('Không tìm thấy Bot');

    try {
      const token = this.crypto.decrypt(bot.tokenEncrypted);
      const res = await fetch(`https://api.telegram.org/bot${token}/getForumTopicIconStickers`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return [];
      const payload = (await res.json()) as {
        ok?: boolean;
        result?: Array<{ emoji?: string; custom_emoji_id?: string }>;
      };
      if (!payload.ok || !Array.isArray(payload.result)) return [];
      const seen = new Set<string>();
      const items: { emoji: string; customEmojiId: string }[] = [];
      for (const s of payload.result) {
        if (!s.custom_emoji_id || !s.emoji || seen.has(s.custom_emoji_id)) continue;
        seen.add(s.custom_emoji_id);
        items.push({ emoji: s.emoji, customEmojiId: s.custom_emoji_id });
      }
      if (items.length > 0) {
        this.customEmojiCache = { expiresAt: Date.now() + 60 * 60 * 1000, items };
      }
      return items;
    } catch {
      return [];
    }
  }

  async create(
    dto: {
      name: string;
      token: string;
      username?: string;
      isActive?: boolean;
      uiConfigJson?: Record<string, unknown>;
    },
    actorId: bigint,
  ) {
    if (this.planService) {
      await this.planService.assertCanCreateBot(actorId);
    }

    if (dto.uiConfigJson !== undefined) validateTemplates(dto.uiConfigJson);
    const webhookSecret = randomBytes(24).toString('hex');
    const bot = await this.prisma.bot.create({
      data: {
        name: dto.name.trim(),
        username: dto.username?.trim() || null,
        tokenEncrypted: this.crypto.encrypt(dto.token.trim()),
        permissions: { create: { adminUserId: actorId, role: 'OWNER' } },
        webhookSecret,
        isActive: dto.isActive ?? false,
        uiConfigJson: {
          ...DEFAULT_BOT_UI_CONFIG,
          ...(dto.uiConfigJson ?? {}),
        } as unknown as Prisma.InputJsonValue,
      },
      select: {
        id: true,
        name: true,
        telegramBotId: true,
        username: true,
        isActive: true,
        uiConfigJson: true,
        createdAt: true,
      },
    });

    await this.audit.log({
      actorId,
      botId: bot.id,
      action: 'BOT_CREATE',
      targetType: 'bots',
      targetId: bot.id,
      metadataRedacted: { name: bot.name },
    });

    return bot;
  }

  async templateHistory(botId: bigint, actorId: bigint) {
    await this.planService?.assertFeature(actorId, 'botUiCustomization');
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, ['OWNER']);
      return templateHistory(tx, this.crypto, botId);
    }, { isolationLevel: 'RepeatableRead' });
  }

  async restoreTemplates(botId: bigint, actorId: bigint, id: bigint, version: string) {
    await this.planService?.assertFeature(actorId, 'botUiCustomization');
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, ['OWNER']);
      await saveBotUi(tx, this.crypto, botId, actorId, {}, { id, version });
      return tx.bot.findUniqueOrThrow({ where: { id: botId }, select: {
        id: true, name: true, telegramBotId: true, username: true, isActive: true, uiConfigJson: true, updatedAt: true,
      } });
    });
  }

  async update(
    botId: bigint,
    dto: {
      name?: string;
      token?: string;
      username?: string;
      isActive?: boolean;
      uiConfigJson?: Record<string, unknown>;
    },
    actorId: bigint,
  ) {
    await assertBotAccess(this.prisma, actorId, botId, ['OWNER']);
    const existing = await this.prisma.bot.findUnique({ where: { id: botId } });
    if (!existing) throw new NotFoundException('Không tìm thấy Bot');

    const wasPolling = this.telegramManager.isPolling(botId);
    const tokenRotated = Boolean(dto.token && dto.token.trim().length > 0);

    const data: Prisma.BotUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.username !== undefined) data.username = dto.username.trim() || null;
    if (dto.isActive === false) data.isActive = false;
    if (dto.isActive === true && wasPolling) data.isActive = true;
    if (tokenRotated) {
      data.tokenEncrypted = this.crypto.encrypt(dto.token!.trim());
    }
    if (dto.uiConfigJson !== undefined) {
      if (this.planService) {
        await this.planService.assertFeature(actorId, 'botUiCustomization');
      }
      const ui = dto.uiConfigJson;
      validateTemplates(ui);
      if (ui.shopName !== undefined && (typeof ui.shopName !== 'string' || ui.shopName.length > 120))
        throw new BadRequestException('Nội dung cài đặt shop không hợp lệ.');
      if (ui.currencyLabel !== undefined && !['đ', 'VNĐ', 'VND'].includes(String(ui.currencyLabel)))
        throw new BadRequestException('Đơn vị hiển thị giá không hợp lệ.');
    }

    const updated = await this.prisma.$transaction(async tx => {
      if (dto.uiConfigJson !== undefined) {
        await assertBotAccess(tx, actorId, botId, ['OWNER']);
        await saveBotUi(tx, this.crypto, botId, actorId, dto.uiConfigJson);
      }
      return tx.bot.update({ where: { id: botId }, data, select: {
        id: true, name: true, telegramBotId: true, username: true, isActive: true, uiConfigJson: true, updatedAt: true,
      } });
    });

    if (tokenRotated) {
      this.telegramManager.invalidateCache(botId);
      if ((wasPolling || dto.isActive === true) && dto.isActive !== false) {
        await this.telegramManager.startPolling(botId);
        updated.isActive = true;
      }
    } else if (dto.isActive === true && !wasPolling) {
      await this.telegramManager.startPolling(botId);
      updated.isActive = true;
    } else if (dto.isActive === false && wasPolling) {
      await this.telegramManager.stopPolling(botId);
    }

    if (updated.isActive && dto.uiConfigJson && ['showOrdersBtn', 'showDepositBtn', 'showWarrantyBtn']
      .some(key => Object.hasOwn(dto.uiConfigJson!, key))) {
      void this.telegramManager.syncCommandMenu(botId);
    }

    await this.audit.log({
      actorId,
      botId,
      action: 'BOT_UPDATE',
      targetType: 'bots',
      targetId: botId,
      metadataRedacted: {
        updatedFields: Object.keys(dto).filter((k) => k !== 'token'),
        tokenRotated: Boolean(dto.token),
      },
    });

    return updated;
  }

  async remove(botId: bigint, actorId: bigint) {
    await this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, ['OWNER']);
      // New orders and transfers reference the bot. Existing wallets can also
      // be adjusted independently, so lock both before checking for money.
      await tx.$queryRaw`SELECT id FROM bots WHERE id = ${botId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM bot_users WHERE bot_id = ${botId} ORDER BY id FOR UPDATE`;
      // Independent partners may have money even before the first customer order.
      await tx.$queryRaw`SELECT id FROM partner_accounts WHERE bot_id = ${botId} ORDER BY id FOR UPDATE`;
      const partner = await tx.partnerAccount.findFirst({
        where: { botId, OR: [{ walletBalanceVnd: { not: 0n } }, { ledger: { some: {} } }, { orders: { some: {} } }] },
        select: { id: true },
      });
      const existing = await tx.bot.findUnique({
        where: { id: botId },
        select: { name: true, _count: { select: { orders: true, paymentTransactions: true } } },
      });
      if (!existing) throw new NotFoundException('Không tìm thấy Bot');
      const [schema] = await tx.$queryRaw<{ installed: boolean }[]>`
        SELECT to_regclass('reconciliation_closures') IS NOT NULL AS installed`;
      if (schema.installed && await tx.reconciliationClosure.findFirst({ where: { botId }, select: { id: true } })) {
        throw new BadRequestException('Bot có kỳ đối soát đã chốt. Hãy tắt bot để bảo toàn lịch sử.');
      }
      if (await tx.productAccount.findFirst({ where: { botId }, select: { id: true } }) ||
          await tx.jobOutbox.findFirst({ where: { botId, status: { not: 'DONE' } }, select: { id: true } })) {
        throw new BadRequestException('Bot còn hàng trong kho hoặc tác vụ chưa xử lý xong. Hãy tắt bot để bảo toàn dữ liệu.');
      }
      const [history] = await tx.$queryRaw<{found: boolean}[]>`
        SELECT EXISTS(SELECT 1 FROM wallet_ledger WHERE bot_id = ${botId}
          UNION ALL SELECT 1 FROM wallet_openings WHERE bot_id = ${botId}) AS found`;
      if (history.found || partner || existing._count.orders || existing._count.paymentTransactions || await tx.botUser.findFirst({
        where: { botId, OR: [{ pointsBalance: { not: 0n } }, { walletDeposits: { some: {} } }] },
        select: { id: true },
      })) {
        throw new BadRequestException('Bot có đơn hàng, giao dịch hoặc dữ liệu ví. Hãy tắt bot để bảo toàn lịch sử.');
      }

      // Keep owner accounts eligible to create a replacement after their last bot is deleted.
      await tx.adminUser.updateMany({
        where: { permissions: { some: { botId, role: 'OWNER' } } },
        data: { canOwnBots: true },
      });
      await tx.ticketMessage.deleteMany({ where: { ticket: { botId } } });
      await tx.ticket.deleteMany({ where: { botId } });
      await tx.jobOutbox.deleteMany({ where: { botId } });
      await tx.restockSubscription.deleteMany({ where: { botId } });
      await tx.productAccount.deleteMany({ where: { botId } });
      await tx.referral.deleteMany({ where: { botId } });
      await tx.bot.update({ where: { id: botId }, data: { inviterProductId: null, newcomerProductId: null } });
      await tx.product.deleteMany({ where: { botId } });
      await tx.category.deleteMany({ where: { botId } });
      // Empty linked partner accounts reference bot_users with ON DELETE RESTRICT.
      await tx.partnerAccount.deleteMany({ where: { botId } });
      await tx.botUser.deleteMany({ where: { botId } });
      await tx.bot.delete({ where: { id: botId } });
      await tx.auditLog.create({ data: {
        actorId, botId: null, action: 'BOT_DELETE', targetType: 'bots', targetId: String(botId),
        metadataRedacted: { deletedBotName: existing.name },
      } });
    });
    this.telegramManager.invalidateCache(botId);

    return { deleted: true, id: botId };
  }
}
