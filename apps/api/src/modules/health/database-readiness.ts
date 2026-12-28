import type { Prisma } from '@prisma/client';

// Prisma schema alone cannot install stock triggers or referral checks. Probe
// the same search path as the application, without reading any customer rows.
export async function databaseReady(db: Pick<Prisma.TransactionClient, '$queryRaw'>, requireClosures = false,
  requireRuntimeRole = false) {
  const [row] = await db.$queryRaw<{ ready: boolean }[]>`
    SELECT NOT pg_is_in_recovery()
      AND current_setting('transaction_read_only') = 'off'
      AND current_setting('session_replication_role') <> 'replica'
      AND (NOT ${requireRuntimeRole} OR (
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND NOT
          (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
        AND NOT has_schema_privilege(current_user, 'public', 'CREATE')
        AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relowner = current_user::regrole)
        AND NOT EXISTS (SELECT 1 FROM (VALUES ('reconciliation_closures'), ('audit_logs'), ('refunds'), ('wallet_ledger'), ('refund_settlements'), ('usdt_refund_events')) AS evidence(tbl)
          WHERE NOT has_table_privilege(current_user, tbl, 'INSERT')
             OR NOT has_table_privilege(current_user, tbl, 'SELECT')
             OR has_table_privilege(current_user, tbl, 'DELETE,TRUNCATE,UPDATE'))
        AND has_table_privilege(current_user, 'wallet_openings', 'SELECT')
        AND NOT has_table_privilege(current_user, 'wallet_openings', 'INSERT,UPDATE,DELETE,TRUNCATE')
        AND NOT has_column_privilege(current_user, 'refunds', 'amount_vnd', 'UPDATE')
        AND NOT EXISTS (SELECT 1 FROM (VALUES ('status'), ('approved_by_id'), ('bank_ref_code'), ('updated_at')) AS fields(col)
          WHERE NOT has_column_privilege(current_user, 'refunds', col, 'UPDATE'))
      ))
      AND (NOT ${requireClosures} OR (SELECT count(*) FROM pg_trigger
        WHERE tgrelid = to_regclass('reconciliation_closures')
          AND tgfoid = to_regprocedure('reject_reconciliation_change()')
          AND tgenabled IN ('O','A') AND (
            (tgname = 'trg_reconciliation_immutable' AND tgtype = 27)
            OR (tgname = 'trg_reconciliation_no_truncate' AND tgtype = 34)
          )) = 2)
      AND NOT EXISTS (
        SELECT 1 FROM (VALUES
          ('trg_sync_product_account_counters', 'sync_product_account_counters()', 17),
          ('trg_sync_account_insert_batch', 'sync_product_account_batch()', 4),
          ('trg_sync_account_delete_batch', 'sync_product_account_batch()', 8),
          ('trg_guard_supplier_credentials', 'guard_supplier_credentials()', 19),
          ('trg_guard_supplier_insert_batch', 'guard_supplier_insert_batch()', 4)
        ) AS required(name, fn, trigger_type)
        WHERE NOT EXISTS (
          SELECT 1 FROM pg_trigger t WHERE t.tgrelid = to_regclass('product_accounts')
            AND t.tgname = required.name AND t.tgfoid = to_regprocedure(required.fn)
            AND t.tgtype = required.trigger_type AND t.tgenabled IN ('O', 'A')
        )
      )
      AND (SELECT count(*) FROM pg_constraint
        WHERE contype = 'c' AND convalidated AND (
          (conrelid = to_regclass('bots') AND conname = 'bots_valid_reward_quantity')
          OR (conrelid = to_regclass('referrals') AND conname = 'referrals_valid_reward')
        )) = 2
      AND (SELECT count(*) FROM pg_attribute
        WHERE attrelid = to_regclass('notification_recipients') AND NOT attisdropped
          AND attname IN ('include_form_answer', 'new_orders', 'deposits', 'financial_alerts')
          AND atttypid = 'boolean'::regtype AND attnotnull) = 4
      AND (SELECT count(*) FROM pg_trigger WHERE tgfoid = to_regprocedure('reject_wallet_evidence_change()')
        AND tgenabled IN ('O','A') AND tgtype = 58 AND
        ((tgrelid = to_regclass('wallet_ledger') AND tgname = 'wallet_ledger_immutable') OR
         (tgrelid = to_regclass('refund_settlements') AND tgname = 'refund_settlements_immutable') OR
         (tgrelid = to_regclass('usdt_refund_events') AND tgname = 'usdt_refund_immutable') OR
         (tgrelid = to_regclass('wallet_openings') AND tgname = 'wallet_openings_immutable'))) = 4 AS ready
  `;
  return row?.ready === true;
}
