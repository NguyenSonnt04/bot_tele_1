import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

loadEnv({ path: resolve(__dirname, '../../../.env') });
loadEnv();

const prisma = new PrismaClient();

const STATEMENTS = [
  `CREATE INDEX IF NOT EXISTS idx_accounts_available_pick
     ON product_accounts (product_id, id)
     WHERE status = 'AVAILABLE'`,

  `CREATE OR REPLACE FUNCTION sync_product_account_counters()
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
   $$ LANGUAGE plpgsql`,

  `DROP TRIGGER IF EXISTS trg_sync_product_account_counters ON product_accounts`,

  `CREATE TRIGGER trg_sync_product_account_counters
   AFTER INSERT OR UPDATE OR DELETE ON product_accounts
   FOR EACH ROW
   EXECUTE FUNCTION sync_product_account_counters()`,
];

async function main() {
  const guard = readFileSync(resolve(__dirname, 'guard-supplier-credentials.sql'), 'utf8');
  await prisma.$transaction(guard.split('-- statement-breakpoint').map(sql => prisma.$executeRawUnsafe(sql)));
  for (const sql of STATEMENTS) {
    await prisma.$executeRawUnsafe(sql);
  }
  console.log('Applied partial index and product_accounts counter trigger.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
