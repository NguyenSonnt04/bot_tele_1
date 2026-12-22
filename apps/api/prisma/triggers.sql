-- Partial index for ultra-fast SKIP LOCKED available account allocation
CREATE INDEX IF NOT EXISTS idx_accounts_available_pick
  ON product_accounts (product_id, id)
  WHERE status = 'AVAILABLE';

-- statement-breakpoint
-- Atomic stock counter trigger: keeps products.available_count / reserved_count / sold_count / warranty_replaced_count / defective_count
-- always synchronized with product_accounts rows.
CREATE OR REPLACE FUNCTION sync_product_account_counters()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE products
    SET
      available_count         = available_count         + CASE WHEN NEW.status = 'AVAILABLE' THEN 1 ELSE 0 END,
      reserved_count          = reserved_count          + CASE WHEN NEW.status = 'RESERVED' THEN 1 ELSE 0 END,
      sold_count              = sold_count              + CASE WHEN NEW.status = 'SOLD' THEN 1 ELSE 0 END,
      warranty_replaced_count = warranty_replaced_count + CASE WHEN NEW.status = 'WARRANTY_REPLACED' THEN 1 ELSE 0 END,
      defective_count         = defective_count         + CASE WHEN NEW.status = 'DEFECTIVE' THEN 1 ELSE 0 END
    WHERE id = NEW.product_id;
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    UPDATE products
    SET
      available_count         = GREATEST(0, available_count         - CASE WHEN OLD.status = 'AVAILABLE' THEN 1 ELSE 0 END),
      reserved_count          = GREATEST(0, reserved_count          - CASE WHEN OLD.status = 'RESERVED' THEN 1 ELSE 0 END),
      sold_count              = GREATEST(0, sold_count              - CASE WHEN OLD.status = 'SOLD' THEN 1 ELSE 0 END),
      warranty_replaced_count = GREATEST(0, warranty_replaced_count - CASE WHEN OLD.status = 'WARRANTY_REPLACED' THEN 1 ELSE 0 END),
      defective_count         = GREATEST(0, defective_count         - CASE WHEN OLD.status = 'DEFECTIVE' THEN 1 ELSE 0 END)
    WHERE id = OLD.product_id;
    RETURN OLD;

  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.product_id IS DISTINCT FROM OLD.product_id THEN
      UPDATE products
      SET
        available_count         = GREATEST(0, available_count         - CASE WHEN OLD.status = 'AVAILABLE' THEN 1 ELSE 0 END),
        reserved_count          = GREATEST(0, reserved_count          - CASE WHEN OLD.status = 'RESERVED' THEN 1 ELSE 0 END),
        sold_count              = GREATEST(0, sold_count              - CASE WHEN OLD.status = 'SOLD' THEN 1 ELSE 0 END),
        warranty_replaced_count = GREATEST(0, warranty_replaced_count - CASE WHEN OLD.status = 'WARRANTY_REPLACED' THEN 1 ELSE 0 END),
        defective_count         = GREATEST(0, defective_count         - CASE WHEN OLD.status = 'DEFECTIVE' THEN 1 ELSE 0 END)
      WHERE id = OLD.product_id;

      UPDATE products
      SET
        available_count         = available_count         + CASE WHEN NEW.status = 'AVAILABLE' THEN 1 ELSE 0 END,
        reserved_count          = reserved_count          + CASE WHEN NEW.status = 'RESERVED' THEN 1 ELSE 0 END,
        sold_count              = sold_count              + CASE WHEN NEW.status = 'SOLD' THEN 1 ELSE 0 END,
        warranty_replaced_count = warranty_replaced_count + CASE WHEN NEW.status = 'WARRANTY_REPLACED' THEN 1 ELSE 0 END,
        defective_count         = defective_count         + CASE WHEN NEW.status = 'DEFECTIVE' THEN 1 ELSE 0 END
      WHERE id = NEW.product_id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- statement-breakpoint
-- One update per affected product, even for a 10,000-row import or removal.
-- Both transition tables use the same name. Apply deltas in stable lock order.
CREATE OR REPLACE FUNCTION sync_product_account_batch()
RETURNS TRIGGER AS $$
DECLARE
  counts record;
  delta integer := CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE -1 END;
BEGIN
  FOR counts IN
    SELECT product_id,
      count(*) FILTER (WHERE status = 'AVAILABLE') AS available,
      count(*) FILTER (WHERE status = 'RESERVED') AS reserved,
      count(*) FILTER (WHERE status = 'SOLD') AS sold,
      count(*) FILTER (WHERE status = 'WARRANTY_REPLACED') AS replaced,
      count(*) FILTER (WHERE status = 'DEFECTIVE') AS defective
    FROM changed_accounts GROUP BY product_id ORDER BY product_id
  LOOP
    UPDATE products SET
      available_count = GREATEST(0, available_count + delta * counts.available),
      reserved_count = GREATEST(0, reserved_count + delta * counts.reserved),
      sold_count = GREATEST(0, sold_count + delta * counts.sold),
      warranty_replaced_count = GREATEST(0, warranty_replaced_count + delta * counts.replaced),
      defective_count = GREATEST(0, defective_count + delta * counts.defective)
    WHERE id = counts.product_id;
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- statement-breakpoint
CREATE OR REPLACE TRIGGER trg_sync_product_account_counters
AFTER UPDATE ON product_accounts
FOR EACH ROW EXECUTE FUNCTION sync_product_account_counters();

-- statement-breakpoint
CREATE OR REPLACE TRIGGER trg_sync_account_insert_batch
AFTER INSERT ON product_accounts REFERENCING NEW TABLE AS changed_accounts
FOR EACH STATEMENT EXECUTE FUNCTION sync_product_account_batch();

-- statement-breakpoint
CREATE OR REPLACE TRIGGER trg_sync_account_delete_batch
AFTER DELETE ON product_accounts REFERENCING OLD TABLE AS changed_accounts
FOR EACH STATEMENT EXECUTE FUNCTION sync_product_account_batch();
