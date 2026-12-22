import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { config } from 'dotenv';
import { afterAll, expect, it } from 'vitest';
import { historyStart, pruneHistoryBatch } from '../modules/payments/payment-history';
import { evidenceKey, reportsKey, reviewKey } from '../modules/payments/bank-reconciliation';

config({ path: resolve(__dirname, '../../../../.env') });
const db = new PrismaClient();
afterAll(() => db.$disconnect());

it('expires only old bank statements and preserves order, refund and wallet receipts', async () => {
  const cutoff = historyStart(Date.parse('2026-12-20T17:00:00Z'));
  expect(cutoff.toISOString()).toBe('2026-12-06T17:00:00.000Z');
  await db.$transaction(async tx => {
    // This transaction can resolve only temporary tables, never application data.
    await tx.$executeRaw`SET LOCAL search_path TO pg_temp`;
    await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh'`;
    await tx.$executeRaw`CREATE TEMP TABLE payment_transactions (
      id bigint PRIMARY KEY, direction text DEFAULT 'OUT', provider text, occurred_at timestamp, match_status text,
      transfer_content text DEFAULT 'private', raw_payload_json jsonb DEFAULT '{"content":"private","referenceCode":"FT123"}'
    ) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE payment_allocations (transaction_id bigint REFERENCES payment_transactions ON DELETE CASCADE) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE wallet_deposits (transaction_id bigint REFERENCES payment_transactions ON DELETE CASCADE) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE refunds (transaction_id bigint REFERENCES payment_transactions ON DELETE SET NULL) ON COMMIT DROP`;
    await tx.$executeRaw`INSERT INTO payment_transactions (id, provider, occurred_at, match_status) VALUES
      (1, 'THUEAPIBANK', '2026-12-06 16:59:59.999', 'UNMATCHED'),
      (2, 'BANK', '2026-12-06 17:00:00', 'UNMATCHED'),
      (3, 'BINANCE', '2026-11-05', 'MATCHED'),
      (4, 'SEPAY', '2026-11-05', 'LATE_EXPIRED'),
      (5, 'THUEAPIBANK', '2026-11-05', 'MATCHED'),
      (6, 'PAY2S', '2026-11-05', 'UNMATCHED'),
      (7, 'BANK', '2026-11-05', 'MATCHED')`;
    await tx.$executeRaw`INSERT INTO payment_transactions (id, provider, direction, occurred_at, match_status) VALUES
      (11, 'BANK', 'IN', '2026-11-05', 'UNMATCHED'), (12, 'BANK', 'IN', '2026-11-05', 'OVERPAID'),
      (13, 'SEPAY', 'IN', '2026-11-05', 'LATE_EXPIRED'), (14, 'PAY2S', 'IN', '2026-11-05', 'DUPLICATE')`;
    await tx.$executeRaw`INSERT INTO payment_allocations VALUES (4)`;
    await tx.$executeRaw`INSERT INTO wallet_deposits VALUES (5)`;
    await tx.$executeRaw`INSERT INTO refunds VALUES (6)`;
    for (const [index, key] of [reviewKey, evidenceKey, reportsKey].entries()) {
      await tx.$executeRaw`INSERT INTO payment_transactions (id, provider, occurred_at, match_status, raw_payload_json)
        VALUES (${8 + index}, 'BANK', '2026-11-05', 'UNMATCHED', jsonb_build_object(${key}::text, true))`;
    }
    expect(await pruneHistoryBatch(tx, cutoff, 0n)).toBe(7n);
    expect(await pruneHistoryBatch(tx, cutoff, 7n)).toBeNull();
    await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
    await pruneHistoryBatch(tx, cutoff, 0n);
    const rows = await tx.$queryRaw<{ id: bigint; memo: string; payload: unknown }[]>`
      SELECT id, transfer_content AS memo, raw_payload_json AS payload FROM payment_transactions ORDER BY id`;
    expect(rows.slice(-4).map(row => [row.id, row.memo])).toEqual([11n, 12n, 13n, 14n].map(id => [id, 'private']));
    expect(rows.slice(-7, -4).map(row => [row.id, row.memo, row.payload])).toEqual([
      [8n, 'private', { [reviewKey]: true }], [9n, 'private', { [evidenceKey]: true }], [10n, 'private', { [reportsKey]: true }],
    ]);
    expect(rows.filter(row => row.id <= 7n).map(row => row.id)).toEqual([2n, 3n, 4n, 5n, 6n, 7n]);
    for (const row of rows.slice(0, 2)) expect(row.memo).toBe('private');
    for (const row of rows.slice(2, 6)) {
      expect(row.memo).toBe('');
      expect(row.payload).toEqual({ referenceCode: 'FT123' });
    }
  });
});
