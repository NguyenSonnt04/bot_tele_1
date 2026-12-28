import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { accountingRoles, hasBotAccess } from '../../common/guards/bot-access';
import { binanceInvoice } from './binance-history';
import type { BinanceCheckoutSnapshot } from './payment-settings';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function lockBinanceReference(tx: Prisma.TransactionClient, reference: string) {
  return tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(hashtextextended(${'binance/' + reference.toUpperCase()}, 0))`;
}

type Claim = {
  botId: bigint; actorId: bigint; userId: bigint; invoice: BinanceCheckoutSnapshot;
  reference: string; occurredAt: Date; senderEvidence?: string; reviewed?: string;
} & ({ orderId: bigint; orderCode: string; depositId?: never } | { depositId: bigint; orderId?: never; orderCode?: never });

export const binancePending = () => new ConflictException({
  code: 'BINANCE_SECOND_REVIEW',
  message: 'Đã lưu yêu cầu xác minh. Cần một kế toán khác đối chiếu cùng chứng từ người chuyển trước khi ghi có.',
});

// Include all bots sharing the receiving address, without revealing other claimants.
// Keep cancelled orders in scope: cancelling an invoice does not retract a transfer.
export async function checkBinanceClaim(tx: Prisma.TransactionClient, claim: Claim) {
  const { botId, actorId, invoice, reference, occurredAt, reviewed } = claim;
  const targetId = String(claim.orderId ?? claim.depositId);
  const targetType = claim.orderId ? 'orders' : 'wallet_deposits';
  const expected = claim.orderCode ?? targetId;
  if (!invoice.method || (reviewed !== undefined && reviewed !== expected)) {
    throw new ConflictException('Mã chứng từ đối chiếu không đúng. Vui lòng kiểm tra người chuyển.');
  }
  await lockBinanceReference(tx, reference);
  const [used] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM payment_transactions WHERE provider = 'BINANCE'
      AND upper(regexp_replace(split_part(provider_tx_id, ':', 2), '^0x', '', 'i')) =
        ${reference.replace(/^0x/i, '').toUpperCase()} LIMIT 1`;
  if (used) throw new ConflictException('Mã giao dịch Binance đã được sử dụng.');
  const candidates = await tx.order.findMany({
    where: { ...(claim.orderId ? { id: { not: claim.orderId } } : {}), paymentMethod: 'BINANCE_USDT',
      createdAt: { gte: new Date(occurredAt.getTime() - 60 * 60_000), lte: occurredAt } },
    select: { id: true, createdAt: true, reservedUntil: true, productSnapshotJson: true },
  });
  const sameReceiver = (quote: BinanceCheckoutSnapshot | null | undefined) => {
    if (!quote || quote.method !== invoice.method || typeof quote.usdtAmount !== 'string'
      || !/^\d{1,24}(?:\.\d{1,18})?$/.test(quote.usdtAmount)
      || !new Prisma.Decimal(quote.usdtAmount).equals(invoice.usdtAmount)) return false;
    if (invoice.method === 'UID') return quote.payId === invoice.payId;
    if (invoice.method === 'TRX') return quote.walletAddress === invoice.walletAddress;
    return typeof quote.walletAddress === 'string' && quote.walletAddress.toLowerCase() === invoice.walletAddress.toLowerCase();
  };
  const overlapping = candidates.filter(candidate => {
    const quote = binanceInvoice(candidate);
    if (!sameReceiver(quote)) return false;
    const expiresAtMs = Number(quote?.expiresAtMs);
    const deadline = candidate.reservedUntil ?? (Number.isSafeInteger(expiresAtMs) && expiresAtMs > 0
      ? new Date(expiresAtMs) : new Date(candidate.createdAt.getTime() + 60 * 60_000));
    return occurredAt <= deadline;
  });
  const deposits = await tx.walletDeposit.findMany({
    where: { ...(claim.depositId ? { id: { not: claim.depositId } } : {}), channelId: null,
      OR: [{ createdAt: { lte: occurredAt }, expiresAt: { gte: occurredAt } },
        { reference: { equals: reference, mode: 'insensitive' } }] },
    select: { id: true, binanceJson: true, reference: true },
  });
  const wallets = deposits.filter(row => sameReceiver(row.binanceJson as BinanceCheckoutSnapshot | null)
    || row.reference?.toUpperCase() === reference.toUpperCase());
  const ambiguous = !!(overlapping.length || wallets.length);
  if (ambiguous && !reviewed) throw new ConflictException({
    code: 'BINANCE_AMBIGUOUS_RECEIPT',
    message: 'Có nhiều đơn hoặc yêu cầu nạp phù hợp. Xác minh người chuyển bằng chứng từ độc lập và nhập lại mã cần duyệt.',
  });
  const proof = claim.senderEvidence?.trim();
  if (!proof || proof.length < 10 || proof.length > 300 || /^\d+$/.test(proof)
    || [reference, '0x' + reference, expected].some(value => proof.toUpperCase() === value.toUpperCase())) {
    throw new ConflictException('Cần mã chứng từ xác minh người chuyển độc lập với TxID, ID Telegram và mã đơn.');
  }
  const proofHash = digest(proof);
  if (!ambiguous) return { proofHash, ambiguous, pending: false } as const;

  // Bind the first review to the exact choice, proof, destination, user and candidate set.
  // A different claimant, changed proof or new candidate cannot reuse an old approval.
  const fingerprint = digest(JSON.stringify([String(botId), targetType, targetId, String(claim.userId), reference,
    invoice.method, invoice.usdtAmount, invoice.payId, invoice.walletAddress, proofHash,
    overlapping.map(row => String(row.id)).sort(), wallets.map(row => String(row.id)).sort()]));
  const previous = await tx.auditLog.findFirst({
    where: { botId, targetType, targetId, action: 'BINANCE_SENDER_REVIEW',
      createdAt: { gte: new Date(Date.now() - 24 * 3600_000) },
      metadataRedacted: { path: ['fingerprint'], equals: fingerprint } },
    orderBy: { id: 'desc' }, select: { id: true, actorId: true },
  });
  if (previous?.actorId && previous.actorId !== actorId
    && await hasBotAccess(tx, previous.actorId, botId, accountingRoles)) {
    return { proofHash, ambiguous, pending: false, firstReviewId: String(previous.id) } as const;
  }
  if (previous?.actorId !== actorId) {
    await tx.auditLog.create({ data: { botId, actorId, targetId, targetType, action: 'BINANCE_SENDER_REVIEW',
      metadataRedacted: { fingerprint, proofHash } } });
  }
  return { pending: true } as const;
}
