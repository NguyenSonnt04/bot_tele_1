import type { PaymentProvider } from '@prisma/client';

const placeholderBankRefs = new Set(['NULL', 'NONE', 'NA', 'N/A', 'UNDEFINED', 'UNKNOWN']);

export function normalizeBankRef(value: unknown, minLength = 1): string | undefined {
  const raw = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length < minLength || !/^[A-Za-z0-9_.-]{1,100}$/.test(trimmed)) return undefined;
  const upper = trimmed.toUpperCase();
  if (placeholderBankRefs.has(upper) || /^[_.-]+$/.test(upper) || /^0+$/.test(upper)) return undefined;
  return upper;
}

export function transactionBankRefs(tx: {
  provider: PaymentProvider;
  providerTxId: string;
  rawPayloadJson: unknown;
}): string[] {
  if (tx.provider === 'BANK' || tx.provider === 'THUEAPIBANK') {
    const parts = tx.providerTxId.split(':');
    const ref = parts.length >= 3 ? normalizeBankRef(parts.slice(2).join(':')) : undefined;
    return ref ? [ref] : [];
  }
  const data = tx.rawPayloadJson as Record<string, unknown> | null;
  const refs = [normalizeBankRef(data?.referenceCode, 3), normalizeBankRef(data?.referenceNumber, 3)];
  // All callers lock the same aliases in the same order, regardless of provider field order.
  return [...new Set(refs.filter((ref): ref is string => !!ref))].sort();
}
