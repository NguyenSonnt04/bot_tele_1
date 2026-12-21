-- No credential, hash or tenant identifiers are printed. Existing rows are left intact.
DO $$
DECLARE duplicate_groups bigint;
BEGIN
  SELECT count(*) INTO duplicate_groups FROM (
    SELECT a.credential_hash FROM product_accounts a JOIN products p ON p.id = a.product_id
    WHERE p.stock_mode <> 'INFINITE' OR a.status <> 'AVAILABLE' OR a.sold_at IS NOT NULL
    GROUP BY a.credential_hash
    HAVING count(*) > 1 AND bool_or(p.stock_mode = 'SUPPLIER_API')
  ) AS conflicts;
  IF duplicate_groups > 0 THEN
    RAISE WARNING 'Found % historical supplier credential conflict groups. Review pending deliveries before enabling workers.', duplicate_groups;
  END IF;
END $$;

-- statement-breakpoint
CREATE INDEX IF NOT EXISTS product_accounts_credential_hash_idx ON product_accounts (credential_hash);

-- statement-breakpoint
CREATE OR REPLACE FUNCTION guard_supplier_credentials()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mode "StockMode";
BEGIN
  SELECT stock_mode INTO mode FROM products WHERE id = NEW.product_id;
  IF mode = 'INFINITE' AND NEW.status = 'AVAILABLE' AND NEW.sold_at IS NULL THEN RETURN NEW; END IF;
  IF mode = 'SUPPLIER_API' THEN
    PERFORM pg_advisory_xact_lock(713029, hashtext(NEW.credential_hash::text) & 511);
  ELSE
    -- Imports of different local products may run together. Supplier writes
    -- must still wait until the corresponding local imports have committed.
    PERFORM pg_advisory_xact_lock_shared(713029, hashtext(NEW.credential_hash::text) & 511);
  END IF;
  IF EXISTS (
    SELECT 1 FROM product_accounts a JOIN products p ON p.id = a.product_id
    WHERE a.credential_hash = NEW.credential_hash AND a.id <> NEW.id
      AND (p.stock_mode <> 'INFINITE' OR a.status <> 'AVAILABLE' OR a.sold_at IS NOT NULL)
      AND (mode = 'SUPPLIER_API' OR p.stock_mode = 'SUPPLIER_API')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Duplicate private supplier credential';
  END IF;
  RETURN NEW;
END $$;

-- statement-breakpoint
CREATE OR REPLACE TRIGGER trg_guard_supplier_credentials
BEFORE UPDATE OF credential_hash, product_id ON product_accounts
FOR EACH ROW EXECUTE FUNCTION guard_supplier_credentials();

-- statement-breakpoint
-- Check an entire INSERT (including duplicates inside the INSERT) in one join.
-- An exception rolls back the statement, including the stock counter updates.
CREATE OR REPLACE FUNCTION guard_supplier_insert_batch()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entry record;
BEGIN
  FOR entry IN
    -- Resolve each product once. A large import can have thousands of
    -- versions of the same product from the stock counter trigger.
    WITH modes AS MATERIALIZED (
      SELECT id, stock_mode FROM products WHERE id IN (SELECT DISTINCT product_id FROM inserted_accounts)
    )
    SELECT hashtext(n.credential_hash::text) & 511 AS bucket,
           bool_or(p.stock_mode = 'SUPPLIER_API') AS exclusive_lock
    FROM inserted_accounts n JOIN modes p ON p.id = n.product_id
    WHERE p.stock_mode <> 'INFINITE' OR n.status <> 'AVAILABLE' OR n.sold_at IS NOT NULL
    GROUP BY 1 ORDER BY 1
  LOOP
    IF entry.exclusive_lock THEN
      PERFORM pg_advisory_xact_lock(713029, entry.bucket);
    ELSE
      PERFORM pg_advisory_xact_lock_shared(713029, entry.bucket);
    END IF;
  END LOOP;
  IF EXISTS (
    WITH matches AS MATERIALIZED (
      SELECT n.product_id AS incoming, a.product_id AS existing,
        n.status <> 'AVAILABLE' OR n.sold_at IS NOT NULL AS incoming_issued,
        a.status <> 'AVAILABLE' OR a.sold_at IS NOT NULL AS existing_issued
      FROM inserted_accounts n JOIN product_accounts a
        ON a.credential_hash = n.credential_hash AND a.id <> n.id
    )
    SELECT 1 FROM matches m JOIN products np ON np.id = m.incoming
    JOIN products p ON p.id = m.existing
    WHERE (np.stock_mode <> 'INFINITE' OR m.incoming_issued)
      AND (p.stock_mode <> 'INFINITE' OR m.existing_issued)
      AND (np.stock_mode = 'SUPPLIER_API' OR p.stock_mode = 'SUPPLIER_API')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Duplicate private supplier credential';
  END IF;
  RETURN NULL;
END $$;

-- statement-breakpoint
CREATE OR REPLACE TRIGGER trg_guard_supplier_insert_batch
AFTER INSERT ON product_accounts REFERENCING NEW TABLE AS inserted_accounts
FOR EACH STATEMENT EXECUTE FUNCTION guard_supplier_insert_batch();
