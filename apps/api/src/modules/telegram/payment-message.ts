import { Prisma } from '@prisma/client';

/** Outbox job that removes the VietQR message once an order stops waiting for payment. */
export const ORDER_PAYMENT_UI = 'ORDER_PAYMENT_UI';

type PaymentMessageOrder = { id: bigint; botId: bigint; botUserId: bigint; paymentMessageId: number | null };

/** Prefixes shop-configured button labels with an icon unless the shop already chose one. */
export function withIcon(icon: string, label: string) {
  return /^[\p{L}\p{N}]/u.test(label) ? `${icon} ${label}` : label;
}

export async function queuePaymentMessageCleanup(tx: Prisma.TransactionClient, order: PaymentMessageOrder) {
  if (!order.paymentMessageId) return;
  await tx.jobOutbox.create({
    data: {
      botId: order.botId,
      jobType: ORDER_PAYMENT_UI,
      payloadJson: { orderId: String(order.id), botUserId: String(order.botUserId), messageId: order.paymentMessageId },
    },
  });
}
