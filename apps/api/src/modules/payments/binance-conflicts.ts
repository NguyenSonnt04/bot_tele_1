import { ConflictException } from '@nestjs/common';
import { Order, Prisma } from '@prisma/client';
import { binanceInvoice } from './binance-history';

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
  const other = candidates.find(candidate => {
    const candidateInvoice = binanceInvoice(candidate);
    if (!candidateInvoice || candidateInvoice.method !== invoice.method || candidateInvoice.usdtAmount !== invoice.usdtAmount) return false;
    const expiresAtMs = Number((candidateInvoice as { expiresAtMs?: number }).expiresAtMs);
    const deadline = candidate.reservedUntil ?? (
      Number.isSafeInteger(expiresAtMs) && expiresAtMs > 0 ? new Date(expiresAtMs)
        : new Date(candidate.createdAt.getTime() + 60 * 60_000)
    );
    if (occurredAt > deadline) return false;
    if (invoice.method === 'UID') return candidateInvoice.payId === invoice.payId;
    if (invoice.method === 'TRX') return candidateInvoice.walletAddress === invoice.walletAddress;
    return candidateInvoice.walletAddress.toLowerCase() === invoice.walletAddress.toLowerCase();
  });
  if (other && !reviewedOrderCode) {
    throw new ConflictException({
      code: 'BINANCE_AMBIGUOUS_RECEIPT',
      message: 'Nhiều đơn cùng khớp khoản nhận này. Hãy đối chiếu người chuyển với khách và nhập lại mã đơn từ biên nhận hoặc yêu cầu hỗ trợ.',
    });
  }
}
