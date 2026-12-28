-- Read-only triage, not a financial close. Run with psql -X -v ON_ERROR_STOP=1.
-- Exposes counts only. Check data freshness on replicas before acting.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';
SET LOCAL TIME ZONE 'UTC';
WITH stock AS (
  SELECT product_id,
    count(*) FILTER (WHERE status = 'AVAILABLE') AS available,
    count(*) FILTER (WHERE status = 'RESERVED') AS reserved,
    count(*) FILTER (WHERE status = 'SOLD') AS sold,
    count(*) FILTER (WHERE status = 'WARRANTY_REPLACED') AS swapped,
    count(*) FILTER (WHERE status = 'DEFECTIVE') AS defective
  FROM product_accounts GROUP BY product_id
), applied AS (
  SELECT transaction_id, sum(allocated_vnd) AS amount
  FROM payment_allocations GROUP BY transaction_id
), refunded AS (
  SELECT transaction_id, sum(amount_vnd) AS amount FROM refunds
  WHERE transaction_id IS NOT NULL AND status <> 'REJECTED' GROUP BY transaction_id
)
SELECT 'stock_counter_drift' AS metric, count(*) AS affected
FROM products p LEFT JOIN stock s ON s.product_id = p.id
WHERE (p.available_count, p.reserved_count, p.sold_count, p.warranty_replaced_count, p.defective_count)
   <> (coalesce(s.available,0), coalesce(s.reserved,0), coalesce(s.sold,0), coalesce(s.swapped,0), coalesce(s.defective,0))
UNION ALL
SELECT 'reservation_without_live_order', count(*) FROM product_accounts a LEFT JOIN orders o ON o.id = a.order_id
WHERE a.status = 'RESERVED' AND (o.id IS NULL OR o.status <> 'PENDING_PAYMENT'
  OR o.product_id <> a.product_id OR o.bot_id <> a.bot_id OR o.reserved_until IS NULL
  OR o.reserved_until < now() - interval '2 minutes')
UNION ALL
SELECT 'receipt_overallocated', count(*) FROM payment_transactions t JOIN applied a ON a.transaction_id = t.id
WHERE a.amount > t.amount_vnd OR a.amount < 0
UNION ALL
SELECT 'receipt_overrefunded', count(*) FROM payment_transactions t JOIN refunded r ON r.transaction_id = t.id
WHERE r.amount > t.amount_vnd
UNION ALL
SELECT 'invalid_refund_part', count(*) FROM (
  SELECT transaction_id, order_id, sum(amount_vnd) amount, count(*) parts FROM refunds
  WHERE refund_method = 'BANK' AND status <> 'REJECTED' GROUP BY transaction_id, order_id
) r LEFT JOIN payment_transactions t ON t.id = r.transaction_id
LEFT JOIN applied a ON a.transaction_id = r.transaction_id
LEFT JOIN (SELECT transaction_id, order_id, sum(allocated_vnd) amount
  FROM payment_allocations GROUP BY transaction_id, order_id) o
  ON o.transaction_id = r.transaction_id AND o.order_id = r.order_id
WHERE t.id IS NULL OR r.parts <> 1 OR r.amount <= 0 OR r.amount IS DISTINCT FROM
  CASE WHEN r.order_id IS NULL THEN t.amount_vnd - coalesce(a.amount,0) ELSE o.amount END
UNION ALL
SELECT 'missing_refund_proof', count(*) FROM refunds
WHERE refund_method = 'BANK' AND status = 'COMPLETED' AND
  (approved_by_id IS NULL OR approved_by_id = requested_by_id OR
   coalesce(bank_ref_code,'') !~ '^[A-Za-z0-9._/-]{3,100}$' OR bank_ref_code !~ '[A-Za-z1-9]' OR
   upper(bank_ref_code) IN ('NULL','NONE','NA','N/A','UNDEFINED','UNKNOWN'))
UNION ALL
SELECT 'wallet_receipt_conflict', count(*) FROM wallet_deposits d
JOIN payment_transactions t ON t.id = d.transaction_id JOIN bot_users u ON u.id = d.bot_user_id
LEFT JOIN applied a ON a.transaction_id = t.id LEFT JOIN refunded r ON r.transaction_id = t.id
WHERE u.bot_id <> t.bot_id OR t.amount_vnd <> d.amount_vnd OR t.direction <> 'IN'
   OR coalesce(a.amount,0) > 0 OR coalesce(r.amount,0) > 0
UNION ALL
SELECT 'credit_wrong_bot', count(*) FROM payment_allocations a
JOIN payment_transactions t ON t.id = a.transaction_id JOIN orders o ON o.id = a.order_id
WHERE t.bot_id <> o.bot_id
UNION ALL
SELECT 'negative_customer_wallet', count(*) FROM bot_users WHERE points_balance < 0
UNION ALL
SELECT 'negative_partner_wallet', count(*) FROM partner_accounts WHERE wallet_balance_vnd < 0
UNION ALL
SELECT 'supplier_review', count(*) FROM supplier_purchases WHERE status = 'REVIEW'
UNION ALL
SELECT 'supplier_request_over_5m', count(*) FROM supplier_purchases
WHERE status = 'QUEUED' AND requested_at < now() - interval '5 minutes'
UNION ALL
SELECT 'paid_over_15m', count(*) FROM orders WHERE status = 'PAID' AND paid_at < now() - interval '15 minutes'
UNION ALL
SELECT 'expired_job_lease', count(*) FROM job_outbox
WHERE status = 'PROCESSING' AND next_run_at < now() - interval '1 minute'
UNION ALL
SELECT 'failed_delivery', count(*) FROM job_outbox
WHERE status = 'FAILED' AND job_type IN ('DELIVER_ORDER','DELIVER_SUPPLIER_ORDER','DELIVER_WARRANTY_SWAP')
ORDER BY 1;
COMMIT;
