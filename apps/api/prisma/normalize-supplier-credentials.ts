import { Prisma, PrismaClient } from '@prisma/client';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { supplierCredentialHash } from '../src/modules/suppliers/supplier-credentials';

// Supply DATABASE_URL and both application secrets explicitly from the target environment.
// Stop writers before --apply or --restore. No credentials or hashes go to stdout.
const db = new PrismaClient();

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0] ?? '--dry-run';
  if (!process.env.DATABASE_URL || args.length > 1 || !['--dry-run', '--apply', '--restore'].includes(mode)) {
    throw new Error('Invalid environment or mode');
  }
  const crypto = new CryptoService();
  const result = await db.$transaction(async tx => {
    if (mode !== '--dry-run') {
      await tx.$executeRaw`LOCK TABLE products, product_accounts IN SHARE ROW EXCLUSIVE MODE NOWAIT`;
      const active = await tx.$queryRaw`SELECT 1 FROM pg_trigger WHERE tgrelid = 'product_accounts'::regclass
        AND tgname IN ('trg_guard_supplier_credentials', 'trg_guard_supplier_insert_batch')` as unknown[];
      if (active.length) throw new Error('Guards already active');
    }
    await tx.$executeRaw`CREATE TEMP TABLE proposed_hashes (id bigint PRIMARY KEY, value text NOT NULL) ON COMMIT DROP`;
    let after = 0n, scanned = 0, changes = 0;
    for (;;) {
      const rows = await tx.productAccount.findMany({
        // Dormant accounts can become inventory after a catalog mode change.
        // The actual shared content on Product is never read or updated.
        where: { id: { gt: after } },
        orderBy: { id: 'asc' }, take: 500, select: { id: true, credentialEncrypted: true, credentialHash: true },
      });
      if (!rows.length) break;
      const batch = [];
      for (const row of rows) {
        const item = crypto.decrypt(row.credentialEncrypted);
        const legacy = crypto.hashCredential(item);
        const normalized = supplierCredentialHash(crypto, item);
        if (!item.trim() || ![legacy, normalized].includes(row.credentialHash)) throw new Error('Unrecognized login hash');
        const hash = mode === '--restore' ? legacy : normalized;
        if (row.credentialHash !== hash) batch.push(Prisma.sql`(${row.id}, ${hash})`);
      }
      if (batch.length) await tx.$executeRaw`INSERT INTO proposed_hashes VALUES ${Prisma.join(batch)}`;
      after = rows.at(-1)!.id;
      scanned += rows.length;
      changes += batch.length;
    }
    const [conflicts] = await tx.$queryRaw<{ groups: bigint }[]>`
      SELECT count(*) AS groups FROM (
        SELECT coalesce(h.value, a.credential_hash) FROM product_accounts a
        JOIN products p ON p.id = a.product_id LEFT JOIN proposed_hashes h ON h.id = a.id
        WHERE p.stock_mode <> 'INFINITE' OR a.status <> 'AVAILABLE' OR a.sold_at IS NOT NULL GROUP BY 1
        HAVING count(*) > 1 AND bool_or(p.stock_mode = 'SUPPLIER_API')
      ) AS duplicates`;
    if (mode !== '--dry-run' && changes) {
      const updated = await tx.$executeRaw`UPDATE product_accounts a SET credential_hash = h.value
        FROM proposed_hashes h WHERE h.id = a.id`;
      if (updated !== changes) throw new Error('Unexpected row count');
    }
    return { mode, scanned, changes, conflictGroups: String(conflicts.groups) };
  }, { isolationLevel: 'RepeatableRead', timeout: 600_000 });
  console.log(JSON.stringify(result));
}

main().catch(() => {
  console.error('No changes committed. Check database, keys, hashes, active guards, locks and mode.');
  process.exitCode = 1;
}).finally(() => db.$disconnect());
