-- Restore row-level counts without changing inventory or credential protection.
BEGIN;
DROP TRIGGER IF EXISTS trg_sync_account_insert_batch ON product_accounts;
DROP TRIGGER IF EXISTS trg_sync_account_delete_batch ON product_accounts;
CREATE OR REPLACE TRIGGER trg_sync_product_account_counters
AFTER INSERT OR UPDATE OR DELETE ON product_accounts
FOR EACH ROW EXECUTE FUNCTION sync_product_account_counters();
DROP FUNCTION IF EXISTS sync_product_account_batch();
COMMIT;
