import { Prisma } from '@prisma/client';
import { productNoticeJobs } from './community';

// The product row lock serializes inserts, so outbox IDs order batches even when
// transactions start in a different order. Include leased and delayed jobs in
// the window before applying the due-time filter and the worker's page limit.
export async function dueProductNoticeIds(
  db: Prisma.TransactionClient, now: Date, limit: number, botId?: bigint,
  busyProducts: string[] = [],
) {
  // Take one due job per product before taking a second from any product.
  // Product IDs are globally unique. Skip streams still running on this worker.
  const rows = await db.$queryRaw<{ id: bigint }[]>`
    WITH active AS (
      SELECT id, lane, next_run_at, payload_json->>'productId' AS product_id, payload_json->>'batchId' AS batch,
        FIRST_VALUE(payload_json->>'batchId') OVER (
          PARTITION BY bot_id, payload_json->>'productId' ORDER BY id
        ) AS head
      FROM job_outbox
      WHERE status IN ('PENDING', 'PROCESSING') AND job_type IN (${Prisma.join(productNoticeJobs)})
        ${botId === undefined ? Prisma.empty : Prisma.sql`AND bot_id = ${botId}`}
        ${busyProducts.length ? Prisma.sql`AND payload_json->>'productId' NOT IN (${Prisma.join(busyProducts)})` : Prisma.empty}
    )
    SELECT id FROM active
    WHERE batch IS NOT DISTINCT FROM head AND next_run_at <= ${now}::timestamptz AT TIME ZONE 'UTC'
    ORDER BY ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY lane, id), lane, id
    LIMIT ${limit}`;
  return rows.map(row => row.id);
}

export interface ProductNoticeStatus {
  batchId: string;
  kind: string;
  createdAt: Date;
  total: number;
  sent: number;
  skipped: number;
  failed: number;
  retrying: number;
  nextRetryAt: Date | null;
  pending: number;
  waiting: boolean;
  reason: string | null;
}

export function recentProductNotices(db: Prisma.TransactionClient, botId: bigint, productId: bigint) {
  return db.$queryRaw<ProductNoticeStatus[]>`
    WITH batches AS (
    SELECT payload_json->>'batchId' AS "batchId", MAX(payload_json->>'noticeType') AS kind, MIN(id) AS first_id,
      MIN(created_at) AS "createdAt", COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status = 'DONE' AND last_error IS NULL AND payload_json->>'skipped' IS NULL)::int AS sent,
      COUNT(*) FILTER (WHERE status = 'DONE' AND (last_error IS NOT NULL OR payload_json->>'skipped' IS NOT NULL))::int AS skipped,
      COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
      COUNT(*) FILTER (WHERE status = 'PENDING' AND attempts > 0)::int AS retrying,
      MIN(next_run_at) FILTER (WHERE status = 'PENDING' AND attempts > 0) AS "nextRetryAt",
      COUNT(*) FILTER (WHERE status IN ('PENDING','PROCESSING'))::int AS pending,
      COALESCE(MAX(last_error) FILTER (WHERE status = 'FAILED'),
               MAX(last_error) FILTER (WHERE status = 'PENDING'),
               MAX(COALESCE(payload_json->>'skipped', last_error)) FILTER (WHERE status = 'DONE')) AS reason
    FROM job_outbox
    WHERE bot_id = ${botId} AND job_type IN (${Prisma.join(productNoticeJobs)})
      AND payload_json->>'productId' = ${String(productId)} AND payload_json->>'batchId' IS NOT NULL
    GROUP BY payload_json->>'batchId'
    )
    SELECT "batchId", kind, "createdAt", total, sent, skipped, failed, retrying, "nextRetryAt", pending, reason,
      pending > 0 AND first_id > MIN(first_id) FILTER (WHERE pending > 0) OVER () AS waiting
    FROM batches ORDER BY first_id DESC LIMIT 5`;
}
