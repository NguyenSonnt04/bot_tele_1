-- PostgreSQL. Read-only counters over all bots, no identifiers or raw payloads in output.
-- Run against a verified copy. A positive count needs review, never an automatic debit.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';
SET LOCAL TIME ZONE 'UTC';

WITH edits AS (
  SELECT a.id, a.actor_id, a.bot_id, u.id AS user_id, u.telegram_user_id, a.created_at,
         (a.metadata_redacted->>'pointsBalance')::numeric AS new_value,
         (a.metadata_redacted->>'expectedBalance')::numeric AS old_value
  FROM audit_logs a JOIN bot_users u ON u.id::text = a.target_id AND u.bot_id = a.bot_id
  WHERE a.action = 'BOT_USER_UPDATE' AND a.target_type = 'bot_users'
    AND a.created_at >= now() - interval '30 days'
    AND a.metadata_redacted->>'pointsBalance' ~ '^[0-9]{1,19}$'
    AND a.metadata_redacted->>'expectedBalance' ~ '^[0-9]{1,19}$'
), changes AS (
  SELECT *, lag(created_at) OVER (
    PARTITION BY actor_id, bot_id, user_id, old_value, new_value ORDER BY created_at, id
  ) AS previous_same
  FROM edits WHERE new_value <> old_value
), candidates AS (
  SELECT DISTINCT t.id, d.id AS deposit_id,
    EXISTS (SELECT 1 FROM refunds r WHERE r.transaction_id = t.id AND r.status <> 'REJECTED') AS has_refund
  FROM changes e JOIN payment_transactions t
    ON t.bot_id = e.bot_id AND t.direction = 'IN'
    AND t.provider IN ('BANK','SEPAY','PAY2S','THUEAPIBANK')
    AND t.amount_vnd = e.new_value - e.old_value
    AND t.created_at BETWEEN e.created_at - interval '24 hours' AND e.created_at + interval '24 hours'
  LEFT JOIN wallet_deposits d ON d.transaction_id = t.id
  WHERE (d.bot_user_id = e.user_id OR
    upper(btrim(t.transfer_content)) ~ ('^NAP[[:space:]]*' || e.telegram_user_id::text || '$'))
), claims AS (
  SELECT d.binance_json->>'method' AS method, upper(d.reference) AS ref
  FROM wallet_deposits d
  WHERE d.channel_id IS NULL AND d.reference IS NOT NULL AND d.binance_json IS NOT NULL
  GROUP BY 1,2
  HAVING count(DISTINCT d.bot_user_id) > 1 AND bool_or(d.transaction_id IS NULL)
), last_close AS (
  SELECT bot_id, max(period_date) AS last_day FROM reconciliation_closures GROUP BY bot_id
), recorded AS (
  SELECT c.bot_id, item->>'transactionId' AS receipt_id
  FROM reconciliation_closures c CROSS JOIN LATERAL jsonb_array_elements(c.snapshot->'lines') item
)
SELECT 'manual_and_linked_credit' AS metric, count(*) AS affected FROM candidates WHERE deposit_id IS NOT NULL
UNION ALL
SELECT 'manual_and_refund', count(*) FROM candidates WHERE has_refund
UNION ALL
SELECT 'manual_and_unlinked_memo', count(*) FROM candidates WHERE deposit_id IS NULL AND NOT has_refund
UNION ALL
SELECT 'repeated_balance_edit_1h', count(*) FROM changes WHERE created_at - previous_same <= interval '1 hour'
UNION ALL
SELECT 'binance_multi_user_reference', count(*) FROM claims
UNION ALL
SELECT 'thue_account_field_mismatch', count(*)
FROM payment_transactions t JOIN payment_channels p ON p.id = t.channel_id
WHERE t.provider = 'THUEAPIBANK' AND t.direction = 'IN'
  AND nullif(btrim(t.raw_payload_json->>'accountNumber'), '') IS NOT NULL
  AND upper(btrim(t.raw_payload_json->>'accountNumber')) <> upper(p.account_number)
UNION ALL
SELECT 'order_refund_confirmed_later_day', count(DISTINCT r.id)
FROM refunds r JOIN orders o ON o.id = r.order_id JOIN audit_logs a
  ON a.bot_id = o.bot_id AND a.target_type = 'orders' AND a.target_id = o.id::text
WHERE r.status = 'COMPLETED' AND r.refund_method = 'BANK' AND o.status = 'REFUNDED'
  AND a.action = 'ORDER_RECORD_STATUS' AND a.metadata_redacted->>'status' = 'REFUNDED'
  AND (a.created_at + interval '7 hours')::date < (r.updated_at + interval '7 hours')::date
UNION ALL
SELECT 'receipt_missing_from_closed_days', count(*)
FROM payment_transactions t JOIN last_close c ON c.bot_id = t.bot_id
WHERE t.direction = 'IN' AND t.provider IN ('BANK','SEPAY','PAY2S','THUEAPIBANK')
  AND (t.occurred_at + interval '7 hours')::date <= c.last_day
  AND NOT (t.match_status = 'DUPLICATE' AND
    coalesce(t.raw_payload_json #>> '{__botdeskBankReviewV1,state}', '') = 'DUPLICATE')
  AND NOT EXISTS (SELECT 1 FROM recorded r WHERE r.bot_id = t.bot_id AND r.receipt_id = t.id::text)
UNION ALL
SELECT 'refunded_pool_without_issue', count(*) FROM orders o
WHERE o.status = 'REFUNDED' AND o.paid_at IS NOT NULL
  AND o.product_snapshot_json->>'stockMode' = 'ACCOUNT_POOL'
  AND NOT EXISTS (SELECT 1 FROM product_accounts a WHERE a.order_id = o.id AND a.sold_at IS NOT NULL)
UNION ALL
SELECT 'money_received_in_exception', count(*) FROM orders WHERE status = 'EXCEPTION' AND paid_at IS NOT NULL
UNION ALL
SELECT 'bank_refund_waiting', count(*) FROM refunds
WHERE refund_method = 'BANK' AND status NOT IN ('COMPLETED','REJECTED')
ORDER BY 1;
COMMIT;
