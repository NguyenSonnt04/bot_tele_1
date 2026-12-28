import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;
type Posting = {
  botId: bigint; userId?: bigint | null; partnerId?: bigint;
  kind: 'BANK_DEPOSIT' | 'MANUAL_DEPOSIT' | 'BINANCE_DEPOSIT' | 'TELEGRAM_PURCHASE' | 'PARTNER_PURCHASE'
    | 'ADJUSTMENT' | 'GIFT' | 'WALLET_REFUND' | 'OPENING';
  delta: bigint; after: bigint; transactionId?: bigint; orderId?: bigint; partnerOrderId?: bigint;
  refundId?: bigint; key: string; actorId?: bigint | null; reason: string; evidence?: string | null;
};

// Invoke after the conditional balance write, inside the SAME transaction. A duplicate
// must abort that write, never return success after incrementing the wallet twice.
export async function postWallet(tx: Tx, p: Posting) {
  if (p.delta === 0n || p.after < 0n || p.after - p.delta < 0n) {
    throw new ConflictException('Biến động ví không hợp lệ.');
  }
  const [saved] = await tx.$queryRaw<{ id: bigint }[]>`
    INSERT INTO wallet_ledger(bot_id, bot_user_id, partner_id, kind, delta_vnd, before_vnd, after_vnd,
      transaction_id, order_id, partner_order_id, refund_id, request_key, actor_id, reason, evidence, created_at)
    SELECT ${p.botId}, ${p.userId ?? null}::bigint, ${p.partnerId ?? null}::bigint, ${p.kind}, ${p.delta},
      ${p.after - p.delta}, ${p.after}, ${p.transactionId ?? null}::bigint, ${p.orderId ?? null}::bigint,
      ${p.partnerOrderId ?? null}::bigint, ${p.refundId ?? null}::bigint, ${p.key}, ${p.actorId ?? null}::bigint,
      ${p.reason}, ${p.evidence ?? null}::text, clock_timestamp() AT TIME ZONE 'UTC'
    WHERE (EXISTS (SELECT FROM bot_users WHERE id = ${p.userId ?? null}::bigint
        AND bot_id = ${p.botId} AND points_balance = ${p.after})
      OR (${p.userId ?? null}::bigint IS NULL AND EXISTS (SELECT FROM partner_accounts
        WHERE id = ${p.partnerId ?? null}::bigint AND bot_id = ${p.botId} AND bot_user_id IS NULL
          AND wallet_balance_vnd = ${p.after})))
    ON CONFLICT DO NOTHING RETURNING id`;
  if (!saved) throw new ConflictException('Giao dịch ví đã được ghi sổ hoặc số dư không khớp.');
  return saved.id;
}

export type WalletPeriod = {
  openingVnd: string; depositsVnd: string; purchasesVnd: string; increasesVnd: string; decreasesVnd: string;
  refundsVnd: string; closingVnd: string; actualVnd: string; unverifiedCount: string; mismatchCount: string;
};

// The linked partner and Telegram profile are one wallet. Compare the current
// balance to the latest entry, and the close to entries strictly before cutoff.
export async function walletPeriod(tx: Tx, botId: bigint, end: Date) {
  const start = new Date(+end - 86400000);
  const [amounts] = await tx.$queryRaw<WalletPeriod[]>`
    WITH entries AS (
      SELECT *, coalesce(bot_user_id, -partner_id) AS wallet,
        lag(after_vnd) OVER (PARTITION BY coalesce(bot_user_id, -partner_id) ORDER BY id) AS prior
      FROM wallet_ledger WHERE bot_id = ${botId}
    ), owners AS (
      SELECT id AS wallet, points_balance AS balance FROM bot_users WHERE bot_id = ${botId}
      UNION ALL SELECT -id, wallet_balance_vnd FROM partner_accounts WHERE bot_id = ${botId} AND bot_user_id IS NULL
    ), chains AS (
      SELECT wallet, sum(delta_vnd) AS posted,
        bool_or(prior IS NOT NULL AND prior <> before_vnd) AS broken,
        max(before_vnd) FILTER (WHERE prior IS NULL) AS initial
      FROM entries GROUP BY wallet
    ), verified AS (
      SELECT wallet_id AS wallet, amount_vnd AS opening, effective_at
      FROM wallet_openings WHERE bot_id = ${botId}
    ), controls AS (
      SELECT coalesce(sum(balance),0)::text AS actual,
        count(*) FILTER (WHERE opening IS NULL AND (initial > 0 OR (initial IS NULL AND balance <> 0)))::text AS unverified,
        count(*) FILTER (WHERE broken OR balance IS NULL OR balance < 0 OR initial <> opening OR
          balance <> coalesce(posted,0) + coalesce(opening,initial,0))::text AS mismatches
      FROM owners FULL JOIN chains USING(wallet) FULL JOIN verified USING(wallet)
    ), rows AS (
      SELECT kind, delta_vnd, created_at >= ${start.toISOString()}::timestamp AS today FROM entries WHERE created_at < ${end.toISOString()}::timestamp
      UNION ALL SELECT 'OPENING', opening, false FROM verified WHERE effective_at < ${end.toISOString()}::timestamp
    )
    SELECT coalesce(sum(delta_vnd) FILTER (WHERE NOT today),0)::text AS "openingVnd",
      coalesce(sum(delta_vnd) FILTER (WHERE today AND kind IN ('BANK_DEPOSIT','MANUAL_DEPOSIT','BINANCE_DEPOSIT')),0)::text AS "depositsVnd",
      coalesce(-sum(delta_vnd) FILTER (WHERE today AND kind IN ('TELEGRAM_PURCHASE','PARTNER_PURCHASE')),0)::text AS "purchasesVnd",
      coalesce(sum(delta_vnd) FILTER (WHERE today AND kind IN ('ADJUSTMENT','GIFT','OPENING') AND delta_vnd > 0),0)::text AS "increasesVnd",
      coalesce(-sum(delta_vnd) FILTER (WHERE today AND kind = 'ADJUSTMENT' AND delta_vnd < 0),0)::text AS "decreasesVnd",
      coalesce(sum(delta_vnd) FILTER (WHERE today AND kind = 'WALLET_REFUND'),0)::text AS "refundsVnd",
      coalesce(sum(delta_vnd),0)::text AS "closingVnd", (SELECT actual FROM controls) AS "actualVnd",
      (SELECT unverified FROM controls) AS "unverifiedCount", (SELECT mismatches FROM controls) AS "mismatchCount"
    FROM rows`;
  return amounts;
}
