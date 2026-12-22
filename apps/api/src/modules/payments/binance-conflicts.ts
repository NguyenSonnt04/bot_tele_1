import { ConflictException } from '@nestjs/common';
import { Order, Prisma } from '@prisma/client';
import { binanceInvoice } from './binance-history';
import type { BinanceCheckoutSnapshot } from './payment-settings';

// A receipt proves that money arrived, but a personal transfer has no shop order ID.
// Include other bots sharing the destination without disclosing their customers.
export async function checkAmbiguousBinanceReceiver(
  tx: Prisma.TransactionClient, order: Order, occurredAt: Date, reviewedOrderCode?: string,
) {
  const invoice = binanceInvoice(order);
  if (!invoice?.method) throw new ConflictException('Đơn thiếu thông tin nhận USDT.');
  if (reviewedOrderCode !== undefined && reviewedOrderCode !== order.orderCode) {
    throw new ConflictException('Mã đơn đối chiếu không đúng. Vui lòng kiểm tra lại người chuyển.');
  }
  const candidates = await tx.order.findMany({
    where: {
      id: { not: order.id }, paymentMethod: 'BINANCE_USDT',
      createdAt: { gte: new Date(occurredAt.getTime() - 60 * 60_000), lte: occurredAt },
    },
    select: { id: true, createdAt: true, reservedUntil: true, productSnapshotJson: true },
    orderBy: { id: 'desc' },
  });
  const sameReceiver = (quote: BinanceCheckoutSnapshot) => {
    if (quote.method !== invoice.method || quote.usdtAmount !== invoice.usdtAmount) return false;
    if (invoice.method === 'UID') return quote.payId === invoice.payId;
    if (invoice.method === 'TRX') return quote.walletAddress === invoice.walletAddress;
    return quote.walletAddress.toLowerCase() === invoice.walletAddress.toLowerCase();
  };
  const other = candidates.some(candidate => {
    const candidateInvoice = binanceInvoice(candidate);
    if (!candidateInvoice || !sameReceiver(candidateInvoice)) return false;
    const expiresAtMs = Number((candidateInvoice as { expiresAtMs?: number }).expiresAtMs);
    const deadline = candidate.reservedUntil ?? (
      Number.isSafeInteger(expiresAtMs) && expiresAtMs > 0 ? new Date(expiresAtMs)
        : new Date(candidate.createdAt.getTime() + 60 * 60_000)
    );
    return occurredAt <= deadline;
  });
  const deposits = other || reviewedOrderCode ? [] : await tx.walletDeposit.findMany({
    where: { channelId: null, createdAt: { lte: occurredAt }, expiresAt: { gte: occurredAt },
      binanceJson: { path: ['usdtAmount'], equals: invoice.usdtAmount } },
    select: { binanceJson: true },
  });
  const walletMatch = deposits.some(row => sameReceiver(row.binanceJson as BinanceCheckoutSnapshot));
  if ((other || walletMatch) && !reviewedOrderCode) {
    throw new ConflictException({
      code: 'BINANCE_AMBIGUOUS_RECEIPT',
      message: 'Khoản nhận này khớp nhiều đơn hoặc yêu cầu nạp ví. Hãy đối chiếu người chuyển với khách và nhập lại mã đơn từ biên nhận hoặc yêu cầu hỗ trợ.',
    });
  }
}
