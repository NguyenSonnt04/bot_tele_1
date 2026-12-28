import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

const pageSize = 20;
const historySize = 10;

type ListFilters = { page: number; search: string; status: string; wallet: string };
type DirectoryRow = {
  total: number; active: number; matched: number;
  id: bigint | null; name: string; fullName: string | null; telegramId: string | null;
  username: string | null; sharedWallet: boolean; walletBalanceVnd: bigint; isActive: boolean;
  status: string; lastUsedAt: Date | null; orderCount: number;
};

export async function partnerDashboard(db: PrismaService, botId: bigint, filters: ListFilters) {
  const { page, status, wallet } = filters;
  const search = filters.search.trim().replace(/^[@#]/, '');
  const offset = 7 * 3600000;
  const day = 86400000;
  const start = Math.floor((Date.now() + offset) / day) * day - offset;
  const [rows, sales] = await db.$transaction([
    db.$queryRaw<DirectoryRow[]>`
      WITH directory AS (
        SELECT p.id, p.name, p.is_active AS "isActive", p.bot_user_id IS NOT NULL AS "sharedWallet",
          CASE WHEN p.bot_user_id IS NULL THEN p.wallet_balance_vnd ELSE u.points_balance END AS "walletBalanceVnd",
          u.telegram_user_id::text AS "telegramId", u.username,
          NULLIF(trim(concat_ws(' ', u.first_name, u.last_name)), '') AS "fullName",
          CASE WHEN NOT p.is_active THEN 'disabled'
               WHEN u.admin_blocked THEN 'blocked'
               WHEN NOT b.is_active THEN 'paused'
               WHEN NOT EXISTS (SELECT 1 FROM partner_api_tokens k WHERE k.partner_id = p.id
                 AND k.is_active AND (k.expires_at IS NULL OR k.expires_at > NOW())) THEN 'no_key'
               ELSE 'active' END AS status
        FROM partner_accounts p
        JOIN bots b ON b.id = p.bot_id
        LEFT JOIN bot_users u ON u.id = p.bot_user_id AND u.bot_id = p.bot_id
        WHERE p.bot_id = ${botId}
      ), filtered AS (
        SELECT * FROM directory
        WHERE (${status} = 'all' OR status = ${status})
          AND (${wallet} = 'all' OR "sharedWallet" = (${wallet} = 'telegram'))
          AND (${search} = '' OR id::text = ${search} OR
            strpos(lower(concat_ws(' ', name, "fullName", username, "telegramId")), lower(${search})) > 0)
      ), batch AS (
        SELECT * FROM filtered ORDER BY id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
      )
      SELECT counts.*, batch.*,
        (SELECT max(k.last_used_at) FROM partner_api_tokens k WHERE k.partner_id = batch.id) AS "lastUsedAt",
        (SELECT count(*)::int FROM partner_orders o WHERE o.partner_id = batch.id) AS "orderCount"
      FROM (SELECT count(*)::int AS total, (count(*) FILTER (WHERE status = 'active'))::int AS active,
        (SELECT count(*)::int FROM filtered) AS matched FROM directory) counts
      LEFT JOIN batch ON true ORDER BY batch.id DESC`,
    db.partnerOrder.aggregate({
      where: { partner: { botId }, status: 'COMPLETED', createdAt: { gte: new Date(start), lt: new Date(start + day) } },
      _count: true, _sum: { totalVnd: true },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const { total, active, matched } = rows[0];
  return {
    summary: { total, active, ordersToday: sales._count, revenueTodayVnd: sales._sum.totalVnd ?? 0n },
    page, pageSize, matched,
    partners: rows.flatMap(({ total, active, matched, ...row }) => row.id === null ? [] : [row]),
  };
}

type Entry = {
  source: string; id: bigint; createdAt: Date; amountVnd: bigint; balanceAfterVnd: bigint | null;
  note: string | null; orderCode: string | null;
};

export async function partnerHistory(db: PrismaService, botId: bigint, id: bigint, tab: string, page: number) {
  const partner = await db.partnerAccount.findUnique({ where: { id, botId }, select: { botUserId: true } });
  if (!partner) throw new NotFoundException('Không tìm thấy đối tác của bot này.');
  const skip = (page - 1) * historySize;
  if (tab === 'orders') {
    const orders = await db.partnerOrder.findMany({
      where: { partnerId: id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: historySize + 1,
      select: { orderCode: true, sku: true, quantity: true, unitPriceVnd: true, totalVnd: true, status: true,
        createdAt: true, customerReference: true, product: { select: { name: true } } },
    });
    return { orders: orders.slice(0, historySize), hasMore: orders.length > historySize };
  }
  const user = partner.botUserId;
  // Historical bot payments did not capture a running balance. Never reconstruct it from an incomplete ledger.
  const shared = user === null ? Prisma.empty : Prisma.sql`
    UNION ALL
    SELECT 'deposit', d.id, t.created_at, d.amount_vnd, NULL::bigint, NULL::text, NULL::text
      FROM wallet_deposits d JOIN payment_transactions t ON t.id = d.transaction_id AND t.bot_id = ${botId}
      WHERE d.bot_user_id = ${user}
    UNION ALL
    SELECT 'telegram', o.id, o.paid_at, -o.total_vnd, NULL::bigint, NULL::text, o.order_code
      FROM orders o WHERE o.bot_id = ${botId} AND o.bot_user_id = ${user}
        AND o.payment_method = 'POINTS' AND o.paid_at IS NOT NULL
    UNION ALL
    SELECT 'customer', a.id, a.created_at,
      (a.metadata_redacted->>'pointsBalance')::bigint - (a.metadata_redacted->>'expectedBalance')::bigint,
      (a.metadata_redacted->>'pointsBalance')::bigint, NULL::text, NULL::text
      FROM audit_logs a WHERE a.bot_id = ${botId} AND a.target_type = 'bot_users'
        AND a.target_id = ${String(user)} AND a.action IN ('BOT_USER_UPDATE', 'BOT_USER_OPENING_BALANCE')
        AND a.metadata_redacted->>'pointsBalance' ~ '^[0-9]{1,18}$'
        AND a.metadata_redacted->>'expectedBalance' ~ '^[0-9]{1,18}$'
        AND a.metadata_redacted->>'pointsBalance' <> a.metadata_redacted->>'expectedBalance'`;
  const entries = await db.$queryRaw<Entry[]>`
    SELECT * FROM (
      SELECT CASE WHEN l.order_id IS NULL THEN 'adjustment' ELSE 'api' END AS source,
        l.id, l.created_at AS "createdAt", l.amount_vnd AS "amountVnd",
        l.balance_after_vnd AS "balanceAfterVnd", l.note, o.order_code AS "orderCode"
      FROM partner_wallet_entries l LEFT JOIN partner_orders o ON o.id = l.order_id AND o.partner_id = l.partner_id
      WHERE l.partner_id = ${id}
      ${shared}
    ) events ORDER BY "createdAt" DESC, source, id DESC LIMIT ${historySize + 1} OFFSET ${skip}`;
  return { entries: entries.slice(0, historySize), hasMore: entries.length > historySize };
}
