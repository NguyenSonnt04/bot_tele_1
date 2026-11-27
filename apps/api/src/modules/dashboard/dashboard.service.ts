import { Injectable } from '@nestjs/common';
import { OrderSource, OrderStatus, PaymentMethod, TicketStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

function getVietnamBoundaries(now = new Date()) {
  // Asia/Ho_Chi_Minh is fixed UTC+7 (no DST)
  const OFFSET_MS = 7 * 60 * 60 * 1000;
  const local = new Date(now.getTime() + OFFSET_MS);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const date = local.getUTCDate();
  const dayOfWeek = local.getUTCDay(); // 0=Sun, 1=Mon...
  const daysSinceMonday = (dayOfWeek + 6) % 7;

  const startOfToday = new Date(Date.UTC(year, month, date) - OFFSET_MS);
  const startOfWeek = new Date(
    Date.UTC(year, month, date - daysSinceMonday) - OFFSET_MS,
  );
  const startOfMonth = new Date(Date.UTC(year, month, 1) - OFFSET_MS);

  return { startOfToday, startOfWeek, startOfMonth };
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(botId: bigint) {
    const { startOfToday, startOfWeek, startOfMonth } = getVietnamBoundaries();

    const paidStatuses: OrderStatus[] = [
      OrderStatus.PAID,
      OrderStatus.DELIVERED,
    ];
    const cashMethods: PaymentMethod[] = [
      PaymentMethod.BANK_TRANSFER,
      PaymentMethod.MANUAL_DEV,
    ];

    const aggregateRevenue = async (since: Date) => {
      const grouped = await this.prisma.order.groupBy({
        by: ['source'],
        where: {
          botId,
          status: { in: paidStatuses },
          paymentMethod: { in: cashMethods },
          paidAt: { gte: since },
        },
        _sum: { totalVnd: true },
        _count: { _all: true },
      });

      let directVnd = 0;
      let marketplaceVnd = 0;
      let ordersCount = 0;

      for (const row of grouped) {
        const sum = Number(row._sum.totalVnd ?? 0n);
        if (row.source === OrderSource.DIRECT) directVnd += sum;
        if (row.source === OrderSource.MARKETPLACE) marketplaceVnd += sum;
        ordersCount += row._count._all;
      }

      return {
        totalVnd: directVnd + marketplaceVnd,
        directVnd,
        marketplaceVnd,
        ordersCount,
      };
    };

    const [
      todayRev,
      weekRev,
      monthRev,
      usersToday,
      usersWeek,
      usersMonth,
      usersTotal,
      pendingOrders,
      ticketNeedReply,
      ticketWaitingCustomer,
      ticketUrgent,
      ticketUnread,
    ] = await Promise.all([
      aggregateRevenue(startOfToday),
      aggregateRevenue(startOfWeek),
      aggregateRevenue(startOfMonth),
      this.prisma.botUser.count({
        where: { botId, firstSeenAt: { gte: startOfToday } },
      }),
      this.prisma.botUser.count({
        where: { botId, firstSeenAt: { gte: startOfWeek } },
      }),
      this.prisma.botUser.count({
        where: { botId, firstSeenAt: { gte: startOfMonth } },
      }),
      this.prisma.botUser.count({ where: { botId } }),
      this.prisma.order.count({
        where: {
          botId,
          status: OrderStatus.PENDING_PAYMENT,
          reservedUntil: { gt: new Date() },
        },
      }),
      this.prisma.ticket.count({
        where: { botId, status: TicketStatus.NEED_REPLY },
      }),
      this.prisma.ticket.count({
        where: { botId, status: TicketStatus.WAITING_CUSTOMER },
      }),
      this.prisma.ticket.count({
        where: {
          botId,
          isUrgent: true,
          status: { not: TicketStatus.CLOSED },
        },
      }),
      this.prisma.ticket.count({
        where: {
          botId,
          hasUnreadCustomerMsg: true,
          status: { not: TicketStatus.CLOSED },
        },
      }),
    ]);

    const averageOrderValueMonth =
      monthRev.ordersCount > 0
        ? Math.round(monthRev.totalVnd / monthRev.ordersCount)
        : 0;

    return {
      botId,
      timezone: 'Asia/Ho_Chi_Minh',
      revenue: {
        today: todayRev,
        week: weekRev,
        month: monthRev,
        averageOrderValueMonth,
      },
      users: {
        today: usersToday,
        week: usersWeek,
        month: usersMonth,
        total: usersTotal,
      },
      tickets: {
        needReply: ticketNeedReply,
        waitingCustomer: ticketWaitingCustomer,
        urgent: ticketUrgent,
        unread: ticketUnread,
      },
      operations: {
        pendingOrders,
      },
    };
  }
}
