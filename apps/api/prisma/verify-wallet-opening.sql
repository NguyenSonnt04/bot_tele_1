-- psql, maintenance role only. Retain two independently signed records outside the DB.
-- Inputs: expected_database, expected_port, expected_directory, bot_id, wallet_id
-- (positive Telegram profile ID or negative standalone partner ID), amount_vnd,
-- effective_at (ISO with offset), owner_id, reviewer_id and evidence (opaque reference).
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL lock_timeout = '5s';
SELECT current_database() = :'expected_database' AND inet_server_port() = :'expected_port'::int
  AND current_setting('data_directory') = :'expected_directory' AS correct_target \gset
\if :correct_target
\else
  ROLLBACK;
  \quit 3
\endif
SELECT pg_advisory_xact_lock(hashtextextended('close/' || :'bot_id'::bigint::text,0));
SELECT id FROM bot_users WHERE bot_id = :'bot_id'::bigint AND id = :'wallet_id'::bigint FOR UPDATE;
SELECT id FROM partner_accounts WHERE bot_id = :'bot_id'::bigint AND id = -:'wallet_id'::bigint
  AND bot_user_id IS NULL FOR UPDATE;
WITH owner AS (
  SELECT points_balance AS balance FROM bot_users WHERE bot_id = :'bot_id'::bigint AND id = :'wallet_id'::bigint
  UNION ALL
  SELECT wallet_balance_vnd FROM partner_accounts WHERE bot_id = :'bot_id'::bigint
    AND id = -:'wallet_id'::bigint AND bot_user_id IS NULL
), entries AS (
  SELECT * FROM wallet_ledger WHERE bot_id = :'bot_id'::bigint
    AND coalesce(bot_user_id,-partner_id) = :'wallet_id'::bigint
), signed AS (
  SELECT a.id, p.role FROM admin_users a JOIN bot_permissions p ON p.admin_user_id = a.id
  WHERE a.is_active AND p.bot_id = :'bot_id'::bigint
)
INSERT INTO wallet_openings(bot_id,wallet_id,amount_vnd,effective_at,evidence,owner_id,reviewer_id)
SELECT :'bot_id'::bigint, :'wallet_id'::bigint, :'amount_vnd'::bigint, :'effective_at'::timestamptz AT TIME ZONE 'UTC',
  :'evidence', :'owner_id'::bigint, :'reviewer_id'::bigint
FROM owner WHERE :'amount_vnd'::bigint = coalesce((SELECT before_vnd FROM entries ORDER BY id LIMIT 1),balance)
  AND balance = :'amount_vnd'::bigint + coalesce((SELECT sum(delta_vnd) FROM entries),0)
  AND NOT EXISTS (SELECT FROM entries WHERE created_at < :'effective_at'::timestamptz)
  AND EXISTS (SELECT FROM signed WHERE id = :'owner_id'::bigint AND role = 'OWNER')
  AND EXISTS (SELECT FROM signed WHERE id = :'reviewer_id'::bigint AND role IN ('OWNER','ACCOUNTANT'))
  AND NOT EXISTS (SELECT FROM reconciliation_closures WHERE bot_id = :'bot_id'::bigint
    AND period_date >= (:'effective_at'::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
RETURNING wallet_id AS verified_wallet_id \gset
COMMIT;
