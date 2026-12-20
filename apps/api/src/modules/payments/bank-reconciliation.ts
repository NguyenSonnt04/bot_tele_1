import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentProvider, Prisma } from '@prisma/client';
import { normalizeBankRef, transactionBankRefs } from './bank-reference';

type Account = { bankBin: string; accountNumber: string };
type Movement = {
  provider: PaymentProvider; providerTxId: string; rawPayloadJson: unknown;
  amountVnd: bigint; direction: 'IN' | 'OUT';
};
type Related = Omit<Movement, 'direction'> & { id: bigint; allocated: boolean };

// Never accept server reconciliation metadata from provider input.
const aliasKey = '__botdeskBankRefsV1';
export const pendingTopupKey = '__botdeskPendingTopupV1';
const maxAliases = 32;
const trimChars = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

function storedRefs(row: Omit<Movement, 'direction'>) {
  const metadata = (row.rawPayloadJson as Record<string, unknown> | null)?.[aliasKey];
  const aliases = Array.isArray(metadata) ? metadata.map(value => normalizeBankRef(value)).filter((r): r is string => !!r) : [];
  return [...new Set([...transactionBankRefs(row), ...aliases])];
}

export async function lockBankAccount(tx: Prisma.TransactionClient, account: Account, direction: 'IN' | 'OUT') {
  // Cross-provider aliases may be discovered in stages. Serialize the account before
  // locking individual rows, including when manually reconciling an old transfer.
  const key = `payment_tx:${direction}:${account.bankBin}:${account.accountNumber.toUpperCase()}`;
  await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export async function relatedBankTransfers(
  tx: Prisma.TransactionClient, account: Account, movement: Movement, mode: 'record' | 'manual',
) {
  if (mode === 'record' && [aliasKey, pendingTopupKey].some(key => Object.hasOwn(movement.rawPayloadJson as object, key))) {
    throw new BadRequestException('Dữ liệu đối soát không hợp lệ.');
  }
  const refs = new Set(mode === 'manual' ? storedRefs(movement) : transactionBankRefs(movement));
  const related = new Map<bigint, Related>();
  let queried = 0;
  while (refs.size > queried) {
    if (refs.size > maxAliases) throw new ConflictException('Có quá nhiều mã tham chiếu liên quan. Cần kiểm tra sao kê.');
    const pending = [...refs].slice(queried);
    queried = refs.size;
    const keys = Prisma.sql`ARRAY[${Prisma.join(pending)}]::text[]`;
    const rows = await tx.$queryRaw<Related[]>`
      SELECT pt.id, pt.provider::text AS provider, pt.provider_tx_id AS "providerTxId",
             pt.amount_vnd AS "amountVnd", pt.raw_payload_json AS "rawPayloadJson",
             (pt.match_status = 'MATCHED' OR EXISTS (
               SELECT 1 FROM payment_allocations pa WHERE pa.transaction_id = pt.id AND pa.allocated_vnd > 0
             ) OR EXISTS (SELECT 1 FROM wallet_deposits wd WHERE wd.transaction_id = pt.id)) AS allocated
      FROM payment_transactions pt JOIN payment_channels pc ON pc.id = pt.channel_id
      WHERE pt.direction::text = ${movement.direction}
        AND pc.bank_bin = ${account.bankBin} AND UPPER(pc.account_number) = ${account.accountNumber.toUpperCase()}
        AND (
          (pt.provider::text = ${movement.provider} AND pt.provider_tx_id = ${movement.providerTxId})
          OR (pt.provider::text IN ('BANK', 'THUEAPIBANK')
              AND UPPER(split_part(pt.provider_tx_id, ':', 3)) = ANY(${keys}))
          OR (pt.provider::text IN ('SEPAY', 'PAY2S') AND (
            UPPER(BTRIM(pt.raw_payload_json->>'referenceCode', ${trimChars})) = ANY(${keys})
            OR UPPER(BTRIM(pt.raw_payload_json->>'referenceNumber', ${trimChars})) = ANY(${keys})
          ))
          OR (pt.raw_payload_json->${aliasKey}::text) ?| ${keys}
        )
    `;
    for (const row of rows) {
      const sameId = row.provider === movement.provider && row.providerTxId === movement.providerTxId;
      const aliases = storedRefs(row);
      if (!sameId && !aliases.some(alias => refs.has(alias))) continue;
      if (sameId && row.amountVnd !== movement.amountVnd) {
        throw new ConflictException('Số tiền không khớp giao dịch đã ghi nhận. Cần kiểm tra sao kê.');
      }
      related.set(row.id, row);
      // A bank can reuse references. Never propagate them between different amounts.
      if (row.amountVnd === movement.amountVnd) for (const alias of aliases) refs.add(alias);
    }
  }

  const rows = [...related.values()];
  if (mode === 'record') {
    const ids = rows.filter(row => row.amountVnd === movement.amountVnd && storedRefs(row).length < refs.size).map(row => row.id);
    if (ids.length) {
      // Preserve every original provider field. A retry or a second source can teach
      // us a new alias even when its own duplicate row should not be inserted.
      await tx.$executeRaw`
        UPDATE payment_transactions SET raw_payload_json =
          jsonb_set(raw_payload_json, ARRAY[${aliasKey}]::text[], ${JSON.stringify([...refs].sort())}::jsonb, true)
        WHERE id IN (${Prisma.join(ids)})
      `;
    }
  }
  return rows;
}
