import { Prisma } from '@prisma/client';
import { aliasKey, evidenceKey, reportsKey, reviewKey } from './bank-reconciliation';
import { domesticProviders } from './payment-settings';

// Only ordinary, settled history can age out. Incoming exceptions may still
// need original bank evidence, including a surplus or a second transfer.
export const openReceiptStatuses = ['UNMATCHED', 'LATE_EXPIRED', 'OVERPAID', 'DUPLICATE'] as const;

// ACB statements can contain only a date. Include today and the preceding
// fourteen banking days, starting at midnight in Vietnam (UTC+7).
export function historyStart(now = Date.now()) {
  const day = 86_400_000;
  const offset = 7 * 3_600_000;
  return new Date((Math.floor((now + offset) / day) - 14) * day - offset);
}

export async function pruneHistoryBatch(tx: Prisma.TransactionClient, cutoff: Date, after: bigint) {
  // Lock parents before checking foreign keys in a fresh READ COMMITTED snapshot.
  // Deleting an allocated transaction would cascade into the order or wallet.
  const rows = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM payment_transactions
    WHERE id > ${after} AND occurred_at < (${cutoff}::timestamptz AT TIME ZONE 'UTC')
      AND provider::text IN (${Prisma.join(domesticProviders)})
      AND NOT (direction = 'IN' AND match_status::text IN (${Prisma.join(openReceiptStatuses)}))
      AND NOT (raw_payload_json ?| ARRAY[${reviewKey}, ${evidenceKey}, ${reportsKey}]::text[])
    ORDER BY id LIMIT 500 FOR UPDATE SKIP LOCKED
  `;
  if (!rows.length) return null;
  const ids = Prisma.join(rows.map(row => row.id));
  await tx.$executeRaw`
    DELETE FROM payment_transactions p
    WHERE p.id IN (${ids}) AND p.match_status NOT IN ('MATCHED', 'PARTIAL', 'OVERPAID')
      AND NOT EXISTS (SELECT 1 FROM payment_allocations WHERE transaction_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM wallet_deposits WHERE transaction_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM refunds WHERE transaction_id = p.id)
  `;
  // Keep only the receipt and reference aliases needed to prevent double credits.
  await tx.$executeRaw`
    UPDATE payment_transactions SET transfer_content = '',
      raw_payload_json = jsonb_strip_nulls(jsonb_build_object(
        'referenceCode', raw_payload_json->'referenceCode',
        'referenceNumber', raw_payload_json->'referenceNumber',
        ${aliasKey}::text, raw_payload_json->${aliasKey}::text
      ))
    WHERE id IN (${ids}) AND NOT (raw_payload_json ?| ARRAY[${reviewKey}, ${evidenceKey}, ${reportsKey}]::text[])
      AND (transfer_content <> '' OR
      raw_payload_json - ARRAY['referenceCode', 'referenceNumber', ${aliasKey}]::text[] <> '{}'::jsonb)
  `;
  return rows.at(-1)!.id;
}
