-- Stop writers before rollback. This restores the old behaviour and leaves every account intact.
BEGIN;
DROP TRIGGER IF EXISTS trg_guard_supplier_insert_batch ON product_accounts;
DROP FUNCTION IF EXISTS guard_supplier_insert_batch();
DROP TRIGGER IF EXISTS trg_guard_supplier_credentials ON product_accounts;
DROP FUNCTION IF EXISTS guard_supplier_credentials();
DROP INDEX IF EXISTS product_accounts_credential_hash_idx;
COMMIT;
