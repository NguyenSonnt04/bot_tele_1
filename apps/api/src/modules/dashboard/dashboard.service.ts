import { customerOrders } from '../orders/sales-filter';
import { Injectable } from '@nestjs/common';
import { OrderSource, OrderStatus, PaymentMethod, Prisma, TicketStatus } from '@prisma/client';
import type { DashboardPeriod, DashboardPoint } from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { accountingRoles, assertBotAccess } from '../../common/guards/bot-access';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const VIETNAM_OFFSET_MS = 7 * HOUR_MS;

function getVietnamBoundaries(now: Date) {
  const local = new Date(now.getTime() + VIETNAM_OFFSET_MS);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const date = local.getUTCDate();
  const daysSinceMonday = (local.getUTCDay() + 6) % 7;

  return {
    startOfToday: Date.UTC(year, month, date) - VIETNAM_OFFSET_MS,
    startOfWeek: Date.UTC(year, month, date - daysSinceMonday) - VIETNAM_OFFSET_MS,
    startOfMonth: Date.UTC(year, month, 1) - VIETNAM_OFFSET_MS,
    startOfYear: Date.UTC(year, 0, 1) - VIETNAM_OFFSET_MS,
  };
}

function nextMonth(timestamp: number) {
  const local = new Date(timestamp + VIETNAM_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - VIETNAM_OFFSET_MS;
}

function buildSeries(
  start: number,
  end: number,
  next: (timestamp: number) => number,
  entries: DashboardPoint[],
) {
  const series: DashboardPoint[] = [];
  let index = 0;
  while (index < entries.length && Date.parse(entries[index].startsAt) < start) index++;

  for (let timestamp = start; timestamp <= end; timestamp = next(timestamp)) {
    const nextTimestamp = next(timestamp);
    const point: DashboardPoint = {
      startsAt: new Date(timestamp).toISOString(),
      directVnd: 0,
      marketplaceVnd: 0,
      totalVnd: 0,
      ordersCount: 0,
      newUsers: 0,
    };

    while (index < entries.length && Date.parse(entries[index].startsAt) < nextTimestamp) {
      const entry = entries[index++];
      point.directVnd += entry.directVnd;
      point.marketplaceVnd += entry.marketplaceVnd;
      point.totalVnd += entry.totalVnd;
      point.ordersCount += entry.ordersCount;
      point.newUsers += entry.newUsers;
    }
    series.push(point);
  }
  return series;
}

function summarize(series: DashboardPoint[]) {
  return series.reduce(
    (total, point) => ({
      totalVnd: total.totalVnd + point.totalVnd,
      directVnd: total.directVnd + point.directVnd,
      marketplaceVnd: total.marketplaceVnd + point.marketplaceVnd,
      ordersCount: total.ordersCount + point.ordersCount,
      newUsers: total.newUsers + point.newUsers,
    }),
    { totalVnd: 0, directVnd: 0, marketplaceVnd: 0, ordersCount: 0, newUsers: 0 },
  );
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(botId: bigint, actorId: bigint, now = new Date()) {
    await assertBotAccess(this.prisma, actorId, botId, accountingRoles);
    const { startOfToday, startOfWeek, startOfMonth, startOfYear } = getVietnamBoundaries(now);
    const legacyStart = startOfToday - 13 * DAY_MS;
    const dailyStart = new Date(Math.min(startOfWeek, startOfMonth, legacyStart));
    const earliest = new Date(Math.min(startOfYear, dailyStart.getTime()));
    const today = new Date(startOfToday);

    // Stored columns are UTC timestamps without time zone. Raw Date parameters are timestamptz.
    const utcTimestamp = (date: Date) => Prisma.sql`(${date}::timestamptz AT TIME ZONE 'UTC')`;
    const bucket = (column: Prisma.Sql) => Prisma.sql`
      date_trunc(
        CASE WHEN ${column} >= ${utcTimestamp(today)} THEN 'hour'
             WHEN ${column} >= ${utcTimestamp(dailyStart)} THEN 'day'
             ELSE 'month' END,
        ${column} + INTERVAL '7 hours'
      ) - INTERVAL '7 hours'
    `;

    const [
      revenueRows,
      userRows,
      usersTotal,
      pendingOrders,
      ticketNeedReply,
      ticketWaitingCustomer,
      ticketUrgent,
      ticketUnread,
      bot,
      recentOrders,
    ] = await Promise.all([
      this.prisma.$queryRaw<{
        startsAt: Date;
        directVnd: Prisma.Decimal;
        marketplaceVnd: Prisma.Decimal;
        ordersCount: bigint;
      }[]>`
        SELECT
          ${bucket(Prisma.sql`paid_at`)} AS "startsAt",
          COALESCE(SUM(total_vnd) FILTER (WHERE source = ${OrderSource.DIRECT}), 0) AS "directVnd",
          COALESCE(SUM(total_vnd) FILTER (WHERE source = ${OrderSource.MARKETPLACE}), 0) AS "marketplaceVnd",
          COUNT(*) AS "ordersCount"
        FROM (
          SELECT paid_at, total_vnd, source::text AS source
          FROM orders
          WHERE bot_id = ${botId}
            AND product_snapshot_json->>'testOnly' IS DISTINCT FROM 'true'
            AND status IN (${OrderStatus.PAID}::"OrderStatus", ${OrderStatus.DELIVERED}::"OrderStatus")
            AND payment_method IN (${PaymentMethod.BANK_TRANSFER}::"PaymentMethod", ${PaymentMethod.MANUAL_DEV}::"PaymentMethod", ${PaymentMethod.BINANCE_USDT}::"PaymentMethod")
          UNION ALL
          SELECT created_at AS paid_at, total_vnd, ${OrderSource.MARKETPLACE} AS source
          FROM partner_orders
          WHERE partner_id IN (SELECT id FROM partner_accounts WHERE bot_id = ${botId})
            AND status = 'COMPLETED'
        ) sales
        WHERE paid_at >= ${utcTimestamp(earliest)} AND paid_at <= ${utcTimestamp(now)}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<{ startsAt: Date; newUsers: bigint }[]>`
        SELECT ${bucket(Prisma.sql`first_seen_at`)} AS "startsAt", COUNT(*) AS "newUsers"
        FROM bot_users
        WHERE bot_id = ${botId}
          AND first_seen_at >= ${utcTimestamp(earliest)} AND first_seen_at <= ${utcTimestamp(now)}
        GROUP BY 1
      `,
      this.prisma.botUser.count({ where: { botId } }),
      this.prisma.order.count({
        where: {
          botId,
          status: OrderStatus.PENDING_PAYMENT,
          ...customerOrders,
          reservedUntil: { gt: now },
        },
      }),
      this.prisma.ticket.count({ where: { botId, status: TicketStatus.NEED_REPLY } }),
      this.prisma.ticket.count({ where: { botId, status: TicketStatus.WAITING_CUSTOMER } }),
      this.prisma.ticket.count({
        where: { botId, isUrgent: true, status: { not: TicketStatus.CLOSED } },
      }),
      this.prisma.ticket.count({
        where: { botId, hasUnreadCustomerMsg: true, status: { not: TicketStatus.CLOSED } },
      }),
      this.prisma.bot.findUnique({
        where: { id: botId },
        select: { id: true, name: true, username: true, isActive: true },
      }),
      this.prisma.order.findMany({
        where: { botId, botUser: { botId }, ...customerOrders },
        orderBy: { id: 'desc' },
        take: 6,
        select: {
          id: true,
          orderCode: true,
          quantity: true,
          totalVnd: true,
          status: true,
          createdAt: true,
          productSnapshotJson: true,
          botUser: { select: { username: true, firstName: true } },
        },
      }),
    ]);

    const usersByBucket = new Map(userRows.map((row) => [row.startsAt.toISOString(), Number(row.newUsers)]));
    const entries: DashboardPoint[] = revenueRows.map((row) => {
      const startsAt = row.startsAt.toISOString();
      const newUsers = usersByBucket.get(startsAt) ?? 0;
      usersByBucket.delete(startsAt);
      return {
        startsAt,
        totalVnd: row.directVnd.plus(row.marketplaceVnd).toNumber(),
        directVnd: row.directVnd.toNumber(),
        marketplaceVnd: row.marketplaceVnd.toNumber(),
        ordersCount: Number(row.ordersCount),
        newUsers,
      };
    });
    for (const [startsAt, newUsers] of usersByBucket) {
      entries.push({ startsAt, totalVnd: 0, directVnd: 0, marketplaceVnd: 0, ordersCount: 0, newUsers });
    }
    entries.sort((a, b) => a.startsAt.localeCompare(b.startsAt));

    const end = now.getTime();
    const daySeries = (start: number) => buildSeries(start, end, (t) => t + DAY_MS, entries);
    const series = {
      today: buildSeries(startOfToday, end, (t) => t + HOUR_MS, entries),
      week: daySeries(startOfWeek),
      month: daySeries(startOfMonth),
      year: buildSeries(startOfYear, end, nextMonth, entries),
    } satisfies Record<DashboardPeriod, DashboardPoint[]>;

    const { newUsers: usersToday, ...todayRev } = summarize(series.today);
    const { newUsers: usersWeek, ...weekRev } = summarize(series.week);
    const { newUsers: usersMonth, ...monthRev } = summarize(series.month);
    return {
      botId,
      bot,
      timezone: 'Asia/Ho_Chi_Minh',
      generatedAt: now.toISOString(),
      revenue: {
        today: todayRev,
        week: weekRev,
        month: monthRev,
        averageOrderValueMonth: monthRev.ordersCount > 0
          ? Math.round(monthRev.totalVnd / monthRev.ordersCount)
          : 0,
      },
      chart: daySeries(legacyStart).map(({ startsAt, totalVnd, ordersCount }) => {
        const localDate = new Date(Date.parse(startsAt) + VIETNAM_OFFSET_MS).toISOString();
        return { label: `${localDate.slice(8, 10)}/${localDate.slice(5, 7)}`, totalVnd, ordersCount };
      }),
      series,
      recentOrders,
      users: { today: usersToday, week: usersWeek, month: usersMonth, total: usersTotal },
      tickets: {
        needReply: ticketNeedReply,
        waitingCustomer: ticketWaitingCustomer,
        urgent: ticketUrgent,
        unread: ticketUnread,
      },
      operations: { pendingOrders },
    };
  }
}
