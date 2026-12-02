import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { IsBoolean, IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

class ChannelDto {
  @IsString() @Matches(/^(?:@[A-Za-z][A-Za-z0-9_]{3,31}|-100\d{5,16})?$/) channelChat!: string;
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
  constructor(private readonly prisma: PrismaService) {}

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
        orderBy: { name: 'asc' }, select: { id: true, name: true },
      }),
      this.prisma.referral.findMany({
        where: { newcomer: { botId }, status: { not: 'JOINING' } }, take: 50, orderBy: { id: 'desc' },
        include: { inviter: { select: { telegramUserId: true } }, newcomer: { select: { telegramUserId: true } } },
      }),
    ]);
    return { settings, products, history };
  }

  @Patch('channel')
  async channel(@Param('id') id: string, @Body() dto: ChannelDto, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin, true);
    const current = await this.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: fields });
    const channelUrl = dto.channelUrl || (dto.channelChat.startsWith('@') ? 'https://t.me/' + dto.channelChat.slice(1) : '');
    if ((dto.channelChat || channelUrl || dto.requireMembership || dto.postRestocks || current.postReferrals) && !(dto.channelChat && channelUrl))
      throw new BadRequestException('Nhập ID và liên kết tham gia kênh.');
    return this.prisma.bot.update({ where: { id: botId }, data: { ...dto, channelUrl }, select: fields });
  }

  @Patch('referrals')
  async referrals(@Param('id') id: string, @Body() dto: ReferralDto, @CurrentAdmin() admin: Admin) {
    const botId = BigInt(id);
    await this.authorize(botId, admin, true);
    const bot = await this.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: fields });
    if (dto.postReferrals && !bot.channelChat) throw new BadRequestException('Hãy cấu hình kênh thông báo trước.');
    const ids = [...new Set([dto.inviterProductId, dto.newcomerProductId].filter(Boolean).map(BigInt))];
    const count = await this.prisma.product.count({ where: { botId, id: { in: ids }, stockMode: 'ACCOUNT_POOL', isActive: true, isArchived: false } });
    if (dto.enableReferrals && (!dto.inviterProductId || !dto.newcomerProductId || count !== ids.length))
      throw new BadRequestException('Chọn sản phẩm trong kho đang bán cho cả hai bên.');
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
