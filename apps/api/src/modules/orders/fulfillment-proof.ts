import type { Order, Prisma } from '@prisma/client';
import { domesticProviders } from '../payments/payment-settings';
import { bankReview, reviewKey } from '../payments/bank-reconciliation';

export const deliveryInFlight = 'Đang gửi hàng, chưa xác nhận kết quả Telegram.';
export const uncertainDelivery = 'Không xác định được kết quả giao hàng qua Telegram. Kiểm tra trước khi gửi lại.';

// Recheck at the external side-effect boundary, including recovered jobs.
// A display label, an EXCEPTION, or a partial payment is never a paid order.
export async function fulfillmentPaid(tx: Prisma.TransactionClient, order: Order) {
  if (order.status !== 'PAID' || !order.paidAt || order.deliveredAt) return false;
  if (await tx.refund.findFirst({ where: { orderId: order.id, status: { not: 'REJECTED' } }, select: { id: true } })) return false;
  if (order.paymentMethod === 'POINTS') {
    const [debit] = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM wallet_ledger WHERE bot_id = ${order.botId} AND bot_user_id = ${order.botUserId}
      AND order_id = ${order.id} AND kind = 'TELEGRAM_PURCHASE' AND delta_vnd = ${-order.totalVnd} LIMIT 1`;
    return order.totalVnd > 0n && !!debit;
  }
  const usdt = order.paymentMethod === 'BINANCE_USDT';
  // Manual (no issued QR) and free referral orders have no bank allocation.
  if (!usdt && !order.paymentChannelId) {
    if (order.totalVnd === 0n && order.unitPriceVnd === 0n && order.orderCode.startsWith('REF-')) return true;
    if (order.paymentMethod === 'MANUAL_DEV') return order.totalVnd > 0n;
  }
  const allocations = await tx.paymentAllocation.findMany({ where: { orderId: order.id }, select: {
    allocatedVnd: true, transaction: { select: {
      botId: true, amountVnd: true, provider: true, direction: true, matchStatus: true, rawPayloadJson: true,
      walletDeposit: { select: { id: true } }, allocations: { select: { allocatedVnd: true } },
    } },
  } });
  let sum = 0n;
  for (const { allocatedVnd, transaction: receipt } of allocations) {
    if (allocatedVnd <= 0n || receipt.botId !== order.botId || receipt.direction !== 'IN' ||
        receipt.matchStatus === 'DUPLICATE' || receipt.walletDeposit ||
        receipt.allocations.reduce((total, part) => total + part.allocatedVnd, 0n) > receipt.amountVnd) return false;
    const raw = receipt.rawPayloadJson as Prisma.JsonObject | null;
    if (usdt ? (receipt.provider !== 'BINANCE' || raw?.verified !== true || receipt.amountVnd !== order.totalVnd)
      : (!domesticProviders.some(provider => receipt.provider === provider) ||
        (raw && Object.hasOwn(raw, reviewKey) && bankReview(raw)?.state !== 'INDEPENDENT'))) return false;
    sum += allocatedVnd;
  }
  return sum > 0n && sum === order.totalVnd;
}
