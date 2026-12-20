import { Prisma } from '@prisma/client';

/** Remove an obsolete VietQR message or report a payment state change. */
export const ORDER_PAYMENT_UI = 'ORDER_PAYMENT_UI';

type PaymentMessageOrder = { id: bigint; botId: bigint; botUserId: bigint; paymentMessageId: number | null; paymentMethod?: string };

/** Prefixes shop-configured button labels with an icon unless the shop already chose one. */
export function withIcon(icon: string, label: string) {
  return /^[\p{L}\p{N}]/u.test(label) ? `${icon} ${label}` : label;
}

export async function queuePaymentMessageCleanup(
  tx: Prisma.TransactionClient, order: PaymentMessageOrder, purpose?: 'removeOnly' | 'expiry',
) {
  // A partial transfer removed the original QR. The buyer still needs an expiry notice.
  const usdtNotice = order.paymentMethod === 'BINANCE_USDT' && purpose !== 'removeOnly';
  if (!order.paymentMessageId && !usdtNotice && (purpose !== 'expiry' || !await tx.paymentAllocation.findFirst({
    where: { orderId: order.id, allocatedVnd: { gt: 0 } }, select: { id: true },
  }))) return;
  await tx.jobOutbox.create({
    data: {
      botId: order.botId,
      jobType: ORDER_PAYMENT_UI,
      payloadJson: {
        orderId: String(order.id), botUserId: String(order.botUserId), messageId: order.paymentMessageId,
        ...(purpose ? { purpose } : {}),
      },
    },
  });
}
