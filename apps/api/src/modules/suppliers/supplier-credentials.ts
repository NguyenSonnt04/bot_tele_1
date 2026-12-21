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
export async function lockCredentialHashes(tx: Prisma.TransactionClient, hashes: string[], local = false) {
  if (!hashes.length) return;
  const lock = local ? Prisma.sql`pg_advisory_xact_lock_shared` : Prisma.sql`pg_advisory_xact_lock`;
  await tx.$queryRaw`
    SELECT 1::int AS locked FROM (
      SELECT ${lock}(713029, bucket)
      FROM (
        SELECT DISTINCT hashtext(h) & 511 AS bucket
        FROM unnest(${hashes}::text[]) AS u(h)
        ORDER BY bucket
      ) buckets
    ) locks
  `;
}

export async function conflictsWithInventory(
  db: Pick<Prisma.TransactionClient, 'productAccount'>, hashes: string[], excludeIds: bigint[] = [], supplierOnly = false,
) {
  if (!supplierOnly && new Set(hashes).size !== hashes.length) return true;
  return Boolean(await db.productAccount.findFirst({
    where: {
      credentialHash: { in: hashes },
      ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
      ...(supplierOnly ? { product: { stockMode: 'SUPPLIER_API' as const } } : privateInventory),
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
