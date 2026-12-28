import type { Prisma } from '@prisma/client';

type Commerce = {
  receivedUsdt: string; refundedUsdt: string; deliveredVnd: string; partnerVnd: string; supplierCostVnd: string;
  stockIssued: string; unknownCostCount: string; invalidUsdtCount: string; pendingUsdtCount: string;
  salesRefundVnd: string; netSalesVnd: string;
};

// Gross delivered sales (not receipts). The same bank receipt cannot be revenue
// both when credited to a wallet and when the customer spends it.
export async function commerceSummary(tx: Prisma.TransactionClient, botId: bigint, end: Date, blockers: Set<string>) {
  const start = new Date(end.getTime() - 86400000);
  const [summary] = await tx.$queryRaw<Commerce[]>`
    WITH receipts AS (
      SELECT CASE WHEN raw_payload_json->>'verified' = 'true'
        AND raw_payload_json->>'usdtAmount' ~ '^[0-9]{1,24}([.][0-9]{1,18})?$'
        THEN (raw_payload_json->>'usdtAmount')::numeric END amount
      FROM payment_transactions WHERE bot_id = ${botId} AND direction = 'IN' AND provider = 'BINANCE'
        AND occurred_at >= ${start.toISOString()}::timestamp AND occurred_at < ${end.toISOString()}::timestamp AND match_status <> 'DUPLICATE'
    ), sales AS (
      SELECT coalesce(sum(total_vnd),0) gross FROM orders WHERE bot_id = ${botId}
        AND delivered_at >= ${start.toISOString()}::timestamp AND delivered_at < ${end.toISOString()}::timestamp AND payment_method <> 'MANUAL_DEV'
    ), partners AS (
      SELECT coalesce(sum(o.total_vnd),0) gross FROM partner_orders o JOIN partner_accounts p ON p.id=o.partner_id
      WHERE p.bot_id=${botId} AND o.status='COMPLETED' AND o.created_at>=${start.toISOString()}::timestamp AND o.created_at<${end.toISOString()}::timestamp
    ), payouts AS (
      SELECT r.order_id, s.paid_amount_vnd amount, s.paid_at at_utc
      FROM refund_settlements s JOIN refunds r ON r.id=s.refund_id
      WHERE s.bot_id=${botId} AND r.order_id IS NOT NULL
      UNION ALL SELECT order_id,delta_vnd,created_at FROM wallet_ledger
        WHERE bot_id=${botId} AND kind='WALLET_REFUND'
      UNION ALL SELECT order_id,amount_vnd,paid_at FROM usdt_refund_events
        WHERE bot_id=${botId} AND status='COMPLETED'
    ), reversals AS (
      SELECT coalesce(sum(p.amount),0) total FROM payouts p JOIN orders o ON o.id=p.order_id
      WHERE o.bot_id=${botId} AND o.delivered_at IS NOT NULL AND o.payment_method <> 'MANUAL_DEV'
        AND p.at_utc>=${start.toISOString()}::timestamp AND p.at_utc<${end.toISOString()}::timestamp
    ), costs AS (
      SELECT coalesce(sum(s.cost_vnd),0) amount, count(*) FILTER (WHERE cost_vnd IS NULL) missing
      FROM supplier_purchases s JOIN orders o ON o.id=s.order_id WHERE o.bot_id=${botId}
      AND s.requested_at >= ${start.toISOString()}::timestamp AND s.requested_at < ${end.toISOString()}::timestamp AND s.status IN ('ACQUIRED','REVIEW')
    )
    SELECT (SELECT coalesce(sum(amount),0)::text FROM receipts) "receivedUsdt",
      (SELECT coalesce(sum(amount_usdt),0)::text FROM usdt_refund_events WHERE bot_id=${botId}
        AND status='COMPLETED' AND paid_at>=${start.toISOString()}::timestamp AND paid_at<${end.toISOString()}::timestamp) "refundedUsdt",
      (SELECT count(*)::text FROM receipts WHERE amount IS NULL OR amount <= 0) "invalidUsdtCount",
      (SELECT count(*)::text FROM orders o WHERE o.bot_id=${botId} AND o.payment_method='BINANCE_USDT'
        AND o.status='REFUNDED' AND o.paid_at<${end.toISOString()}::timestamp
        AND NOT EXISTS (SELECT 1 FROM usdt_refund_events e WHERE e.bot_id=o.bot_id AND e.order_id=o.id
          AND e.status='COMPLETED')) "pendingUsdtCount",
      reversals.total::text "salesRefundVnd", (sales.gross+partners.gross-reversals.total)::text "netSalesVnd",
      (sales.gross+partners.gross)::text "deliveredVnd", partners.gross::text "partnerVnd",
      costs.amount::text "supplierCostVnd", costs.missing::text "unknownCostCount",
      (SELECT count(*)::text FROM product_accounts WHERE bot_id=${botId}
        AND sold_at >= ${start.toISOString()}::timestamp AND sold_at < ${end.toISOString()}::timestamp) "stockIssued"
    FROM sales, partners, costs, reversals`;
  if (summary.pendingUsdtCount !== '0') blockers.add('Đơn hoàn USDT chưa có chứng từ chi được duyệt.');
  if (summary.invalidUsdtCount !== '0') blockers.add('Có khoản USDT thiếu bằng chứng nhận hợp lệ.');
  if (summary.unknownCostCount !== '0') blockers.add('Cần xác minh chi phí mua hàng từ nhà cung cấp.');
  return summary;
}
