import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AdminRole, OrderStatus, Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import { postWallet } from '../payments/wallet-ledger';
import { assertNoReceiptForAdjustment } from '../payments/bank-reconciliation';
import { PrismaService } from '../../common/prisma/prisma.service';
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
    dto: { isBlocked?: boolean; pointsBalance?: number; expectedBalance?: number; groupName?: string;
      kind?: 'ADJUSTMENT' | 'GIFT'; requestId?: string; reason?: string; evidence?: string },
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
      const reason = dto.reason?.trim(), evidence = dto.evidence?.trim();
      const key = 'admin/' + dto.requestId?.toLowerCase();
      if (changesBalance) {
        if (!isUUID(dto.requestId ?? '', '4') || !reason || reason.length < 5 || reason.length > 500 ||
            !evidence || evidence.length < 3 || evidence.length > 100 || /[\p{C}]/u.test(reason + evidence) ||
            !Number.isSafeInteger(dto.pointsBalance) || !Number.isSafeInteger(dto.expectedBalance) ||
            dto.pointsBalance! < 0 || dto.expectedBalance! < 0 || dto.pointsBalance === dto.expectedBalance ||
            !(dto.kind === 'ADJUSTMENT' || (dto.kind === 'GIFT' && dto.pointsBalance! > dto.expectedBalance!))) {
          throw new BadRequestException('Cần mã yêu cầu, loại điều chỉnh, số dư, lý do và mã chứng từ hợp lệ.');
        }
        await tx.$queryRaw`SELECT id FROM bot_users WHERE id = ${id} AND bot_id = ${botId} FOR UPDATE`;
        const [prior] = await tx.$queryRaw<{ same: boolean }[]>`
          SELECT (bot_user_id = ${id} AND partner_id IS NULL AND actor_id = ${actorId} AND kind = ${dto.kind}
            AND before_vnd = ${BigInt(dto.expectedBalance!)} AND after_vnd = ${BigInt(dto.pointsBalance!)}
            AND reason = ${reason} AND evidence = ${evidence}) AS same
          FROM wallet_ledger WHERE bot_id = ${botId} AND request_key = ${key}`;
        if (prior) {
          if (!prior.same) throw new ConflictException('Mã yêu cầu đã được sử dụng cho giao dịch khác.');
          const current = await tx.botUser.findUniqueOrThrow({ where: { id } });
          return { ...current, isBlocked: current.adminBlocked, telegramBlocked: current.isBlocked,
            telegramUserId: String(current.telegramUserId), pointsBalance: Number(current.pointsBalance), replayed: true };
        }
        if (dto.pointsBalance! > dto.expectedBalance!) {
          await assertNoReceiptForAdjustment(tx, botId, id, BigInt(dto.pointsBalance!) - BigInt(dto.expectedBalance!), evidence);
        }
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
      if (changesBalance) await postWallet(tx, { botId, userId: id, kind: dto.kind!, key, reason: reason!, evidence,
        actorId, after: updated.pointsBalance, delta: updated.pointsBalance - BigInt(dto.expectedBalance!) });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BOT_USER_UPDATE', targetType: 'bot_users', targetId: String(id),
        metadataRedacted: { ...dto, reason: undefined, evidence: undefined },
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
    const financial = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT DISTINCT bot_user_id AS id FROM wallet_ledger
      WHERE bot_id = ${botId} AND bot_user_id IN (${Prisma.join(ids)})`;
    const result = await tx.botUser.deleteMany({
      where: {
        botId, id: { in: ids, notIn: financial.map(row => row.id) }, pointsBalance: 0n, walletDeposits: { none: {} },
        orders: { none: {} }, tickets: { none: {} }, partnerAccount: null,
        invitation: null, invitations: { none: {} },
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
        throw new BadRequestException('Không thể xoá thành viên có số dư, giao dịch nạp ví, đơn hàng, ticket, đối tác hoặc lượt mời.');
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
          ? `Đã xoá ${deleted} thành viên (giữ lại ${skipped} thành viên có số dư, nạp ví, đơn hàng, ticket, đối tác hoặc lượt mời).`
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

    // Preserve sequential import semantics. First balance wins, later nonempty profile fields win.
    type Profile = { telegramUserId: bigint; username: string | null; firstName: string | null;
      lastName: string | null; pointsBalance: bigint };
    const profiles = new Map<bigint, Profile>();
    const clean = (value: unknown) => typeof value === 'string' ? value.trim() || null : null;
    let skipped = 0;
    for (const item of entries) {
      const rawId = item?.telegram_user_id ?? item?.telegramUserId ?? item?.id;
      const rawBalance = item?.pointsBalance ?? item?.balance ?? 0;
      if (!['string', 'number'].includes(typeof rawId) || !/^\d+$/.test(String(rawId).trim())
        || !Number.isSafeInteger(Number(rawId)) || Number(rawId) <= 0
        || !['number', 'string'].includes(typeof rawBalance) || !/^\d+$/.test(String(rawBalance))
        || !Number.isSafeInteger(Number(rawBalance))) {
        skipped++;
        continue;
      }
      const telegramUserId = BigInt(Number(rawId));
      const prior = profiles.get(telegramUserId);
      const username = clean(item.username)?.replace(/^@/, '') || prior?.username || null;
      const firstName = clean(item.first_name ?? item.firstName) ?? prior?.firstName ?? null;
      const lastName = clean(item.last_name ?? item.lastName) ?? prior?.lastName ?? null;
      if ([username, firstName, lastName].some(field => field?.includes('\0'))) {
        skipped++;
        continue;
      }
      profiles.set(telegramUserId, { telegramUserId, username, firstName, lastName,
        pointsBalance: prior?.pointsBalance ?? BigInt(rawBalance) });
    }

    const imported = entries.length - skipped;
    const rows = [...profiles.values()].sort((a, b) => a.telegramUserId < b.telegramUserId ? -1 : 1);
    await this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, ['OWNER']);
      for (let offset = 0; offset < rows.length; offset += 500) {
        const batch = rows.slice(offset, offset + 500);
        const created = await tx.botUser.createManyAndReturn({
          data: batch.map(profile => ({ botId, ...profile })), skipDuplicates: true,
          select: { id: true, telegramUserId: true, pointsBalance: true },
        });
        const inserted = new Set(created.map(row => row.telegramUserId));
        const existing = batch.filter(row => !inserted.has(row.telegramUserId));
        if (existing.length) {
          const input = existing.map(row => ({
            id: String(row.telegramUserId), username: row.username, first_name: row.firstName, last_name: row.lastName,
          }));
          const updated = await tx.$executeRaw`
            UPDATE bot_users u SET username = COALESCE(p.username, u.username),
              first_name = COALESCE(p.first_name, u.first_name), last_name = COALESCE(p.last_name, u.last_name)
            FROM jsonb_to_recordset(${JSON.stringify(input)}::jsonb)
              AS p(id bigint, username text, first_name text, last_name text)
            WHERE u.bot_id = ${botId} AND u.telegram_user_id = p.id`;
          if (updated !== existing.length) throw new ConflictException('Danh sách thành viên đã thay đổi. Hãy nhập lại.');
        }
        const funded = created.filter(row => row.pointsBalance > 0n);
        if (funded.length) await tx.$executeRaw`
          INSERT INTO wallet_ledger(bot_id, bot_user_id, kind, delta_vnd, before_vnd, after_vnd,
            request_key, actor_id, reason, evidence)
          SELECT bot_id, id, 'OPENING', points_balance, 0, points_balance, 'import/' || id,
            ${actorId}, 'Số dư khởi tạo khi nhập thành viên', 'BOT_USER_OPENING_BALANCE/' || id
          FROM bot_users WHERE bot_id = ${botId} AND id IN (${Prisma.join(funded.map(row => row.id))})`;
        if (funded.length) await tx.auditLog.createMany({ data: funded.map(row => ({
          actorId, botId, action: 'BOT_USER_OPENING_BALANCE', targetType: 'bot_users', targetId: String(row.id),
          metadataRedacted: { expectedBalance: '0', pointsBalance: String(row.pointsBalance) },
        })) });
      }
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BOT_USERS_IMPORT_JSON', targetType: 'bot_users',
        metadataRedacted: { imported, skipped, unique: rows.length },
      } });
    }, { timeout: 30_000 });

    return {
      imported,
      skipped,
      message: `Đã nhập/cập nhật ${imported} thành viên, bỏ qua ${skipped} bản ghi không hợp lệ.`,
    };
  }
}
