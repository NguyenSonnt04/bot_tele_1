import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { GrammyError } from 'grammy';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { TelegramManagerService } from '../telegram/telegram-manager.service';
import { productChannelJobs } from '../telegram/community';
import { IsBoolean, IsInt, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

const channelPattern = /^(?:@[A-Za-z][A-Za-z0-9_]{3,31}|-100\d{5,16})$/;
const channelJobs = [...productChannelJobs, 'CHANNEL_REFERRAL'];

class CheckChannelDto {
  @IsString() @Matches(channelPattern) channelChat!: string;
}

class ChannelDto {
  @ValidateIf((_dto, value) => value !== '') @IsString() @Matches(channelPattern) channelChat!: string;
  @IsString() @MaxLength(200) @Matches(/^(?:https:\/\/t\.me\/(?:\+|joinchat\/)?[a-zA-Z0-9_-]+)?$/) channelUrl!: string;
  @IsBoolean() requireMembership!: boolean;
  @IsBoolean() postRestocks!: boolean;
}

class ReferralDto {
  @IsBoolean() enableReferrals!: boolean;
  @IsBoolean() postReferrals!: boolean;
  @IsString() @Matches(/^(?:[1-9]\d{0,17})?$/) inviterProductId!: string;
  @IsString() @Matches(/^(?:[1-9]\d{0,17})?$/) newcomerProductId!: string;
  @IsInt() @Min(1) @Max(100) inviterQuantity!: number;
  @IsInt() @Min(1) @Max(100) newcomerQuantity!: number;
}

const fields = {
  channelChat: true, channelUrl: true, requireMembership: true, postRestocks: true,
  enableReferrals: true, postReferrals: true, inviterProductId: true, newcomerProductId: true,
  inviterQuantity: true, newcomerQuantity: true,
} as const;

type Admin = { id: bigint; isSuperAdmin: boolean };

@Controller('admin/bots/:id/community')
@UseGuards(JwtAuthGuard)
export class CommunityController {
  constructor(private readonly prisma: PrismaService, private readonly telegram: TelegramManagerService) {}

  private async authorize(botId: bigint, admin: Admin, write = false) {
    if (admin.isSuperAdmin) return;
    const access = await this.prisma.botPermission.findUnique({
      where: { adminUserId_botId: { adminUserId: admin.id, botId } },
    });
    if (!access || (write && access.role !== 'OWNER')) throw new ForbiddenException();
  }

  @Get()
  async read(@Param('id') id: string, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin);
    const [settings, products, history] = await Promise.all([
      this.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: fields }),
      this.prisma.product.findMany({
        where: { botId, stockMode: 'ACCOUNT_POOL', isActive: true, isArchived: false },
        orderBy: { name: 'asc' }, select: { id: true, name: true, availableCount: true },
      }),
      this.prisma.referral.findMany({
        where: { newcomer: { botId }, status: { not: 'JOINING' } }, take: 50, orderBy: { id: 'desc' },
        include: { inviter: { select: { telegramUserId: true } }, newcomer: { select: { telegramUserId: true } } },
      }),
    ]);
    return { settings, products, history };
  }

  @Post('channel/check')
  async checkChannel(@Param('id') id: string, @Body() dto: CheckChannelDto, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin, true);
    try {
      const bot = await this.telegram.getOrCreateBot(botId);
      const chat = await bot.api.getChat(dto.channelChat);
      if (chat.type !== 'channel') throw new BadRequestException('Địa chỉ này không phải kênh Telegram.');
      if (!bot.isInited()) await bot.init();
      const member = await bot.api.getChatMember(chat.id, bot.botInfo.id);
      return {
        title: chat.title, id: String(chat.id),
        isAdmin: member.status === 'administrator' || member.status === 'creator',
        canPost: member.status === 'creator' || (member.status === 'administrator' && !!member.can_post_messages),
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (error instanceof GrammyError && [400, 403].includes(error.error_code))
        throw new BadRequestException('Bot chưa truy cập được kênh. Kiểm tra địa chỉ và thêm bot làm quản trị viên.');
      throw new BadRequestException('Chưa kết nối được Telegram. Kiểm tra kết nối của bot rồi thử lại.');
    }
  }

  @Get('channel/posts')
  async posts(@Param('id') id: string, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin);
    const jobs = await this.prisma.jobOutbox.findMany({
      where: { botId, jobType: { in: channelJobs } }, orderBy: { id: 'desc' }, take: 30,
    });
    return jobs.map(job => {
      const p = job.payloadJson as Record<string, unknown>;
      const chatId = /^-100(\d+)$/.exec(String(p.postedChatId))?.[1];
      const link = chatId && Number.isSafeInteger(p.messageId) && Number(p.messageId) > 0
        ? `https://t.me/c/${chatId}/${p.messageId}` : null;
      const title = job.jobType === 'CHANNEL_REFERRAL' ? 'Lượt mời REF-' + String(p.referralId).padStart(5, '0')
        : /^Sản phẩm: (.+)$/m.exec(String(p.text))?.[1] ?? 'Sản phẩm #' + p.productId;
      const status = p.retryBatchId ? 'RETRIED' : job.status !== 'DONE' ? job.status : p.skipped ? 'SKIPPED' : p.messageId ? 'POSTED' : 'FINISHED';
      return { id: String(job.id), title, status, link, time: job.status === 'PENDING' ? job.createdAt : job.updatedAt,
        reason: String(p.skipped || job.lastError || '').replace(/\d{5,}:[\w-]{15,}/g, '***') };
    });
  }

  @Post('channel/posts/:jobId/retry')
  async retry(@Param('id') id: string, @Param('jobId') jobId: string, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin, true);
    const where = { botId, id: BigInt(jobId), status: 'FAILED' as const, jobType: { in: channelJobs } };
    const changed = await this.prisma.$transaction(async tx => {
      const job = await tx.jobOutbox.findFirst({ where });
      if (!job) return { count: 0 };
      if (job.jobType === 'CHANNEL_REFERRAL') return tx.jobOutbox.updateMany({
        where, data: { status: 'PENDING', nextRunAt: new Date(), attempts: 0, lastError: null },
      });
      // Never reopen a completed batch ahead of a newer one already being sent.
      const payload = job.payloadJson as Prisma.JsonObject;
      if (payload.retryBatchId || payload.cancelled) return { count: 0 };
      const productId = BigInt(String(payload.productId));
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} AND bot_id = ${botId} FOR UPDATE`;
      const batchId = randomUUID();
      const marked = await tx.jobOutbox.updateMany({
        where: { ...where, payloadJson: { equals: payload } },
        data: { payloadJson: { ...payload, retryBatchId: batchId } },
      });
      if (marked.count) await tx.jobOutbox.create({ data: {
        botId, jobType: job.jobType, lane: job.lane, nextRunAt: new Date(),
        payloadJson: { ...payload, batchId, noticeType: job.jobType.slice('CHANNEL_'.length) },
      } });
      return marked;
    });
    if (!changed.count) throw new ConflictException('Chỉ có thể thử lại bài đang báo lỗi.');
    return { ok: true };
  }

  @Get('referrals/waiting')
  async waiting(@Param('id') id: string, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin);
    return this.prisma.$transaction(async tx => {
      const rows = await tx.referral.findMany({
        where: { newcomer: { botId }, status: 'WAITING_STOCK' }, orderBy: { id: 'asc' },
        select: { id: true, createdAt: true, inviterProductId: true, inviterProductName: true, inviterQuantity: true,
          newcomerProductId: true, newcomerProductName: true, newcomerQuantity: true },
      });
      const demand = new Map<bigint, { name: string; required: number }>();
      for (const row of rows) {
        for (const side of ['inviter', 'newcomer'] as const) {
          const key = row[`${side}ProductId`];
          const item = demand.get(key) ?? { name: row[`${side}ProductName`], required: 0 };
          item.required += row[`${side}Quantity`];
          demand.set(key, item);
        }
      }
      const products = await tx.product.findMany({ where: { botId, id: { in: [...demand.keys()] } },
        select: { id: true, availableCount: true, stockMode: true } });
      const current = new Map(products.map(p => [p.id, p]));
      const stock = [...demand].map(([productId, item]) => {
        const product = current.get(productId);
        const available = product?.stockMode === 'ACCOUNT_POOL' ? product.availableCount : 0;
        return { productId, ...item, available, missing: Math.max(0, item.required - available), canRestock: product?.stockMode === 'ACCOUNT_POOL' };
      });
      return { rows, stock };
    }, { isolationLevel: 'RepeatableRead' });
  }

  @Patch('channel')
  async channel(@Param('id') id: string, @Body() dto: ChannelDto, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin, true);
    const current = await this.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: fields });
    const channelUrl = dto.channelUrl || (dto.channelChat.startsWith('@') ? 'https://t.me/' + dto.channelChat.slice(1) : '');
    if ((dto.channelChat || channelUrl || dto.requireMembership || dto.postRestocks || current.postReferrals) && !(dto.channelChat && channelUrl))
      throw new BadRequestException('Nhập ID và liên kết tham gia kênh.');
    const publicLink = /^https:\/\/t\.me\/([A-Za-z][A-Za-z0-9_]*)$/i.exec(channelUrl);
    if (publicLink && dto.channelChat.startsWith('@') && '@' + publicLink[1].toLowerCase() !== dto.channelChat.toLowerCase())
      throw new BadRequestException('Username và link tham gia phải thuộc cùng một kênh.');
    return this.prisma.bot.update({ where: { id: botId }, data: { ...dto, channelUrl }, select: fields });
  }

  @Patch('referrals')
  async referrals(@Param('id') id: string, @Body() dto: ReferralDto, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin, true);
    const bot = await this.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: fields });
    if (dto.postReferrals && !bot.channelChat) throw new BadRequestException('Hãy cấu hình kênh thông báo trước.');
    const ids = [...new Set([dto.inviterProductId, dto.newcomerProductId].filter(Boolean).map(BigInt))];
    if (dto.enableReferrals && (!dto.inviterProductId || !dto.newcomerProductId))
      throw new BadRequestException('Chọn sản phẩm trong kho đang bán cho cả hai bên.');
    const count = await this.prisma.product.count({ where: {
      botId, id: { in: ids }, ...(dto.enableReferrals ? { stockMode: 'ACCOUNT_POOL', isActive: true, isArchived: false } : {}),
    } });
    if (count !== ids.length) throw new BadRequestException('Sản phẩm quà tặng không hợp lệ cho bot này.');
    await this.prisma.$transaction(async tx => {
      await tx.bot.update({ where: { id: botId }, data: {
        ...dto, inviterProductId: dto.inviterProductId ? BigInt(dto.inviterProductId) : null,
        newcomerProductId: dto.newcomerProductId ? BigInt(dto.newcomerProductId) : null,
      } });
      if (!dto.enableReferrals) await tx.referral.deleteMany({ where: { newcomer: { botId }, status: 'JOINING' } });
    });
    return { ok: true };
  }
}
