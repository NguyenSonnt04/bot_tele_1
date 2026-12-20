import { Prisma } from '@prisma/client';
import { transactionBankRefs } from './bank-reference';
import { qrMethodOf } from './payment-settings';

const dayMs = 24 * 60 * 60_000;
const zone = 7 * 3600_000;
const reuseDelayMs = 10 * 60_000;
const maxOffset = 99;
const maxUnpaidPerBuyer = 5;

// Keep the full banking day in the search. Only a verified bank timestamp
// allows us to exclude a settlement earlier, after the cooldown.
function historyCutoff(at: Date, bankDate = at) {
  const midnight = Math.floor((bankDate.getTime() + zone) / dayMs) * dayMs - zone;
  return new Date(Math.min(midnight - 1, at.getTime() - reuseDelayMs));
}

const settlement = { select: {
  provider: true, providerTxId: true, rawPayloadJson: true, occurredAt: true, createdAt: true,
} } satisfies Prisma.PaymentTransactionDefaultArgs;
const invoiceSettlement = {
  status: true, paidAt: true, allocations: {
    orderBy: { id: 'asc' }, select: { createdAt: true, allocatedVnd: true, transaction: settlement },
  },
} satisfies Prisma.OrderSelect;

function canReleasePayment(payment: Prisma.PaymentTransactionGetPayload<typeof settlement> | null, cutoff: Date) {
  if (!payment || payment.provider !== 'THUEAPIBANK' || !transactionBankRefs(payment).length
    || payment.createdAt > cutoff || payment.occurredAt > cutoff) return false;
  // occurredAt alone may be the server's receipt time or a synthetic midnight.
  const raw = (payment.rawPayloadJson as { transactionDate?: unknown } | null)?.transactionDate;
  const local = new Date(payment.occurredAt.getTime() + zone).toISOString();
  const [year, month, day] = local.slice(0, 10).split('-');
  const time = local.slice(11, 19);
  return raw === `${day}/${month}/${year} ${time}` || raw === `${year}-${month}-${day} ${time}`;
}

function canReleaseInvoice(order: Prisma.OrderGetPayload<{ select: typeof invoiceSettlement }>, cutoff: Date) {
  return order.paidAt && order.paidAt <= cutoff && !['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'].includes(order.status)
    && order.allocations.length > 0 && order.allocations.every(row =>
      row.createdAt <= cutoff && canReleasePayment(row.transaction, cutoff));
}

// An unpaid QR can still be scanned after cancellation or expiry. Only release
// a total after settlement, never just because its reservation has expired.
function heldInvoices(bankBin: string, accountNumber: string, cutoff: Date, min: bigint, max: bigint): Prisma.OrderWhereInput {
  return {
    paymentChannel: { bankBin, accountNumber: { equals: accountNumber, mode: 'insensitive' } },
    AND: [{ OR: [
      { totalVnd: { gte: min, lte: max } },
      // A larger invoice may have issued a QR for the remaining balance.
      { totalVnd: { gt: max }, paidAt: null, allocations: { some: {} } },
      { totalVnd: { gt: max }, paidAt: { gt: cutoff },
        allocations: { some: { transaction: { matchStatus: 'PARTIAL' } } } },
    ] }],
    OR: [
      { status: { in: ['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'] } },
      { paidAt: null },
      { paidAt: { gt: cutoff } },
      { allocations: { none: {} } },
      { allocations: { some: { createdAt: { gt: cutoff } } } },
    ],
  };
}

// Allocations are inserted under the order lock. Retain every intermediate
// QR amount through the same cooldown as the invoice's original total.
function intermediateAmounts(invoices: { totalVnd: bigint; allocations: { allocatedVnd: bigint }[] }[]) {
  const amounts = new Set<bigint>();
  for (const invoice of invoices) {
    let due = invoice.totalVnd;
    for (const allocation of invoice.allocations) {
      due -= allocation.allocatedVnd;
      if (due > 0n) amounts.add(due);
    }
  }
  return amounts;
}

function heldDeposits(bankBin: string, accountNumber: string, cutoff: Date): Prisma.WalletDepositWhereInput {
  return {
    channel: { bankBin, accountNumber: { equals: accountNumber, mode: 'insensitive' } },
    OR: [{ transactionId: null }, { transaction: { createdAt: { gt: cutoff } } }],
  };
}

export async function reserveMomoOffset(
  tx: Prisma.TransactionClient, bankBin: string, accountNumber: string, subtotal: bigint, botUserId: bigint,
) {
  const key = 'momo:' + bankBin + ':' + accountNumber.toUpperCase();
  await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  const now = new Date();
  const cutoff = historyCutoff(now);
  const cooled = new Date(now.getTime() - reuseDelayMs);
  const maxTotal = subtotal + BigInt(maxOffset);
  const invoices = await tx.order.findMany({
    where: heldInvoices(bankBin, accountNumber, cutoff, subtotal + 1n, maxTotal),
    select: { totalVnd: true, botUserId: true, productSnapshotJson: true, ...invoiceSettlement },
  });
  const deposits = await tx.walletDeposit.findMany({
    where: { ...heldDeposits(bankBin, accountNumber, cutoff), amountVnd: { gt: subtotal, lte: subtotal + BigInt(maxOffset) } },
    select: { amountVnd: true, botUserId: true, transactionId: true, transaction: settlement },
  });
  // An odd-priced banking invoice can make the amount ambiguous, but does
  // not count towards a buyer's limit of five unpaid MoMo requests.
  const unpaid = invoices.filter(row => row.totalVnd <= maxTotal && row.botUserId === botUserId
    && !row.paidAt && qrMethodOf(row.productSnapshotJson) === 'MOMO').length
    + deposits.filter(row => row.botUserId === botUserId && !row.transactionId).length;
  if (unpaid >= maxUnpaidPerBuyer) return 0;
  const held = invoices.filter(row => !canReleaseInvoice(row, cooled));
  const used = new Set([
    ...intermediateAmounts(held),
    ...held.map(row => row.totalVnd),
    ...deposits.filter(row => !canReleasePayment(row.transaction, cooled)).map(row => row.amountVnd),
  ]);
  for (let offset = 1; offset <= maxOffset; offset++) {
    const total = subtotal + BigInt(offset);
    if (total % 100n !== 0n && !used.has(total)) return offset;
  }
  // The caller must ask the buyer to select another method.
  return 0;
}

export async function reserveMomoDeposit(
  tx: Prisma.TransactionClient, channel: { id: bigint; bankBin: string; accountNumber: string },
  botUserId: bigint, subtotal: bigint,
) {
  const offset = await reserveMomoOffset(tx, channel.bankBin, channel.accountNumber, subtotal, botUserId);
  const existing = await tx.walletDeposit.findFirst({
    where: { channelId: channel.id, botUserId, transactionId: null, expiresAt: { gt: new Date() },
      amountVnd: { gt: subtotal, lte: subtotal + BigInt(maxOffset) } },
  });
  if (existing) return existing;
  if (!offset) return;
  return tx.walletDeposit.create({ data: {
    channelId: channel.id, botUserId, amountVnd: subtotal + BigInt(offset),
    expiresAt: new Date(Date.now() + 10 * 60_000),
  } });
}

export async function findMomoTarget(
  tx: Prisma.TransactionClient,
  channel: { id: bigint; botId: bigint; bankBin: string; accountNumber: string },
  transfer: { content: string; amountVnd: bigint; occurredAt: Date; dayOnly?: boolean; hasBankTime?: boolean },
  recordedAt: Date,
) {
  if (!/^CONG TY CO PHAN DICH VU DI DONG TRUC TUYEN\s+Transfer,\s*\d+-\d+$/i.test(transfer.content.trim())) return;
  if (!transfer.hasBankTime && !transfer.dayOnly) return;
  const start = transfer.occurredAt.getTime();
  if (start > Date.now()) return;
  // A delay in webhook delivery must not clear a collision that existed when
  // the customer paid, even when the bank reports it after midnight.
  const asOf = transfer.hasBankTime && transfer.occurredAt < recordedAt ? transfer.occurredAt : recordedAt;
  const cutoff = historyCutoff(asOf, transfer.occurredAt);
  const cooled = new Date(asOf.getTime() - reuseDelayMs);
  const held = await tx.order.findMany({
    where: heldInvoices(channel.bankBin, channel.accountNumber, cutoff, transfer.amountVnd, transfer.amountVnd),
    select: { id: true, botId: true, paymentChannelId: true, createdAt: true, productSnapshotJson: true,
      quantity: true, unitPriceVnd: true, totalVnd: true, reservedUntil: true, ...invoiceSettlement },
  });
  const active = held.filter(row => !transfer.hasBankTime || !canReleaseInvoice(row, cooled));
  if (intermediateAmounts(active).has(transfer.amountVnd)) return;
  const rows = active.filter(row => row.totalVnd === transfer.amountVnd);
  const walletRequests = await tx.walletDeposit.findMany({
    where: { ...heldDeposits(channel.bankBin, channel.accountNumber, cutoff), amountVnd: transfer.amountVnd },
    include: { transaction: settlement },
  });
  const deposits = walletRequests.filter(row => !transfer.hasBankTime || !canReleasePayment(row.transaction, cooled));
  if (deposits.length + rows.length !== 1) return;
  const end = start + (transfer.dayOnly ? dayMs : 1000);
  // When a total was reused, a timestamp rounded to the second must fall
  // entirely inside the new QR's window, including its first and last second.
  const reused = held.filter(row => row.totalVnd === transfer.amountVnd).length + walletRequests.length > 1
    || intermediateAmounts(held).has(transfer.amountVnd);
  const withinWindow = (created: Date, expires: Date) => created <= recordedAt && (reused
    ? start >= created.getTime() && end <= expires.getTime()
    : end > created.getTime() && start < expires.getTime());
  const [deposit] = deposits;
  if (deposit) {
    if (deposit.channelId !== channel.id || deposit.transactionId !== null || !deposit.expiresAt
      || !withinWindow(deposit.createdAt, deposit.expiresAt) || deposit.expiresAt <= new Date()) return;
    return { deposit };
  }
  const [order] = rows;
  if (rows.length !== 1 || order.botId !== channel.botId || order.paymentChannelId !== channel.id
    || qrMethodOf(order.productSnapshotJson) !== 'MOMO'
    || !order.reservedUntil || !withinWindow(order.createdAt, order.reservedUntil)) return;
  const offset = (order.productSnapshotJson as { checkout?: { momoOffsetVnd?: number } })?.checkout?.momoOffsetVnd;
  if (!offset || !Number.isInteger(offset) || offset < 1 || offset > maxOffset
    || order.unitPriceVnd * BigInt(order.quantity) + BigInt(offset) !== transfer.amountVnd) return;
  return { orderId: order.id };
}
