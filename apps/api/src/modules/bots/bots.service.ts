import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { DEFAULT_BOT_UI_CONFIG } from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { TelegramManagerService } from '../telegram/telegram-manager.service';

@Injectable()
export class BotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly telegramManager: TelegramManagerService,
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

  async getById(botId: bigint) {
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
    const webhookSecret = randomBytes(24).toString('hex');
    const bot = await this.prisma.bot.create({
      data: {
        name: dto.name.trim(),
        username: dto.username?.trim() || null,
        tokenEncrypted: this.crypto.encrypt(dto.token.trim()),
        webhookSecret,
        isActive: dto.isActive ?? true,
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
    const existing = await this.prisma.bot.findUnique({ where: { id: botId } });
    if (!existing) throw new NotFoundException('Không tìm thấy Bot');

    const data: Prisma.BotUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.username !== undefined) data.username = dto.username.trim() || null;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.token && dto.token.trim().length > 0) {
      data.tokenEncrypted = this.crypto.encrypt(dto.token.trim());
    }
    if (dto.uiConfigJson !== undefined) {
      data.uiConfigJson = {
        ...(typeof existing.uiConfigJson === 'object' && existing.uiConfigJson
          ? (existing.uiConfigJson as Record<string, unknown>)
          : DEFAULT_BOT_UI_CONFIG),
        ...dto.uiConfigJson,
      } as Prisma.InputJsonValue;
    }

    const updated = await this.prisma.bot.update({
      where: { id: botId },
      data,
      select: {
        id: true,
        name: true,
        telegramBotId: true,
        username: true,
        isActive: true,
        uiConfigJson: true,
        updatedAt: true,
      },
    });

    if (dto.token && dto.token.trim().length > 0) {
      this.telegramManager.invalidateCache(botId);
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
    const existing = await this.prisma.bot.findUnique({
      where: { id: botId },
      include: { _count: { select: { orders: true } } },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy Bot');

    if (existing._count.orders > 0) {
      throw new BadRequestException(
        `Bot "${existing.name}" đã phát sinh ${existing._count.orders} đơn hàng, không thể xoá cứng để bảo toàn lịch sử doanh thu. Hãy tắt công tắc trạng thái.`,
      );
    }

    // Stop polling & clear cached grammY instance before deleting
    this.telegramManager.invalidateCache(botId);

    await this.prisma.$transaction(async (tx) => {
      await tx.ticketMessage.deleteMany({ where: { ticket: { botId } } });
      await tx.ticket.deleteMany({ where: { botId } });
      await tx.jobOutbox.deleteMany({ where: { botId } });
      await tx.restockSubscription.deleteMany({ where: { botId } });
      await tx.productAccount.deleteMany({ where: { botId } });
      await tx.product.deleteMany({ where: { botId } });
      await tx.category.deleteMany({ where: { botId } });
      await tx.botUser.deleteMany({ where: { botId } });
      await tx.bot.delete({ where: { id: botId } });
    });

    await this.audit.log({
      actorId,
      botId: null,
      action: 'BOT_DELETE',
      targetType: 'bots',
      targetId: botId,
      metadataRedacted: { deletedBotName: existing.name },
    });

    return { deleted: true, id: botId };
  }
}
