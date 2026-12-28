import { Prisma } from '@prisma/client';
import { formatVnd } from '@bot/shared';
import { InlineKeyboard } from 'grammy';
import type { BinanceCheckoutSnapshot } from '../payments/payment-settings';

/** Remove an obsolete VietQR message or report a payment state change. */
export const ORDER_PAYMENT_UI = 'ORDER_PAYMENT_UI';

type PaymentMessageOrder = { id: bigint; botId: bigint; botUserId: bigint; paymentMessageId: number | null; paymentMethod?: string };

/** Prefixes shop-configured button labels with an icon unless the shop already chose one. */
export function withIcon(icon: string, label: string) {
  return /^[\p{L}\p{N}]/u.test(label) ? `${icon} ${label}` : label;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function binanceDepositMessage(
  { id, quote, expiresAt }: { id: bigint; quote: BinanceCheckoutSnapshot; expiresAt: Date },
  amountVnd: number, english: boolean,
) {
  const tr = (vi: string, en: string) => english ? en : vi;
  const uid = quote.method === 'UID';
  const deadline = expiresAt.toLocaleString('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium',
  });
  const currency = english ? 'VND' : 'đ';
  const recipient = uid ? [
    `Binance ID: <code>${escapeHtml(quote.payId)}</code>`,
    ...(quote.accountName ? [tr('Người nhận', 'Recipient') + ': ' + escapeHtml(quote.accountName)] : []),
  ] : [
    tr('Mạng', 'Network') + ': <b>' + escapeHtml(quote.network) + '</b>',
    '<code>' + escapeHtml(quote.walletAddress) + '</code>',
    tr('QR chỉ chứa địa chỉ ví. Kiểm tra đúng mạng và số USDT thực nhận sau phí.',
      'The QR code contains only the address. Check the network and the amount received after fees.'),
  ];
  const reference = uid ? tr('mã giao dịch Binance', 'Binance transaction ID') : 'TxID';
  const text = [
    `💰 <b>${tr('NẠP VÍ BINANCE', 'BINANCE DEPOSIT')} #${id}</b>`, '',
    '💵 ' + tr('Shop cần nhận', 'Amount due') + ': <code>' + escapeHtml(quote.usdtAmount) + '</code> USDT',
    '💳 ' + tr('Cộng vào ví', 'Wallet credit') + ': <b>' + formatVnd(amountVnd, currency) + '</b>',
    '📈 1 USDT = ' + formatVnd(quote.usdtRateVnd, currency),
    '━━━━━━━━━━━━━━━━━━',
    '📥 <b>' + tr('Thông tin nhận tiền', 'Payment details') + '</b>',
    ...recipient,
    '⏳ ' + tr('Chuyển trước', 'Send before') + ': <b>' + deadline + '</b> (GMT+7)', '',
    tr(`⚠️ Chuyển đúng số tiền, sau đó gửi ${reference} để shop kiểm tra và cộng ví.`,
      `⚠️ Send the exact amount, then submit your ${reference} for verification.`),
  ].join('\n');
  const keyboard = new InlineKeyboard()
    .text(uid ? tr('✅ Gửi mã giao dịch', '✅ Submit transaction ID') : tr('✅ Gửi TxID', '✅ Submit TxID'), 'deposit:ref:' + id)
    .row().text(tr('⬅️ Quay lại', '⬅️ Back'), 'menu:deposit').text(tr('💬 Hỗ trợ', '💬 Support'), 'menu:support');
  return { text, parse_mode: 'HTML' as const, reply_markup: keyboard };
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
