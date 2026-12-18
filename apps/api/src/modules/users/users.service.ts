import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AdminRole, OrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { customerOrders } from '../orders/sales-filter';
import { accountingRoles, assertBotAccess, customerReadRoles, supportRoles, hasBotAccess } from '../../common/guards/bot-access';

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
        ? { adminBlocked: params.isBlocked }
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
            orders: { where: { botId: params.botId, ...customerOrders } },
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
        isBlocked: u.adminBlocked,
        telegramBlocked: u.isBlocked,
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
          where: { botId, product: { botId }, ...customerOrders },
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
      priceGroups: await hasBotAccess(this.prisma, actorId, botId, ['OWNER'])
        ? await this.prisma.customerGroup.findMany({
          where: { botId, name: { not: 'Khách hàng' } }, select: { id: true, name: true }, orderBy: { name: 'asc' },
        }) : null,
      isBlocked: user.adminBlocked,
      telegramBlocked: user.isBlocked,
      telegramUserId: user.telegramUserId.toString(),
      pointsBalance: Number(user.pointsBalance),
    };
  }

  async update(
    id: bigint,
    dto: { isBlocked?: boolean; pointsBalance?: number; expectedBalance?: number; groupName?: string },
    actorId: bigint,
  ) {
    const changesBalance = dto.pointsBalance !== undefined;
    const changesBlock = dto.isBlocked !== undefined;
    const changesGroup = dto.groupName !== undefined;
    const roles: AdminRole[] = changesGroup || (changesBalance && changesBlock) ? ['OWNER']
      : changesBalance ? accountingRoles : supportRoles;
    return this.prisma.$transaction(async tx => {
      const existing = await tx.botUser.findUnique({ where: { id }, select: { botId: true } });
      if (!existing) throw new NotFoundException('Không tìm thấy người dùng');
      const { botId } = existing;
      await assertBotAccess(tx, actorId, botId, roles);
      if ((!changesGroup && !changesBlock && !changesBalance) || changesBalance !== (dto.expectedBalance !== undefined)) {
        throw new BadRequestException('Cần gửi số dư ban đầu và số dư mới khi điều chỉnh ví.');
      }
      const name = dto.groupName?.trim();
      const group = name && name !== 'Khách hàng' ? await tx.customerGroup.upsert({
        where: { botId_name: { botId, name } }, create: { botId, name }, update: {}, select: { id: true },
      }) : null;
      // The conditional write also waits for concurrent purchases and deposits.
      const result = await tx.botUser.updateMany({
        where: { id, botId, ...(changesBalance ? { pointsBalance: BigInt(dto.expectedBalance!) } : {}) },
        data: {
          ...(changesGroup ? { groupId: group?.id ?? null } : {}),
          ...(changesBlock ? { adminBlocked: dto.isBlocked } : {}),
          ...(changesBalance ? { pointsBalance: BigInt(dto.pointsBalance!) } : {}),
        },
      });
      if (!result.count) throw new ConflictException('Số dư đã thay đổi. Hãy kiểm tra lại trước khi lưu.');
      const updated = await tx.botUser.findUniqueOrThrow({ where: { id } });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BOT_USER_UPDATE', targetType: 'bot_users', targetId: String(id),
        metadataRedacted: { ...dto },
      } });
      return {
        ...updated,
        isBlocked: updated.adminBlocked,
        telegramBlocked: updated.isBlocked,
        telegramUserId: updated.telegramUserId.toString(),
        pointsBalance: Number(updated.pointsBalance),
      };
    });
  }

  private async deleteEligible(tx: Prisma.TransactionClient, botId: bigint, ids: bigint[]) {
    // Lock parents before checking child rows so a new deposit cannot be
    // inserted between the eligibility check and a cascading delete.
    const locked = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM bot_users WHERE bot_id = ${botId} AND id IN (${Prisma.join(ids)})
      ORDER BY id FOR UPDATE
    `;
    if (locked.length !== ids.length) {
      throw new ForbiddenException('Danh sách chứa thành viên ngoài phạm vi bot.');
    }
    const result = await tx.botUser.deleteMany({
      where: {
        botId, id: { in: ids }, pointsBalance: 0n, walletDeposits: { none: {} },
        orders: { none: {} }, tickets: { none: {} },
      },
    });
    return result.count;
  }

  async remove(id: bigint, actorId: bigint) {
    return this.prisma.$transaction(async tx => {
      const existing = await tx.botUser.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Không tìm thấy người dùng');
      const { botId } = existing;
      await assertBotAccess(tx, actorId, botId, ['OWNER']);
      if (!await this.deleteEligible(tx, botId, [id])) {
        throw new BadRequestException('Không thể xoá thành viên có số dư, giao dịch nạp ví, đơn hàng hoặc ticket.');
      }
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BOT_USER_DELETE', targetType: 'bot_users', targetId: String(id),
        metadataRedacted: { telegramUserId: String(existing.telegramUserId), username: existing.username },
      } });
      return { deleted: true };
    });
  }

  async bulkRemove(botId: bigint, ids: number[], actorId: bigint) {
    if (!Array.isArray(ids) || !ids.length) throw new BadRequestException('Chưa chọn thành viên nào để xoá');
    const bigIds = [...new Set(ids.map(i => BigInt(i)))];
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, ['OWNER']);
      const deleted = await this.deleteEligible(tx, botId, bigIds);
      const skipped = bigIds.length - deleted;
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BOT_USERS_BULK_DELETE', targetType: 'bot_users',
        metadataRedacted: { requested: bigIds.length, deleted, skipped },
      } });
      return {
        deleted,
        skipped,
        message: skipped > 0
          ? `Đã xoá ${deleted} thành viên (giữ lại ${skipped} thành viên có số dư, nạp ví, đơn hàng hoặc ticket).`
          : `Đã xoá thành công ${deleted} thành viên.`,
      };
    });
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
      const rawBalance = item.pointsBalance ?? item.balance ?? 0;
      if (!/^\d+$/.test(String(rawBalance)) || !Number.isSafeInteger(Number(rawBalance))) {
        skipped++;
        continue;
      }
      const pointsBalance = BigInt(rawBalance);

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
      isBlocked: user.adminBlocked,
      telegramBlocked: user.isBlocked,
      telegramUserId: user.telegramUserId.toString(),
      pointsBalance: Number(user.pointsBalance),
    };
  }
}
