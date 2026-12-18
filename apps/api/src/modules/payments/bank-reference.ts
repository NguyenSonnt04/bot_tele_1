import { PaymentProvider, Prisma } from '@prisma/client';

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

export function extractPayloadBankRef(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const data = payload as Record<string, unknown>;
  return normalizeBankRef(data.referenceCode, 3) ?? normalizeBankRef(data.referenceNumber, 3);
}

export function transactionBankRef(tx: {
  provider: PaymentProvider;
  providerTxId: string;
  rawPayloadJson: Prisma.JsonValue;
}): string | undefined {
  if (tx.provider === 'BANK' || tx.provider === 'THUEAPIBANK') {
    const parts = tx.providerTxId.split(':');
    return parts.length >= 3 ? normalizeBankRef(parts.slice(2).join(':')) : undefined;
  }
  return extractPayloadBankRef(tx.rawPayloadJson);
}
