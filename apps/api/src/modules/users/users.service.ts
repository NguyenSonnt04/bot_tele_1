import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AdminRole, OrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { accountingRoles, assertBotAccess, customerReadRoles, supportRoles } from '../../common/guards/bot-access';

export interface ImportUserEntry {
  id?: string | number;
  telegram_user_id?: string | number;
  telegramUserId?: string | number;
  username?: string | null;
  first_name?: string | null;
  firstName?: string | null;
  last_name?: string | null;
  lastName?: string | null;
  balance?: number;
  pointsBalance?: number;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(actorId: bigint, params: {
    botId: bigint;
    search?: string;
    telegramId?: string;
    name?: string;
    username?: string;
    isBlocked?: boolean;
    sortBalance?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }) {
    await assertBotAccess(this.prisma, actorId, params.botId, customerReadRoles);
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 30));

    const andConditions: Prisma.BotUserWhereInput[] = [];

    if (params.telegramId?.trim()) {
      const cleaned = params.telegramId.trim();
      if (/^\d+$/.test(cleaned)) {
        andConditions.push({ telegramUserId: BigInt(cleaned) });
      } else {
        // Non-numeric Telegram ID won't match any bigint row
        return {
          pagination: { page, pageSize, total: 0, totalPages: 0 },
          totalAllForBot: await this.prisma.botUser.count({
            where: { botId: params.botId },
          }),
          items: [],
        };
      }
    }

    if (params.name?.trim()) {
      const q = params.name.trim();
      andConditions.push({
        OR: [
          { firstName: { contains: q, mode: 'insensitive' } },
          { lastName: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    if (params.username?.trim()) {
      const q = params.username.trim().replace(/^@/, '');
      andConditions.push({
        username: { contains: q, mode: 'insensitive' },
      });
    }

    if (params.search?.trim()) {
      const q = params.search.trim();
      const numeric = /^\d+$/.test(q) ? BigInt(q) : null;
      andConditions.push({
        OR: [
          { username: { contains: q.replace(/^@/, ''), mode: 'insensitive' } },
          { firstName: { contains: q, mode: 'insensitive' } },
          ...(numeric ? [{ telegramUserId: numeric }] : []),
        ],
      });
    }

    const where: Prisma.BotUserWhereInput = {
      botId: params.botId,
      ...(params.isBlocked !== undefined
        ? { isBlocked: params.isBlocked }
        : {}),
      ...(andConditions.length > 0 ? { AND: andConditions } : {}),
    };

    const orderBy: Prisma.BotUserOrderByWithRelationInput[] =
      params.sortBalance === 'desc'
        ? [{ pointsBalance: 'desc' }, { id: 'desc' }]
        : params.sortBalance === 'asc'
          ? [{ pointsBalance: 'asc' }, { id: 'desc' }]
          : [{ firstSeenAt: 'desc' }, { id: 'desc' }];

    const [total, totalAllForBot, users] = await Promise.all([
      this.prisma.botUser.count({ where }),
      this.prisma.botUser.count({ where: { botId: params.botId } }),
      this.prisma.botUser.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: {
            orders: { where: { botId: params.botId } },
            tickets: { where: { botId: params.botId } },
          } },
        },
      }),
    ]);

    const userIds = users.map((u) => u.id);
    const spentRows =
      userIds.length > 0
        ? await this.prisma.order.groupBy({
            by: ['botUserId'],
            where: {
              botId: params.botId,
              botUserId: { in: userIds },
              status: { in: [OrderStatus.PAID, OrderStatus.DELIVERED] },
            },
            _sum: { totalVnd: true },
          })
        : [];
    const spentMap = new Map(
      spentRows.map((r) => [
        r.botUserId.toString(),
        Number(r._sum.totalVnd ?? 0n),
      ]),
    );

    return {
      totalAllForBot,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
      items: users.map((u) => ({
        id: u.id,
        botId: u.botId,
        telegramUserId: u.telegramUserId.toString(),
        username: u.username,
        firstName: u.firstName,
        lastName: u.lastName,
        firstSeenAt: u.firstSeenAt,
        lastSeenAt: u.lastSeenAt,
        isBlocked: u.isBlocked,
        pointsBalance: Number(u.pointsBalance),
        ordersCount: u._count.orders,
        ticketsCount: u._count.tickets,
        totalSpentVnd: spentMap.get(u.id.toString()) ?? 0,
      })),
    };
  }

  async getById(id: bigint, actorId: bigint) {
    const record = await this.prisma.botUser.findUnique({ where: { id }, select: { botId: true } });
    if (!record) throw new NotFoundException('Không tìm thấy người dùng');
    const { botId } = record;
    await assertBotAccess(this.prisma, actorId, botId, customerReadRoles);

    const user = await this.prisma.botUser.findUnique({
      where: { id, botId },
      include: {
        orders: {
          where: { botId, product: { botId } },
          orderBy: { id: 'desc' },
          take: 20,
          include: { product: { select: { id: true, name: true } } },
        },
        tickets: {
          where: { botId },
          orderBy: { id: 'desc' },
          take: 10,
        },
      },
    });
    if (!user) throw new NotFoundException('Không tìm thấy người dùng');
    return {
      ...user,
      telegramUserId: user.telegramUserId.toString(),
      pointsBalance: Number(user.pointsBalance),
    };
  }

  async update(
    id: bigint,
    dto: { isBlocked?: boolean; pointsBalance?: number },
    actorId: bigint,
  ) {
    const existing = await this.prisma.botUser.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Không tìm thấy người dùng');

    const changesBalance = dto.pointsBalance !== undefined;
    const changesBlock = dto.isBlocked !== undefined;
    const roles: AdminRole[] = changesBalance && changesBlock ? ['OWNER']
      : changesBalance ? accountingRoles : supportRoles;
    await assertBotAccess(this.prisma, actorId, existing.botId, roles);

    if (dto.pointsBalance !== undefined && dto.pointsBalance < 0) {
      throw new BadRequestException('Số dư không được âm');
    }

    const updated = await this.prisma.botUser.update({
      where: { id },
      data: {
        ...(dto.isBlocked !== undefined ? { isBlocked: dto.isBlocked } : {}),
        ...(dto.pointsBalance !== undefined
          ? { pointsBalance: BigInt(Math.trunc(dto.pointsBalance)) }
          : {}),
      },
    });

    await this.audit.log({
      actorId,
      botId: existing.botId,
      action: 'BOT_USER_UPDATE',
      targetType: 'bot_users',
      targetId: id,
      metadataRedacted: dto,
    });

    return {
      ...updated,
      telegramUserId: updated.telegramUserId.toString(),
      pointsBalance: Number(updated.pointsBalance),
    };
  }

  async remove(id: bigint, actorId: bigint) {
    const existing = await this.prisma.botUser.findUnique({
      where: { id },
      include: { _count: { select: { orders: true, tickets: true } } },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy người dùng');
    await assertBotAccess(this.prisma, actorId, existing.botId, ['OWNER']);

    if (existing._count.orders > 0 || existing._count.tickets > 0) {
      throw new BadRequestException(
        `Thành viên này đã có ${existing._count.orders} đơn hàng / ${existing._count.tickets} ticket, không thể xoá cứng để bảo toàn lịch sử.`,
      );
    }

    await this.prisma.botUser.delete({ where: { id } });
    await this.audit.log({
      actorId,
      botId: existing.botId,
      action: 'BOT_USER_DELETE',
      targetType: 'bot_users',
      targetId: id,
      metadataRedacted: {
        telegramUserId: existing.telegramUserId.toString(),
        username: existing.username,
      },
    });
    return { deleted: true };
  }

  async bulkRemove(botId: bigint, ids: number[], actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId, ['OWNER']);
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new BadRequestException('Chưa chọn thành viên nào để xoá');
    }

    const bigIds = ids.map((i) => BigInt(i));
    const candidates = await this.prisma.botUser.findMany({
      where: { botId, id: { in: bigIds } },
      include: { _count: { select: { orders: true, tickets: true } } },
    });
    if (candidates.length !== new Set(bigIds).size) {
      throw new ForbiddenException('Danh sách chứa thành viên ngoài phạm vi bot.');
    }

    const deletableIds: bigint[] = [];
    let skipped = 0;

    for (const u of candidates) {
      if (u._count.orders > 0 || u._count.tickets > 0) {
        skipped++;
      } else {
        deletableIds.push(u.id);
      }
    }

    let deleted = 0;
    if (deletableIds.length > 0) {
      const res = await this.prisma.botUser.deleteMany({
        where: { botId, id: { in: deletableIds } },
      });
      deleted = res.count;
    }

    await this.audit.log({
      actorId,
      botId,
      action: 'BOT_USERS_BULK_DELETE',
      targetType: 'bot_users',
      metadataRedacted: { requested: ids.length, deleted, skipped },
    });

    return {
      deleted,
      skipped,
      message:
        skipped > 0
          ? `Đã xoá ${deleted} thành viên (bỏ qua ${skipped} thành viên đã có đơn hàng/ticket).`
          : `Đã xoá thành công ${deleted} thành viên.`,
    };
  }

  async importJson(
    botId: bigint,
    entries: ImportUserEntry[],
    actorId: bigint,
  ) {
    await assertBotAccess(this.prisma, actorId, botId, ['OWNER']);
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new BadRequestException('Danh sách JSON trống hoặc không phải mảng');
    }
    if (entries.length > 20_000) {
      throw new BadRequestException('Mỗi lần nhập tối đa 20.000 thành viên');
    }

    let imported = 0;
    let skipped = 0;

    for (const item of entries) {
      const rawId = item.telegram_user_id ?? item.telegramUserId ?? item.id;
      const idStr = rawId != null ? String(rawId).trim() : '';
      if (!/^\d+$/.test(idStr)) {
        skipped++;
        continue;
      }

      const tgId = BigInt(idStr);
      const username = item.username
        ? String(item.username).trim().replace(/^@/, '') || null
        : null;
      const firstName =
        (item.first_name ?? item.firstName)?.toString().trim() || null;
      const lastName =
        (item.last_name ?? item.lastName)?.toString().trim() || null;
      const rawBalance = Number(item.pointsBalance ?? item.balance ?? 0);
      const pointsBalance =
        Number.isFinite(rawBalance) && rawBalance >= 0
          ? BigInt(Math.trunc(rawBalance))
          : 0n;

      await this.prisma.botUser.upsert({
        where: { botId_telegramUserId: { botId, telegramUserId: tgId } },
        update: {
          ...(username !== null ? { username } : {}),
          ...(firstName !== null ? { firstName } : {}),
          ...(lastName !== null ? { lastName } : {}),
        },
        create: {
          botId,
          telegramUserId: tgId,
          username,
          firstName,
          lastName,
          pointsBalance,
        },
      });
      imported++;
    }

    await this.audit.log({
      actorId,
      botId,
      action: 'BOT_USERS_IMPORT_JSON',
      targetType: 'bot_users',
      metadataRedacted: { imported, skipped },
    });

    return {
      imported,
      skipped,
      message: `Đã nhập/cập nhật ${imported} thành viên, bỏ qua ${skipped} bản ghi không hợp lệ.`,
    };
  }

  async createDemoUser(botId: bigint, actorId: bigint, username?: string, firstName?: string) {
    await assertBotAccess(this.prisma, actorId, botId, ['OWNER']);
    const randomTgId = BigInt(
      Math.floor(100_000_000 + Math.random() * 899_999_999),
    );
    const user = await this.prisma.botUser.create({
      data: {
        botId,
        telegramUserId: randomTgId,
        username:
          username?.trim() || `demo_buyer_${randomTgId.toString().slice(-4)}`,
        firstName: firstName?.trim() || 'Khách Demo',
      },
    });
    return {
      ...user,
      telegramUserId: user.telegramUserId.toString(),
      pointsBalance: Number(user.pointsBalance),
    };
  }
}
