import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { assertBotAccess, accountingRoles } from '../../common/guards/bot-access';
import { PrismaService } from '../../common/prisma/prisma.service';
import { domesticProviders } from './payment-settings';
import { LateInput, LateReceipt, lateReceipt, recordLateReceipt } from './late-receipt';
import { bankReview, reviewKey, validRefundReference } from './bank-reconciliation';
import { walletPeriod, WalletPeriod } from './wallet-ledger';
import { commerceSummary } from './commerce-summary';

type Tx = Prisma.TransactionClient;
type CloseInput = { requestId: string; version: string; bankInVnd: string; bankOutVnd: string; statementRef: string };
type Line = {
  transactionId: string; sourceDate: string; channelId: string | null; gross: string;
  sales: string; held: string; wallet: string; out: string; orderIds: string[]; refundIds: string[]; proofs: string[];
  // Older signatures only recorded the order ids. Never rewrite those snapshots.
  allocationProofs?: string[]; walletProof?: string;
};
type Adjustment = {
  transactionId: string; sourceDate: string; salesDeltaVnd: string; heldDeltaVnd: string; walletDeltaVnd: string;
};
export type PeriodReport = {
  walletLedger?: WalletPeriod; commerce?: Awaited<ReturnType<typeof commerceSummary>>;
  lateReceipts: LateReceipt[]; lateInVnd: string;
  date: string; closed: boolean; closedAt: string | null; statementRef: string | null; version: string;
  bankInVnd: string; bankOutVnd: string; salesVnd: string; heldVnd: string; walletVnd: string;
  stockMismatchCount: number; stockCount: number; blockers: string[]; adjustments: Adjustment[];
};
type Stock = {
  id: string; available: number; reserved: number; sold: number; replaced: number; defective: number; mismatch: boolean;
};
const day = 86_400_000;
const offset = 7 * 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const digest = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function period(date: string) {
  const midnight = typeof date === 'string' ? Date.parse(date + 'T00:00:00Z') : NaN;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(midnight) || iso(midnight) !== date || midnight < 0 || midnight + day > Date.now() + offset) {
    throw new BadRequestException('Chọn một ngày đã kết thúc theo giờ Việt Nam.');
  }
  return { date, previous: iso(midnight - day), end: new Date(midnight + day - offset) };
}

// Current stock at the time of approval, not a reconstructed midnight count.
// Only retain numerical counts and product ids. Never put credentials in a close.
async function stockSnapshot(tx: Tx, botId: bigint) {
  return tx.$queryRaw<Stock[]>`
    WITH counts AS (
      SELECT a.product_id,
        count(*) FILTER (WHERE a.status = 'AVAILABLE')::int available,
        count(*) FILTER (WHERE a.status = 'RESERVED')::int reserved,
        count(*) FILTER (WHERE a.status = 'SOLD')::int sold,
        count(*) FILTER (WHERE a.status = 'WARRANTY_REPLACED')::int replaced,
        count(*) FILTER (WHERE a.status = 'DEFECTIVE')::int defective,
        bool_or(a.bot_id <> ${botId} OR
          (a.status = 'SOLD' AND (num_nonnulls(a.order_id, a.partner_order_id) <> 1 OR a.sold_at IS NULL
            OR a.replaced_from_id IS NOT NULL OR (o.id IS NOT NULL AND o.status NOT IN ('PAID','DELIVERED')))) OR
          (a.status = 'WARRANTY_REPLACED' AND (a.order_id IS NULL OR a.replaced_from_id IS NULL OR a.sold_at IS NULL
            OR o.status NOT IN ('PAID','DELIVERED'))) OR
          (a.status = 'RESERVED' AND (a.order_id IS NULL OR o.status <> 'PENDING_PAYMENT')) OR
          (a.status = 'AVAILABLE' AND num_nonnulls(a.order_id, a.partner_order_id, a.sold_at, a.replaced_from_id) <> 0) OR
          (a.order_id IS NOT NULL AND (o.bot_id <> a.bot_id OR o.product_id <> a.product_id))) invalid
      FROM product_accounts a JOIN products p ON p.id = a.product_id
      LEFT JOIN orders o ON o.id = a.order_id
      WHERE p.bot_id = ${botId} GROUP BY a.product_id
    ), bad_orders AS (
      SELECT o.product_id FROM orders o LEFT JOIN product_accounts a ON a.order_id = o.id
      WHERE o.bot_id = ${botId} AND o.status IN ('PAID','DELIVERED','REFUNDED') AND o.paid_at IS NOT NULL
        AND o.product_snapshot_json->>'stockMode' = 'ACCOUNT_POOL'
      GROUP BY o.id, o.product_id, o.quantity
      HAVING count(*) FILTER (WHERE a.status IN ('SOLD','DEFECTIVE') AND a.replaced_from_id IS NULL
        AND a.sold_at IS NOT NULL) <> o.quantity
      -- A paid exception with no issue is different from a missing sold row.
      -- Absence alone is never sufficient, including on historical orders.
      AND NOT (
        o.status = 'REFUNDED' AND o.delivered_at IS NULL AND count(a.id) = 0
        AND EXISTS (SELECT 1 FROM audit_logs e JOIN audit_logs r ON r.bot_id = e.bot_id
          AND r.target_type = e.target_type AND r.target_id = e.target_id AND r.id > e.id
          WHERE e.bot_id = o.bot_id AND e.target_type = 'orders' AND e.target_id = o.id::text
            AND e.action = 'PAID_POOL_NOT_ISSUED' AND e.metadata_redacted->>'productId' = o.product_id::text
            AND e.metadata_redacted->>'quantity' = o.quantity::text AND e.metadata_redacted->>'amountVnd' = o.total_vnd::text
            AND r.action = 'ORDER_RECORD_STATUS' AND r.metadata_redacted->>'previousStatus' = 'EXCEPTION'
            AND r.metadata_redacted->>'status' = 'REFUNDED' AND r.metadata_redacted->>'refundedVnd' = o.total_vnd::text)
        AND NOT EXISTS (SELECT 1 FROM job_outbox j WHERE j.bot_id = o.bot_id
          AND j.job_type IN ('DELIVER_ORDER','DELIVER_SUPPLIER_ORDER','DELIVER_WARRANTY_SWAP','SUPPLIER_PURCHASE')
          AND j.payload_json->>'orderId' = o.id::text)
        AND o.total_vnd > 0 AND o.total_vnd = CASE WHEN o.payment_method = 'BINANCE_USDT' THEN
          coalesce((SELECT sum(d.amount_vnd) FROM usdt_refund_events d JOIN usdt_refund_events r
            ON r.id = d.original_id AND r.bot_id = d.bot_id AND r.order_id = d.order_id
              AND r.transaction_id = d.transaction_id AND r.amount_usdt = d.amount_usdt
            WHERE d.bot_id = o.bot_id AND d.order_id = o.id AND r.status = 'REQUESTED'
              AND d.status = 'COMPLETED' AND d.actor_id <> r.actor_id), 0)
          ELSE coalesce((SELECT sum(r.amount_vnd) FROM refunds r WHERE r.order_id = o.id
            AND r.status = 'COMPLETED' AND r.approved_by_id <> r.requested_by_id), 0) END
      )
      UNION ALL
      SELECT po.product_id FROM partner_orders po JOIN products p ON p.id = po.product_id
      JOIN partner_accounts pa ON pa.id = po.partner_id
      LEFT JOIN product_accounts a ON a.partner_order_id = po.id
      WHERE p.bot_id = ${botId} AND po.status = 'COMPLETED'
      GROUP BY po.id, po.product_id, po.quantity, pa.bot_id
      HAVING pa.bot_id <> ${botId} OR count(*) FILTER (WHERE a.status IN ('SOLD','DEFECTIVE')
        AND a.product_id = po.product_id AND a.bot_id = pa.bot_id AND a.sold_at IS NOT NULL) <> po.quantity
    )
    SELECT p.id::text AS id, coalesce(c.available,0) available, coalesce(c.reserved,0) reserved,
      coalesce(c.sold,0) sold, coalesce(c.replaced,0) replaced, coalesce(c.defective,0) defective,
      (coalesce(c.invalid,false) OR EXISTS (SELECT 1 FROM bad_orders b WHERE b.product_id = p.id) OR
       (p.available_count,p.reserved_count,p.sold_count,p.warranty_replaced_count,p.defective_count) <>
       (coalesce(c.available,0),coalesce(c.reserved,0),coalesce(c.sold,0),coalesce(c.replaced,0),coalesce(c.defective,0))) mismatch
    FROM products p LEFT JOIN counts c ON c.product_id = p.id WHERE p.bot_id = ${botId} ORDER BY p.id`;
}

async function amounts(tx: Tx, botId: bigint, date: string, end: Date, blockers: Set<string>) {
  const orphan = await tx.order.findFirst({
    where: { botId, paymentMethod: 'BANK_TRANSFER', status: { in: ['PAID', 'DELIVERED', 'REFUNDED'] },
      // Zero-price referral rewards consume inventory but have no bank receipt.
      NOT: { totalVnd: 0n, unitPriceVnd: 0n, paymentChannelId: null, orderCode: { startsWith: 'REF-' } },
      OR: [{ paidAt: { lt: end } }, { paidAt: null, createdAt: { lt: end } }],
      allocations: { none: { createdAt: { lt: end }, transaction: { botId, direction: 'IN', provider: { in: [...domesticProviders] },
        occurredAt: { lt: end } } } } },
    select: { id: true },
  });
  if (orphan) blockers.add('Đơn tiền ngân hàng đã trả hoặc hoàn nhưng thiếu biên lai gốc.');
  const receipt: Prisma.PaymentTransactionWhereInput = {
    botId, direction: 'IN', provider: { in: [...domesticProviders] }, occurredAt: { lt: end },
  };
  const orphanRefund = await tx.refund.findFirst({
    where: { updatedAt: { lt: end }, status: { not: 'REJECTED' }, OR: [
      { order: { botId, paymentMethod: 'BANK_TRANSFER' }, OR: [{ transactionId: null }, { transaction: { NOT: receipt } }] },
      { refundMethod: 'BANK', transaction: { botId, NOT: receipt } },
    ] }, select: { id: true },
  });
  if (orphanRefund) blockers.add('Phiếu hoàn không có biên lai hợp lệ của bot.');
  const missingMatch = await tx.paymentTransaction.findFirst({
    where: { ...receipt, matchStatus: 'MATCHED', allocations: { none: {} }, walletDeposit: null },
    select: { id: true },
  });
  if (missingMatch) blockers.add('Biên lai đã ghép nhưng thiếu phân bổ hoặc bút toán nạp ví.');
  // Each daily record stores changed lines only. Compare against the last signed
  // state for each receipt. Later allocations and refunds never rewrite a prior day.
  const prior = await tx.$queryRaw<{ line: Line }[]>`
    SELECT DISTINCT ON (line->>'transactionId') line FROM reconciliation_closures c
    CROSS JOIN LATERAL jsonb_array_elements(c.snapshot->'lines') line
    WHERE c.bot_id = ${botId} AND c.period_date < ${date}::date
    ORDER BY line->>'transactionId', c.period_date DESC`;
  const previous = new Map(prior.map(({ line }) => [line.transactionId, line]));
  const changes: Line[] = [];
  const adjustments: Adjustment[] = [];
  const lateReceipts: LateReceipt[] = [];
  let lateIn = 0n;
  let bankIn = 0n, bankOut = 0n, sales = 0n, held = 0n, wallet = 0n;
  // An order may have been marked refunded *after* the requested cutoff. Only
  // an explicit timestamped audit event may defer the check to a later close.
  const futureReversals = new Set((await tx.auditLog.findMany({
    where: { botId, action: 'ORDER_RECORD_STATUS', targetType: 'orders', createdAt: { gte: end },
      metadataRedacted: { path: ['status'], equals: 'REFUNDED' } },
    select: { targetId: true },
  })).map(row => row.targetId));
  const receiptByRef = new Map<string, { transactionId: bigint; day: string; parts: Set<bigint | null> }>();
  const settlements = new Map((await tx.$queryRaw<{ id: bigint; txId: bigint; amount: bigint;
    paidAt: Date; approvedAt: Date; day: string; hash: string }[]>`
    SELECT refund_id AS id, transaction_id AS "txId", paid_amount_vnd AS amount, paid_at AS "paidAt",
      approved_at AS "approvedAt", accounting_date::text AS day, proof_hash AS hash
    FROM refund_settlements WHERE bot_id = ${botId}`).map(s => [s.id, s]));
  const laterPayments = new Map<bigint, bigint>();
  const orderTotals = new Map<bigint, { allocated: bigint; refunded: bigint; price: bigint; paid: boolean; reversed: boolean }>();
  let cursor = 0n;
  for (;;) {
    const rows = await tx.paymentTransaction.findMany({
      where: { ...receipt, id: { gt: cursor } },
      orderBy: { id: 'asc' }, take: 500,
      select: {
        id: true, amountVnd: true, occurredAt: true, channelId: true, provider: true, providerTxId: true,
        channel: { select: { botId: true, bankBin: true, accountNumber: true } },
        matchStatus: true, rawPayloadJson: true,
        walletDeposit: { select: { id: true, channelId: true, botUserId: true, amountVnd: true, createdAt: true,
          channel: { select: { botId: true, bankBin: true, accountNumber: true, provider: true } },
          user: { select: { botId: true } } } },
        allocations: { where: { createdAt: { lt: end } }, orderBy: { id: 'asc' },
          select: { id: true, createdAt: true, allocatedVnd: true, order: { select: { id: true, botId: true, status: true,
            paymentMethod: true, totalVnd: true, paidAt: true } } } },
        refunds: { where: { status: { not: 'REJECTED' } }, orderBy: { id: 'asc' },
          select: { id: true, orderId: true, amountVnd: true, status: true, approvedById: true, requestedById: true,
            bankRefCode: true, refundMethod: true, updatedAt: true } },
      },
    });
    for (const row of rows) {
      cursor = row.id;
      const key = String(row.id);
      const src = iso(row.occurredAt.getTime() + offset);
      const old = previous.get(key);
      const review = bankReview(row.rawPayloadJson)?.state;
      if (row.matchStatus === 'DUPLICATE' && review === 'DUPLICATE' &&
          !row.allocations.length && !row.walletDeposit && !row.refunds.length) continue;
      if (row.matchStatus === 'DUPLICATE' || (row.rawPayloadJson && typeof row.rawPayloadJson === 'object' && Object.hasOwn(row.rawPayloadJson, reviewKey)
        && review !== 'INDEPENDENT')) blockers.add('Còn giao dịch cần xác minh trùng.');
      if (!old && src !== date) {
        const { document } = await lateReceipt(tx, botId, date, row);
        lateReceipts.push(document);
        if (document.approved) lateIn += row.amountVnd;
        else blockers.add('Có biên lai kỳ trước chưa ghi sổ. Kiểm tra ngày bắt đầu và giao dịch đến muộn.');
      }
      if (row.amountVnd <= 0n || row.channel?.botId !== botId) blockers.add('Biên lai không hợp lệ hoặc sai kênh nhận tiền.');
      let assigned = 0n, paid = 0n, out = 0n, returnedSales = 0n, returnedUnpaid = 0n, returnedExcess = 0n;
      const byOrder = new Map<bigint, bigint>();
      const allocationProofs: string[] = [];
      for (const { id, createdAt, allocatedVnd, order } of row.allocations) {
        const proof = digest(String(id), String(order.id), String(allocatedVnd), createdAt.toISOString());
        if (old?.allocationProofs && !old.allocationProofs.includes(proof) && iso(+createdAt + offset) < date) {
          blockers.add('Phân bổ mới mang ngày của kỳ đã chốt.');
        }
        allocationProofs.push(proof);
        const effective = !!order.paidAt && order.paidAt < end && ['PAID','DELIVERED','REFUNDED'].includes(order.status);
        if (order.botId !== botId || order.paymentMethod !== 'BANK_TRANSFER' || allocatedVnd <= 0n) {
          blockers.add('Phân bổ sai bot, phương thức hoặc số tiền.');
        }
        if (!order.paidAt && ['PAID','DELIVERED'].includes(order.status)) blockers.add('Đơn đã thanh toán thiếu thời điểm trả tiền.');
        const item = orderTotals.get(order.id) ?? { allocated: 0n, refunded: 0n, price: order.totalVnd,
          paid: effective, reversed: order.status === 'REFUNDED' && !futureReversals.has(String(order.id)) };
        item.allocated += allocatedVnd;
        orderTotals.set(order.id, item);
        byOrder.set(order.id, (byOrder.get(order.id) ?? 0n) + allocatedVnd);
        assigned += allocatedVnd;
        if (effective) paid += allocatedVnd;
      }
      const deposit = row.walletDeposit;
      const credit = deposit && deposit.createdAt < end ? deposit.amountVnd : 0n;
      const walletProof = deposit && credit ? digest(String(deposit.id), String(deposit.botUserId),
        String(deposit.channelId), deposit.createdAt.toISOString()) : undefined;
      // ThueApiBank can confirm an earlier BANK receipt on the same account.
      // The credited channel identifies the confirming feed, not a second receipt.
      const sameAccount = deposit?.channel?.botId === botId && row.channel?.botId === botId &&
        domesticProviders.some(provider => provider === deposit.channel?.provider) &&
        deposit.channel.bankBin === row.channel.bankBin &&
        deposit.channel.accountNumber.toUpperCase() === row.channel.accountNumber.toUpperCase();
      if (deposit && (deposit.user.botId !== botId || !sameAccount ||
          deposit.amountVnd !== row.amountVnd || assigned || row.refunds.length)) {
        blockers.add('Biên lai nạp ví xung đột với đơn hàng hoặc hoàn tiền.');
      }
      // A partial payment is held for accounting purposes but remains assigned.
      // Only a true excess can fund a refund without an order.
      const excess = row.amountVnd - assigned - credit;
      const refundedParts = new Set<bigint | null>();
      const ids: string[] = [];
      const proofs: string[] = [];
      for (const r of row.refunds) {
        const payment = settlements.get(r.id);
        if (payment) {
          if (payment.txId !== row.id || payment.amount !== r.amountVnd) blockers.add('Giao dịch hoặc số tiền chi không khớp.');
          if (payment.hash !== createHash('sha256').update(r.bankRefCode?.toUpperCase() ?? '').digest('hex')) {
            blockers.add('Mã chứng từ chi không khớp.');
          }
          if (+payment.approvedAt !== +r.updatedAt || r.status !== 'COMPLETED') blockers.add('Trạng thái hoặc thời điểm duyệt đã thay đổi.');
        }
        // Pre-migration approvals have no separate payment timestamp. Preserve
        // their signed history, never overwrite an explicit payment with updatedAt.
        const refundDate = payment?.day ?? iso(r.updatedAt.getTime() + offset);
        if (refundDate > date) {
          if (payment && r.orderId !== null && byOrder.get(r.orderId) === r.amountVnd) {
            laterPayments.set(r.orderId, (laterPayments.get(r.orderId) ?? 0n) + r.amountVnd);
          }
          continue;
        }
        if (r.status !== 'COMPLETED' || r.refundMethod !== 'BANK' || !validRefundReference(r.bankRefCode) || !r.approvedById ||
            r.approvedById === r.requestedById || r.amountVnd <= 0n) {
          blockers.add('Phiếu hoàn thiếu chứng từ ngân hàng hoặc chưa được duyệt độc lập.');
          continue;
        }
        const ref = r.bankRefCode.toUpperCase();
        if (refundDate < src) blockers.add('Ngày chi hoàn trước ngày nhận biên lai.');
        if (refundedParts.has(r.orderId)) blockers.add('Một phần tiền có nhiều phiếu hoàn.');
        refundedParts.add(r.orderId);
        const evidence = receiptByRef.get(ref) ?? { transactionId: row.id, day: refundDate, parts: new Set<bigint | null>() };
        if (evidence.transactionId !== row.id || evidence.day !== refundDate || evidence.parts.has(r.orderId)) {
          blockers.add('Mã chi hoàn bị trùng hoặc gắn sai biên lai.');
        }
        evidence.parts.add(r.orderId);
        receiptByRef.set(ref, evidence);
        ids.push(String(r.id));
        const proof = digest(String(r.id), String(r.orderId), String(r.amountVnd),
          String(r.approvedById), String(r.requestedById), ref, refundDate);
        if (old && !old.proofs.includes(proof) && refundDate < date) blockers.add('Chứng từ chi mới mang ngày của kỳ đã chốt.');
        proofs.push(proof);
        out += r.amountVnd;
        if (r.orderId === null) {
          returnedExcess += r.amountVnd;
          if (returnedExcess !== excess) blockers.add('Phiếu hoàn không gắn đơn vượt hoặc không khớp phần tiền chưa phân bổ.');
        } else {
          const item = orderTotals.get(r.orderId);
          const available = byOrder.get(r.orderId) ?? 0n;
          // The status audit may be recorded after midnight. A verified settlement
          // gives the effective date, but never substitutes for an actual reversal.
          if (item && payment && futureReversals.has(String(r.orderId)) &&
              row.allocations.some(a => a.order.id === r.orderId && a.order.status === 'REFUNDED')) item.reversed = true;
          if (!item || !item.reversed || available !== r.amountVnd) {
            blockers.add('Hoàn sai trạng thái đơn hoặc không khớp phần tiền phân bổ cho đơn.');
          } else {
            item.refunded += r.amountVnd;
            if (item.paid) returnedSales += r.amountVnd;
            else returnedUnpaid += r.amountVnd;
          }
        }
      }
      const salesNow = paid - returnedSales;
      const heldNow = (assigned - paid - returnedUnpaid) + (excess - returnedExcess);
      if (excess < 0n || salesNow < 0n || heldNow < 0n || out > row.amountVnd) {
        blockers.add('Phân bổ hoặc hoàn vượt giá trị biên lai.');
      }
      if (row.amountVnd - out !== salesNow + heldNow + credit) blockers.add('Tiền ròng không khớp từng phần trên biên lai.');
      const line: Line = { transactionId: key, sourceDate: src, channelId: row.channelId?.toString() ?? null,
        gross: String(row.amountVnd), sales: String(salesNow), held: String(heldNow), wallet: String(credit), out: String(out),
        orderIds: [...byOrder.keys()].map(String), refundIds: ids, proofs, allocationProofs, walletProof };
      if (old && (old.gross !== line.gross || src !== old.sourceDate || line.channelId !== old.channelId ||
        old.orderIds.some(id => !byOrder.has(BigInt(id))) || old.allocationProofs?.some(proof => !allocationProofs.includes(proof)) ||
        (old.walletProof && old.walletProof !== walletProof) || credit < BigInt(old.wallet) || paid < BigInt(old.sales) ||
        out < BigInt(old.out) || old.proofs.some(proof => !proofs.includes(proof)))) blockers.add('Chứng từ đã chốt bị thay đổi.');
      previous.delete(key);
      if (!old && src === date) bankIn += row.amountVnd;
      const ds = salesNow - BigInt(old?.sales ?? 0), dh = heldNow - BigInt(old?.held ?? 0);
      const dw = credit - BigInt(old?.wallet ?? 0), db = out - BigInt(old?.out ?? 0);
      bankOut += db;
      sales += ds;
      held += dh;
      wallet += dw;
      if (!old || ds || dh || dw || db || old.orderIds.join() !== line.orderIds.join() ||
          (old.allocationProofs && old.allocationProofs.length !== allocationProofs.length)) {
        changes.push(line);
        if (old) adjustments.push({ transactionId: key, sourceDate: src, salesDeltaVnd: String(ds),
          heldDeltaVnd: String(dh), walletDeltaVnd: String(dw) });
      }
    }
    if (rows.length < 500) break;
  }
  if (previous.size) blockers.add('Thiếu biên lai đã được chốt ở kỳ trước.');
  for (const [orderId, item] of orderTotals) {
    if (item.allocated > item.price || (item.paid && item.allocated !== item.price)) blockers.add('Số tiền gán chưa khớp giá trị đơn.');
    if (item.reversed && item.refunded + (laterPayments.get(orderId) ?? 0n) !== item.allocated) {
      blockers.add('Đơn ghi nhận đã hoàn nhưng chưa đủ chứng từ chi.');
    }
  }
  if (bankIn + lateIn - bankOut !== sales + held + wallet) blockers.add('Chênh lệch giữa tiền ròng và sổ phân bổ.');
  return { changes, adjustments, lateReceipts, lateInVnd: String(lateIn),
    bankInVnd: String(bankIn), bankOutVnd: String(bankOut), salesVnd: String(sales),
    heldVnd: String(held), walletVnd: String(wallet) };
}

@Injectable()
export class ReconciliationService {
  constructor(private readonly db: PrismaService) {}

  late(botId: bigint, actorId: bigint, date: string, input: LateInput) {
    period(date);
    return this.db.$transaction(tx => recordLateReceipt(tx, botId, actorId, date, input));
  }

  run(botId: bigint, actorId: bigint, date: string, input?: CloseInput) {
    return this.db.$transaction(tx => this.within(tx, botId, actorId, date, input),
      // A newly committed adjacent date can otherwise be invisible to a
      // transaction whose snapshot predates its acquisition of the bot lock.
      { isolationLevel: input ? 'Serializable' : 'RepeatableRead', timeout: 30_000 }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || error.meta?.code === '40001')) {
        throw new ConflictException('Kỳ đã thay đổi trong khi đối soát. Vui lòng tải lại.');
      }
      throw error;
    });
  }

  async within(tx: Tx, botId: bigint, actorId: bigint, date: string, input?: CloseInput): Promise<PeriodReport> {
    const { end, previous } = period(date);
    await assertBotAccess(tx, actorId, botId, accountingRoles);
    if (input) {
      const [lock] = await tx.$queryRaw<{ ok: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended('close/' || ${String(botId)}::text, 0)) AS ok`;
      if (!lock?.ok) throw new ConflictException('Kế toán khác đang chốt kỳ. Vui lòng tải lại.');
    }
    if (!await tx.bot.findUnique({ where: { id: botId }, select: { id: true } })) throw new NotFoundException('Bot không tồn tại.');
    const [saved] = await tx.$queryRaw<{ snapshot: { report: PeriodReport }; actor_id: bigint; request_id: string }[]>`
      SELECT snapshot, actor_id, request_id FROM reconciliation_closures WHERE bot_id = ${botId} AND period_date = ${date}::date`;
    if (saved) {
      const report = saved.snapshot.report;
      if (input && (saved.actor_id !== actorId || saved.request_id !== input.requestId.toLowerCase() ||
        input.version !== report.version || input.statementRef !== report.statementRef ||
        input.bankInVnd !== report.bankInVnd || input.bankOutVnd !== report.bankOutVnd)) {
        throw new ConflictException('Kỳ đã chốt. Không thể thay đổi kết quả đối soát.');
      }
      return report;
    }
    const [last] = await tx.$queryRaw<{ day: string }[]>`
      SELECT to_char(period_date, 'YYYY-MM-DD') AS day FROM reconciliation_closures WHERE bot_id = ${botId}
      ORDER BY period_date DESC LIMIT 1`;
    const blockers = new Set<string>();
    if (last && last.day !== previous) blockers.add('Phải chốt liên tiếp sau kỳ ' + last.day + '.');
    const { changes, ...money } = await amounts(tx, botId, date, end, blockers);
    const walletLedger = await walletPeriod(tx, botId, end);
    if (walletLedger.mismatchCount !== '0') blockers.add('Số dư ví không khớp sổ giao dịch.');
    if (walletLedger.unverifiedCount !== '0') blockers.add('Có số dư đầu kỳ chưa xác minh.');
    const commerce = await commerceSummary(tx, botId, end, blockers);
    const stock = await stockSnapshot(tx, botId);
    const stockMismatchCount = stock.filter(s => s.mismatch).length;
    if (stockMismatchCount) blockers.add('Tồn, giữ hoặc số lượng đã xuất không khớp sổ kho.');
    const version = createHash('sha256').update(JSON.stringify({ botId: String(botId), date, stock, changes, money,
      walletLedger, commerce })).digest('hex');
    const report: PeriodReport = { ...money, walletLedger, commerce, date, version, blockers: [...blockers], closed: false,
      statementRef: null, closedAt: null, stockMismatchCount, stockCount: stock.length };
    if (!input) return report;
    if (blockers.size) throw new ConflictException([...blockers].join(' '));
    if (input.version !== version) throw new ConflictException('Dữ liệu đã thay đổi. Tải lại trước khi chốt.');
    if (report.bankInVnd !== input.bankInVnd || report.bankOutVnd !== input.bankOutVnd) {
      throw new ConflictException('Chênh lệch sao kê. Kiểm tra tổng thu và chi hoàn.');
    }
    report.closed = true;
    report.closedAt = new Date().toISOString();
    report.statementRef = input.statementRef;
    const document = JSON.stringify({ report, lines: changes, stock });
    const [record] = await tx.$queryRaw<{ id: bigint }[]>`
      INSERT INTO reconciliation_closures(bot_id,actor_id,period_date,request_id,snapshot)
      VALUES (${botId},${actorId},${date}::date,${input.requestId}::uuid,${document}::jsonb)
      ON CONFLICT DO NOTHING RETURNING id`;
    if (!record) throw new ConflictException('Kỳ hoặc mã yêu cầu đã được sử dụng.');
    await tx.auditLog.create({ data: { actorId, botId, action: 'RECONCILIATION_CLOSE',
      targetType: 'reconciliation_closures', targetId: String(record.id),
      metadataRedacted: { date, version, bankInVnd: money.bankInVnd, bankOutVnd: money.bankOutVnd, stockMismatchCount } } });
    return report;
  }
}
