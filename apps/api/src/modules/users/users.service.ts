import { Injectable, NotFoundException } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    botId: bigint;
    search?: string;
    isBlocked?: boolean;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 30));

    const searchTerm = params.search?.trim();
    const numericSearch =
      searchTerm && /^\d+$/.test(searchTerm) ? BigInt(searchTerm) : null;

    const where: Prisma.BotUserWhereInput = {
      botId: params.botId,
      ...(params.isBlocked !== undefined
        ? { isBlocked: params.isBlocked }
        : {}),
      ...(searchTerm
        ? {
            OR: [
              { username: { contains: searchTerm, mode: 'insensitive' } },
              { firstName: { contains: searchTerm, mode: 'insensitive' } },
              ...(numericSearch ? [{ telegramUserId: numericSearch }] : []),
            ],
          }
        : {}),
    };

    const [total, users] = await Promise.all([
      this.prisma.botUser.count({ where }),
      this.prisma.botUser.findMany({
        where,
        orderBy: { firstSeenAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: { orders: true, tickets: true } },
        },
      }),
    ]);

    const userIds = users.map((u) => u.id);
    const spentRows =
      userIds.length > 0
        ? await this.prisma.order.groupBy({
            by: ['botUserId'],
            where: {
              botUserId: { in: userIds },
              status: { in: [OrderStatus.PAID, OrderStatus.DELIVERED] },
            },
            _sum: { totalVnd: true },
          })
        : [];
    const spentMap = new Map(
      spentRows.map((r) => [r.botUserId.toString(), Number(r._sum.totalVnd ?? 0n)]),
    );

    return {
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
        pointsBalance: u.pointsBalance,
        ordersCount: u._count.orders,
        ticketsCount: u._count.tickets,
        totalSpentVnd: spentMap.get(u.id.toString()) ?? 0,
      })),
    };
  }

  async getById(id: bigint) {
    const user = await this.prisma.botUser.findUnique({
      where: { id },
      include: {
        orders: {
          orderBy: { id: 'desc' },
          take: 20,
          include: { product: { select: { id: true, name: true } } },
        },
        tickets: {
          orderBy: { id: 'desc' },
          take: 10,
        },
      },
    });
    if (!user) throw new NotFoundException('Không tìm thấy người dùng');
    return {
      ...user,
      telegramUserId: user.telegramUserId.toString(),
    };
  }

  async createDemoUser(botId: bigint, username?: string, firstName?: string) {
    const randomTgId = BigInt(Math.floor(100_000_000 + Math.random() * 899_999_999));
    const user = await this.prisma.botUser.create({
      data: {
        botId,
        telegramUserId: randomTgId,
        username: username?.trim() || `demo_buyer_${randomTgId.toString().slice(-4)}`,
        firstName: firstName?.trim() || 'Khách Demo',
      },
    });
    return {
      ...user,
      telegramUserId: user.telegramUserId.toString(),
    };
  }
}
