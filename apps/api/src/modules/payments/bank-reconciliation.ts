import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PaymentProvider, Prisma } from '@prisma/client';
import { normalizeBankRef, transactionBankRefs } from './bank-reference';
import { domesticProviders, topupMemos } from './payment-settings';

type Account = { bankBin: string; accountNumber: string };
type Movement = {
  provider: PaymentProvider; providerTxId: string; rawPayloadJson: unknown;
  amountVnd: bigint; direction: 'IN' | 'OUT';
};
type Related = Omit<Movement, 'direction'> & { id: bigint; allocated: boolean };

// Never accept server reconciliation metadata from provider input.
export const aliasKey = '__botdeskBankRefsV1';
export const pendingTopupKey = '__botdeskPendingTopupV1';
export const reviewKey = '__botdeskBankReviewV1';
export const evidenceKey = '__botdeskBankEvidenceV1';
export const reportsKey = '__botdeskBankReportsV1';

// Outgoing UNC references may also contain slashes. Never accept placeholders
// or references made up entirely of separators and zeroes.
export function validRefundReference(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._/-]{3,100}$/.test(value)
    && /[A-Z1-9]/i.test(value) && !!normalizeBankRef(value.replaceAll('/', '-')) && value.toUpperCase() !== 'N/A';
}
const maxAliases = 32;
const trimChars = '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

export function storedRefs(row: Pick<Movement, 'provider' | 'providerTxId' | 'rawPayloadJson'>) {
  const metadata = (row.rawPayloadJson as Record<string, unknown> | null)?.[aliasKey];
  const aliases = Array.isArray(metadata) ? metadata.map(value => normalizeBankRef(value)).filter((r): r is string => !!r) : [];
  return [...new Set([...transactionBankRefs(row), ...aliases])];
}

export type BankReview = {
  sourceMismatch?: boolean;
  unlinkedCredit?: boolean;
  state: 'PENDING' | 'INDEPENDENT' | 'DUPLICATE';
  candidateIds: string[]; reason: string;
  code: string; dayOnly: boolean; hasBankTime: boolean;
};

// Both sides serialize on bot_users before examining the other side. Do not
// lock a receipt here: reconciliation holds the bank account lock first.
export async function assertNoReceiptForAdjustment(
  tx: Prisma.TransactionClient, botId: bigint, userId: bigint, delta: bigint, evidence: string,
) {
  if (delta <= 0n) return;
  const [receipt] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT t.id FROM payment_transactions t
    JOIN bot_users u ON u.id = ${userId} AND u.bot_id = t.bot_id
    LEFT JOIN wallet_deposits d ON d.transaction_id = t.id
    WHERE t.bot_id = ${botId} AND t.direction = 'IN'
      AND t.provider IN ('BANK','SEPAY','PAY2S','THUEAPIBANK')
      AND (
        upper(${evidence}) IN (upper(t.provider_tx_id), upper(split_part(t.provider_tx_id, ':', 3)),
          upper(t.raw_payload_json->>'referenceCode'), upper(t.raw_payload_json->>'referenceNumber'),
          upper(t.raw_payload_json->>'transactionNumber'), 'PAYMENT_TRANSACTIONS/' || t.id)
        OR (t.raw_payload_json->${aliasKey}::text) ? upper(${evidence})
        OR (t.amount_vnd = ${delta} AND t.created_at >= (clock_timestamp() AT TIME ZONE 'UTC') - interval '24 hours'
          AND (d.bot_user_id = u.id OR upper(t.transfer_content) ~
            ('(^|[^A-Z0-9_])NAP[[:space:]]*' || u.telegram_user_id || '([^A-Z0-9_]|$)')))
      ) LIMIT 1`;
  if (receipt) throw new ConflictException('Có biên lai hoặc khoản nạp cùng khách, số tiền và thời gian. Đối chiếu trong Thanh toán trước khi điều chỉnh.');
}

// Unknown historical credits are grounds for a hold only. Never silently
// attach them to a receipt, reverse a balance, or infer two transfers are one.
export async function possibleUnlinkedCredit(
  tx: Prisma.TransactionClient, receipt: Movement & { botId: bigint; createdAt: Date; occurredAt: Date },
  target: { userId: bigint } | { telegramUserId: bigint },
) {
  const { botId, amountVnd } = receipt;
  const [user] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM bot_users WHERE bot_id = ${botId}
      AND ${'userId' in target ? Prisma.sql`id = ${target.userId}` : Prisma.sql`telegram_user_id = ${target.telegramUserId}`}
    FOR UPDATE`;
  if (!user) return false;
  const refs = [...storedRefs(receipt), receipt.providerTxId.toUpperCase()];
  const [candidate] = await tx.$queryRaw<{ found: boolean }[]>`
    SELECT EXISTS(
      SELECT 1 FROM wallet_ledger l WHERE l.bot_id = ${botId} AND l.bot_user_id = ${user.id}
        AND l.kind IN ('ADJUSTMENT','GIFT') AND l.delta_vnd > 0
        AND (upper(l.evidence) = ANY(${refs}::text[]) OR (l.delta_vnd = ${amountVnd} AND
          (l.created_at BETWEEN ${receipt.createdAt}::timestamp - interval '24 hours' AND ${receipt.createdAt}::timestamp + interval '24 hours'
          OR l.created_at BETWEEN ${receipt.occurredAt}::timestamp - interval '24 hours' AND ${receipt.occurredAt}::timestamp + interval '24 hours')))
      UNION ALL SELECT 1 FROM audit_logs a WHERE a.bot_id = ${botId} AND a.action = 'BOT_USER_UPDATE'
        AND a.target_type = 'bot_users' AND a.target_id = ${String(user.id)}
        AND (a.created_at BETWEEN ${receipt.createdAt}::timestamp - interval '24 hours' AND ${receipt.createdAt}::timestamp + interval '24 hours'
          OR a.created_at BETWEEN ${receipt.occurredAt}::timestamp - interval '24 hours' AND ${receipt.occurredAt}::timestamp + interval '24 hours')
        AND CASE WHEN a.metadata_redacted->>'pointsBalance' ~ '^[0-9]{1,19}$'
          AND a.metadata_redacted->>'expectedBalance' ~ '^[0-9]{1,19}$'
          THEN (a.metadata_redacted->>'pointsBalance')::numeric - (a.metadata_redacted->>'expectedBalance')::numeric = ${amountVnd}
          ELSE false END
      UNION ALL SELECT 1 FROM partner_wallet_entries e JOIN partner_accounts p ON p.id = e.partner_id
        WHERE p.bot_id = ${botId} AND p.bot_user_id = ${user.id} AND e.kind = 'TOPUP' AND e.amount_vnd = ${amountVnd}
        AND (e.created_at BETWEEN ${receipt.createdAt}::timestamp - interval '24 hours' AND ${receipt.createdAt}::timestamp + interval '24 hours'
          OR e.created_at BETWEEN ${receipt.occurredAt}::timestamp - interval '24 hours' AND ${receipt.occurredAt}::timestamp + interval '24 hours')
    ) AS found`;
  return candidate.found;
}

export function bankReview(payload: unknown): BankReview | undefined {
  const review = (payload as Record<string, unknown> | null)?.[reviewKey] as BankReview | undefined;
  if (review && ['PENDING', 'INDEPENDENT', 'DUPLICATE'].includes(review.state)
    && Array.isArray(review.candidateIds) && review.candidateIds.every(id => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id))
    && typeof review.reason === 'string' && typeof review.code === 'string') return review;
}

// Formatting differences are a reason to investigate, never a permanent merge.
function compact(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function transferCodes(content: string, code: unknown) {
  const keys = new Set(content.toUpperCase().match(/[A-Z0-9]+/g));
  if (typeof code === 'string' && code.trim()) keys.add(code.trim().toUpperCase());
  return keys;
}

function identifiers(content: string, code: unknown) {
  const keys = new Set([...transferCodes(content, code)].filter(key =>
    /^[A-Z]{2,5}[A-F0-9]{14}$/.test(key) || (key.length >= 6 && key.length <= 25 && /\d/.test(key))));
  for (const id of topupMemos(content)) keys.add('NAP' + id);
  return keys;
}

export async function suspectTransfers(
  tx: Prisma.TransactionClient, account: Account,
  movement: Movement & { content: string; code: string; occurredAt: Date; dayOnly?: boolean }, excludeId?: bigint,
) {
  const keys = identifiers(movement.content, movement.code);
  const codes = transferCodes(movement.content, movement.code);
  const refs = storedRefs(movement).map(compact);
  const memo = compact(movement.content);
  const rows = await tx.paymentTransaction.findMany({
    where: {
      id: excludeId ? { not: excludeId } : undefined,
      provider: { in: [...domesticProviders] }, direction: 'IN', amountVnd: movement.amountVnd,
      channel: { bankBin: account.bankBin, accountNumber: { equals: account.accountNumber, mode: 'insensitive' } },
      OR: [
        { occurredAt: { gte: new Date(movement.occurredAt.getTime() - 16 * 86_400_000) } },
        { allocations: { some: { order: { orderCode: { in: [...codes] } } } } },
      ],
    },
    select: {
      id: true, provider: true, providerTxId: true, rawPayloadJson: true,
      transferContent: true, occurredAt: true, matchStatus: true,
      allocations: { select: { order: { select: { orderCode: true } } } }, walletDeposit: { select: { id: true } },
    },
  });
  return rows.filter(row => {
    const otherRefs = storedRefs(row).map(compact);
    if (refs.some(ref => otherRefs.includes(ref))) return true;
    const raw = row.rawPayloadJson as Prisma.JsonObject;
    const reports = raw[reportsKey];
    // Within a single feed distinct bank references identify separate installments.
    // Count the corroborating source even when its exact report reused a BANK row.
    const sameFeed = row.provider === movement.provider || (Array.isArray(reports) && reports.some(report =>
      (report as Prisma.JsonObject)?.provider === movement.provider));
    if (sameFeed && refs.length && otherRefs.length) return false;
    const otherMemo = compact(row.transferContent);
    const otherKeys = identifiers(row.transferContent, raw.code ?? raw.paymentCode);
    if (row.allocations.some(a => codes.has(a.order.orderCode))) return true;
    if ([...keys].some(k => otherKeys.has(k))) return true;
    if (memo && otherMemo && (memo === otherMemo || (Math.min(memo.length, otherMemo.length) >= 6
      && (memo.includes(otherMemo) || otherMemo.includes(memo))))) return true;
    if (memo && otherMemo) return false;
    // A date-only statement is midnight in Vietnam, not the actual time of transfer.
    if (movement.dayOnly || (row.provider === 'THUEAPIBANK' && typeof raw.transactionDate === 'string'
      && /^\d{2}\/\d{2}\/\d{4}$/.test(raw.transactionDate))) {
      const bankDay = (date: Date) => Math.floor((+date + 7 * 3600_000) / 86_400_000);
      return bankDay(row.occurredAt) === bankDay(movement.occurredAt);
    }
    return Math.abs(+row.occurredAt - +movement.occurredAt) <= 10 * 60_000;
  });
}

export async function lockBankAccount(tx: Prisma.TransactionClient, account: Account, direction: 'IN' | 'OUT') {
  // Cross-provider aliases may be discovered in stages. Serialize the account before
  // locking individual rows, including when manually reconciling an old transfer.
  const key = `payment_tx:${direction}:${account.bankBin}:${account.accountNumber.toUpperCase()}`;
  await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

// Use one lock order for matching, duplicate review and refunds. A webhook
// processing this account must finish before we inspect the receipt again.
export async function lockIncomingReceipt(tx: Prisma.TransactionClient, botId: bigint, id: bigint) {
  const source = await tx.paymentTransaction.findFirst({
    where: { id, botId, direction: 'IN', provider: { in: [...domesticProviders] } },
    select: { channel: { select: { id: true, provider: true, botId: true, bankBin: true, accountNumber: true } } },
  });
  if (source?.channel?.botId !== botId) throw new NotFoundException('Không tìm thấy tài khoản nhận tiền.');
  await lockBankAccount(tx, source.channel, 'IN');
  const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM payment_transactions WHERE id = ${id} AND bot_id = ${botId} AND channel_id = ${source.channel.id}
      AND provider::text IN (${Prisma.join(domesticProviders)}) AND direction = 'IN' FOR UPDATE
  `;
  if (!locked) throw new NotFoundException('Không tìm thấy giao dịch tiền vào.');
  return source.channel;
}

export async function relatedBankTransfers(
  tx: Prisma.TransactionClient, account: Account, movement: Movement, mode: 'record' | 'manual',
) {
  if (mode === 'record' && [aliasKey, pendingTopupKey, reviewKey, evidenceKey, reportsKey]
    .some(key => Object.hasOwn(movement.rawPayloadJson as object, key))) {
    throw new BadRequestException('Dữ liệu đối soát không hợp lệ.');
  }
  const refs = new Set(mode === 'manual' ? storedRefs(movement) : transactionBankRefs(movement));
  const related = new Map<bigint, Related>();
  let queried = 0;
  // Even a webhook with no bank reference has a provider id. A prior report
  // may have been attached to another source's receipt instead of inserted.
  do {
    if (refs.size > maxAliases) throw new ConflictException('Có quá nhiều mã tham chiếu liên quan. Cần kiểm tra sao kê.');
    const pending = [...refs].slice(queried);
    queried = refs.size;
    const keys = pending.length ? Prisma.sql`ARRAY[${Prisma.join(pending)}]::text[]` : Prisma.sql`ARRAY[]::text[]`;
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
          OR (pt.raw_payload_json->${reportsKey}::text) @> ${JSON.stringify([{
            provider: movement.provider, providerTxId: movement.providerTxId,
          }])}::jsonb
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
      const reports = (row.rawPayloadJson as Prisma.JsonObject)[reportsKey];
      const sameId = (row.provider === movement.provider && row.providerTxId === movement.providerTxId)
        || (Array.isArray(reports) && reports.some(report => {
          const data = report as Prisma.JsonObject;
          return data.provider === movement.provider && data.providerTxId === movement.providerTxId;
        }));
      const aliases = storedRefs(row);
      if (!sameId && !aliases.some(alias => refs.has(alias))) continue;
      if (sameId && row.amountVnd !== movement.amountVnd) {
        throw new ConflictException('Số tiền không khớp giao dịch đã ghi nhận. Cần kiểm tra sao kê.');
      }
      related.set(row.id, row);
      // A bank can reuse references. Never propagate them between different amounts.
      if (row.amountVnd === movement.amountVnd) for (const alias of aliases) refs.add(alias);
    }
  } while (refs.size > queried);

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
