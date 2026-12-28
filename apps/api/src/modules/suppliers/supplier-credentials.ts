import { Prisma } from '@prisma/client';
import type { CryptoService } from '../../common/crypto/crypto.service';

export const DUPLICATE_SUPPLIER_ITEMS = 'Phát hiện tài khoản trùng. Đã giữ toàn bộ lô, cần đổi hàng hoặc hoàn tiền.';

export function supplierCredentialHash(crypto: CryptoService, item: string) {
  return crypto.hashCredential(item.trim().split(/\r?\n/, 1)[0]);
}

// Shared content lives on Product. A previously issued ProductAccount remains
// private even if its catalog entry has since switched to INFINITE.
export const privateInventory: Prisma.ProductAccountWhereInput = {
  OR: [{ product: { stockMode: { not: 'INFINITE' } } }, { status: { not: 'AVAILABLE' } }, { soldAt: { not: null } }],
};

// The SQL trigger uses the same, bounded set of advisory locks. Take them in a
// stable order before reading inventory so overlapping batches cannot race.
export async function lockCredentialHashes(tx: Prisma.TransactionClient, hashes: string[]) {
  if (!hashes.length) return;
  await lockBuckets(tx, Prisma.sql`SELECT unnest(${hashes}::text[])`);
}

async function lockBuckets(tx: Prisma.TransactionClient, source: Prisma.Sql) {
  await tx.$queryRaw`
    SELECT 1::int AS locked FROM (
      SELECT pg_advisory_xact_lock(713029, bucket)
      FROM (
        SELECT DISTINCT hashtext(h) & 511 AS bucket
        FROM (${source}) AS u(h)
        ORDER BY bucket
      ) buckets
    ) locks
  `;
}

// Caller holds the product lock. A mode change does not fire the account
// triggers. Lock the same buckets as imports and check in a fresh statement
// so a concurrent switch or purchase committed while waiting is visible.
export async function hasConflictingSharedStock(tx: Prisma.TransactionClient, productId: bigint) {
  await lockBuckets(tx, Prisma.sql`
    SELECT credential_hash::text FROM product_accounts
    WHERE product_id = ${productId} AND status = 'AVAILABLE' AND sold_at IS NULL
  `);
  const [conflict] = await tx.$queryRaw<{ found: number }[]>`
    SELECT 1 AS found FROM product_accounts incoming
    JOIN product_accounts other ON other.credential_hash = incoming.credential_hash AND other.id <> incoming.id
    JOIN products p ON p.id = other.product_id
    WHERE incoming.product_id = ${productId} AND incoming.status = 'AVAILABLE' AND incoming.sold_at IS NULL
      AND (other.product_id = ${productId} OR p.stock_mode <> 'INFINITE' OR other.status <> 'AVAILABLE' OR other.sold_at IS NOT NULL)
    LIMIT 1
  `;
  return Boolean(conflict);
}

export async function conflictsWithInventory(
  db: Pick<Prisma.TransactionClient, 'productAccount'>, hashes: string[], excludeIds: bigint[] = [],
) {
  if (new Set(hashes).size !== hashes.length) return true;
  return Boolean(await db.productAccount.findFirst({
    where: {
      credentialHash: { in: hashes },
      ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
      ...privateInventory,
    },
    select: { id: true },
  }));
}

export async function safeSupplierDelivery(
  db: Pick<Prisma.TransactionClient, 'productAccount'>, orderId: bigint, quantity: number,
) {
  const rows = await db.productAccount.findMany({
    where: { orderId, status: 'SOLD' }, select: { id: true, credentialHash: true },
  });
  return rows.length === quantity && !await conflictsWithInventory(
    db, rows.map(row => row.credentialHash), rows.map(row => row.id),
  );
}

/** Save a whole verified batch or none. No paid goods are released by this function. */
export async function saveSupplierItems(
  tx: Prisma.TransactionClient, crypto: CryptoService,
  order: { id: bigint; productId: bigint; botId: bigint; quantity: number }, items: string[],
) {
  if (items.length !== order.quantity || items.some(item => !item.trim() || item.length > 8000)) return false;
  // The first line identifies the login. RoboticVN appends variable delivery
  // notes on subsequent lines. Keep the full content encrypted for delivery.
  const hashes = items.map(item => supplierCredentialHash(crypto, item));
  await lockCredentialHashes(tx, hashes);
  if (await conflictsWithInventory(tx, hashes)) return false;
  const legacy = items.filter(item => item.trim().includes('\n')).map(item => crypto.hashCredential(item));
  if (legacy.length && await conflictsWithInventory(tx, legacy)) return false;
  const soldAt = new Date();
  await tx.$executeRaw`SAVEPOINT supplier_batch`;
  try {
    await tx.productAccount.createMany({ data: items.map((item, index) => ({
      botId: order.botId, productId: order.productId, orderId: order.id, status: 'SOLD', soldAt,
      credentialEncrypted: crypto.encrypt(item), credentialHash: hashes[index], searchHint: 'Hàng API',
    })) });
    await tx.$executeRaw`RELEASE SAVEPOINT supplier_batch`;
    return true;
  } catch (error) {
    // The database trigger is the final race-safe guard. Convert its duplicate
    // signal into the same review path used by the preflight check.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT supplier_batch`;
    await tx.$executeRaw`RELEASE SAVEPOINT supplier_batch`;
    return false;
  }
}
