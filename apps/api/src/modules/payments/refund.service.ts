import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, Refund } from '@prisma/client';
import { createHash } from 'node:crypto';
import { accountingRoles, assertBotAccess } from '../../common/guards/bot-access';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { OrdersService } from '../orders/orders.service';
import { orderRefund, OrderRefundInput } from './order-refund';
import {
  bankReview, evidenceKey, lockIncomingReceipt, possibleUnlinkedCredit, relatedBankTransfers, reviewKey, suspectTransfers, validRefundReference,
} from './bank-reconciliation';
import { topupMemos } from './payment-settings';

type Tx = Prisma.TransactionClient;
type Create = { requestId: string; orderId: string | null; amountVnd: string; reason: string };
type Review = { refundId: bigint; decision: 'COMPLETED' | 'REJECTED'; reason?: string; bankRefCode?: string;
  paidAt?: string; paidAmountVnd?: string };
type Part = { orderId: string | null; orderCode: string | null; amountVnd: string; reason: string | null };
const vnDay = (date: Date) => Math.floor((date.getTime() + 7 * 3600000) / 86400000);
const pointer = (id: bigint | null) => id === null ? null : String(id);
const missing = () => new NotFoundException('Không tìm thấy chứng từ thu nội địa của bot.');
const conflict = () => new ConflictException('Phiếu hoàn không khớp dữ liệu hiện tại. Vui lòng tải lại.');
const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex');

async function loadReceipt(tx: Tx, botId: bigint, transactionId: bigint) {
  const channel = await lockIncomingReceipt(tx, botId, transactionId);
  // A second receipt may change the total allocated to an order. Serialize
  // with recordStatus and allocate before reading either status or amounts.
  await tx.$queryRaw`
    SELECT id FROM orders WHERE bot_id = ${botId} AND id IN (
      SELECT order_id FROM payment_allocations WHERE transaction_id = ${transactionId}
    ) ORDER BY id FOR UPDATE`;
  const row = await tx.paymentTransaction.findUniqueOrThrow({
    where: { id: transactionId }, include: {
      allocations: { select: { allocatedVnd: true, order: { select: {
        id: true, orderCode: true, botId: true, paymentMethod: true, status: true, totalVnd: true, paidAt: true,
      } } } }, walletDeposit: { select: { id: true } },
    },
  });
  if (row.allocations.some(a => a.order.botId !== botId)) throw conflict();
  return { ...row, channel };
}

async function receiptParts(tx: Tx, row: Awaited<ReturnType<typeof loadReceipt>>) {
  const { id: transactionId, botId, channel } = row;
  const raw = row.rawPayloadJson as Prisma.JsonObject;
  const review = bankReview(raw);
  if (row.walletDeposit || row.amountVnd <= 0n || row.matchStatus === 'DUPLICATE' ||
      (row.matchStatus === 'MATCHED' && !row.allocations.length) ||
      !raw || (Object.hasOwn(raw, reviewKey) && review?.state !== 'INDEPENDENT')) {
    throw new ConflictException('Khoản thu trùng, đã nạp ví hoặc chưa được đối soát độc lập.');
  }
  const memo = topupMemos(row.transferContent);
  if (memo.length === 1 && !(review?.state === 'INDEPENDENT' && review.unlinkedCredit) &&
      await possibleUnlinkedCredit(tx, row, { telegramUserId: BigInt(memo[0]) })) {
    throw new ConflictException('Khoản nạp có điều chỉnh cùng số tiền, cần đối chiếu.');
  }
  const related = await relatedBankTransfers(tx, channel, row, 'manual');
  const suspects = await suspectTransfers(tx, channel, {
    ...row, content: row.transferContent, code: String(raw.code ?? raw.paymentCode ?? ''), dayOnly: review?.dayOnly,
  }, transactionId);
  const others = [...related.filter(r => r.id !== transactionId && r.amountVnd === row.amountVnd), ...suspects];
  // A previous INDEPENDENT decision only covers the candidates actually
  // reviewed. A later report may point back here even with a different memo.
  const pending = raw[evidenceKey] && await tx.paymentTransaction.findFirst({
    where: { direction: 'IN', channel: { bankBin: channel.bankBin,
      accountNumber: { equals: channel.accountNumber, mode: 'insensitive' } },
      AND: [{ rawPayloadJson: { path: [reviewKey, 'state'], equals: 'PENDING' } },
        { rawPayloadJson: { path: [reviewKey, 'candidateIds'], array_contains: [String(transactionId)] } }] },
    select: { id: true },
  });
  if (pending || others.some(r => {
    const other = bankReview(r.rawPayloadJson);
    if (other?.state === 'PENDING') return true;
    return !review?.candidateIds.includes(String(r.id)) && !other?.candidateIds.includes(String(transactionId));
  })) throw new ConflictException('Có biên lai nghi trùng. Cần xác nhận độc lập trước khi lập phiếu hoàn.');

  const totals = new Map<bigint, bigint>();
  const orders = new Map(row.allocations.map(a => [a.order.id, a.order]));
  let held = row.amountVnd;
  for (const a of row.allocations) {
    if (a.order.paymentMethod !== 'BANK_TRANSFER' || a.allocatedVnd <= 0n) throw conflict();
    totals.set(a.order.id, (totals.get(a.order.id) ?? 0n) + a.allocatedVnd);
    held -= a.allocatedVnd;
  }
  if (held < 0n) throw conflict();
  const parts: Part[] = [];
  if (orders.size) {
    const ids = [...orders.keys()];
    const assignments = await tx.paymentAllocation.groupBy({
      by: ['orderId'], where: { orderId: { in: ids } }, _sum: { allocatedVnd: true },
    });
    const paidByOrder = new Map(assignments.map(a => [a.orderId, a._sum.allocatedVnd ?? 0n]));
    const logs = await tx.auditLog.findMany({
      where: { botId, action: 'ORDER_RECORD_STATUS', targetType: 'orders', targetId: { in: ids.map(String) },
        metadataRedacted: { path: ['status'], equals: 'REFUNDED' } },
      select: { targetId: true, metadataRedacted: true },
    });
    const recorded = new Map(logs.map(log => [log.targetId, (log.metadataRedacted as Prisma.JsonObject).refundedVnd]));
    for (const [orderId, order] of orders) {
      const amount = totals.get(orderId)!;
      const paid = paidByOrder.get(orderId) ?? 0n;
      if (paid < amount || paid > order.totalVnd || (order.paidAt && paid !== order.totalVnd)) throw conflict();
      const eligible = order.status === 'REFUNDED' && recorded.get(String(orderId)) === String(paid);
      parts.push({ orderId: String(orderId), orderCode: order.orderCode, amountVnd: String(amount),
        reason: eligible ? null : 'Đơn chưa có ghi nhận hoàn tiền khớp với số tiền đã phân bổ.' });
    }
  }
  if (held) parts.push({ orderId: null, orderCode: null, amountVnd: String(held), reason: null });
  return parts;
}

function validateActive(rows: Refund[], parts: Part[], amountVnd: bigint) {
  const seen = new Set<bigint | null>();
  let remaining = amountVnd;
  for (const r of rows) {
    if (r.status === 'REJECTED') continue;
    if (r.refundMethod !== 'BANK' || r.amountVnd <= 0n || seen.has(r.orderId) ||
        !parts.some(part => part.orderId === pointer(r.orderId) && String(r.amountVnd) === part.amountVnd) ||
        (r.status === 'REQUESTED' && (r.bankRefCode !== null || r.approvedById !== null)) ||
        (r.status === 'COMPLETED' && (!validRefundReference(r.bankRefCode) || !r.approvedById ||
          r.approvedById === r.requestedById))) throw conflict();
    remaining -= r.amountVnd;
    seen.add(r.orderId);
  }
  if (remaining < 0n) throw conflict();
}

async function requestRefund(tx: Tx, botId: bigint, transactionId: bigint, actorId: bigint,
  input: Create, rows: Refund[], parts: Part[]) {
  const { requestId, orderId, reason } = input;
  await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(hashtextextended(${'refund/' + botId + '/' + requestId}, 0))`;
  const [replay] = await tx.$queryRaw<{ targetId: string | null }[]>`
    SELECT target_id AS "targetId" FROM audit_logs WHERE bot_id = ${botId} AND action = 'REFUND_REQUEST'
      AND target_type = 'refunds' AND metadata_redacted->>'requestId' = ${requestId} LIMIT 1`;
  if (replay) {
    const prior = rows.find(r => String(r.id) === replay.targetId);
    if (!prior || prior.requestedById !== actorId || prior.reason !== reason ||
        pointer(prior.orderId) !== orderId || String(prior.amountVnd) !== input.amountVnd) throw conflict();
    return;
  }
  const part = parts.find(p => p.orderId === orderId);
  if (!part || part.reason || part.amountVnd !== input.amountVnd ||
      rows.some(r => r.status !== 'REJECTED' && pointer(r.orderId) === orderId)) throw conflict();
  const row = await tx.refund.create({ data: { transactionId, orderId: orderId === null ? null : BigInt(orderId),
    refundMethod: 'BANK', reason, requestedById: actorId, amountVnd: BigInt(part.amountVnd) } });
  await tx.auditLog.create({ data: { botId, actorId, action: 'REFUND_REQUEST', targetType: 'refunds',
    targetId: String(row.id), metadataRedacted: { transactionId: String(transactionId), orderId, requestId,
      amountVnd: part.amountVnd, reasonHash: fingerprint(reason) } } });
}

async function decideRefund(tx: Tx, botId: bigint, transactionId: bigint, actorId: bigint,
  input: Review, rows: Refund[], parts: Part[], receivedAt: Date) {
  const target = rows.find(r => r.id === input.refundId);
  if (!target) throw missing();
  if (target.requestedById === actorId) throw new ForbiddenException('Người lập phiếu không được tự duyệt.');
  if (input.decision === 'COMPLETED' ? !validRefundReference(input.bankRefCode) || input.reason !== undefined
    : input.decision !== 'REJECTED' || !input.reason || input.bankRefCode !== undefined) {
    throw new BadRequestException('Chứng từ hoặc lý do từ chối không hợp lệ.');
  }
  const ref = input.bankRefCode?.toUpperCase() ?? null;
  const paidAt = new Date(input.paidAt ?? '');
  if (ref && (!Number.isFinite(+paidAt) || +paidAt > Date.now() || vnDay(paidAt) < vnDay(receivedAt) ||
      input.paidAmountVnd !== String(target.amountVnd))) {
    throw new BadRequestException('Ngày chi hoặc số tiền chi thực tế không khớp phiếu hoàn.');
  }
  const targetId = String(target.id);
  const orderId = pointer(target.orderId);
  if (target.status !== 'REQUESTED') {
    if (target.approvedById !== actorId || target.status !== input.decision || target.bankRefCode !== ref) throw conflict();
    if (ref) {
      const [same] = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT refund_id AS id FROM refund_settlements WHERE refund_id = ${target.id} AND bot_id = ${botId}
          AND paid_at = ${paidAt.toISOString()}::timestamp AND paid_amount_vnd = ${target.amountVnd}
          AND proof_hash = ${fingerprint(ref)}`;
      if (!same) throw conflict();
    }
    if (!ref && !await tx.auditLog.findFirst({ where: { botId, actorId, action: 'REFUND_REJECTED', targetType: 'refunds',
      targetId, metadataRedacted: { path: ['reasonHash'], equals: fingerprint(input.reason!) } } })) throw conflict();
    return;
  }
  if (ref) {
    if (!parts.some(p => p.orderId === orderId && !p.reason)) throw conflict();
    const proof = await tx.auditLog.findFirst({ where: { botId, actorId: target.requestedById, action: 'REFUND_REQUEST',
      targetType: 'refunds', targetId }, select: { metadataRedacted: true } });
    const metadata = proof?.metadataRedacted as Prisma.JsonObject | undefined;
    if (!metadata || metadata.transactionId !== String(transactionId) || metadata.amountVnd !== String(target.amountVnd)
        || metadata.orderId !== orderId || metadata.reasonHash !== fingerprint(target.reason)) throw conflict();
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(hashtextextended(${'refund-bank/' + ref}, 0))`;
  }
  const now = new Date();
  if (ref) {
    // Equality, not ILIKE: '_' is a literal character in an outgoing reference.
    const used = await tx.$queryRaw<{ transactionId: bigint; orderId: bigint | null; status: string;
      paidAt: Date; changed: boolean }[]>`
      SELECT r.transaction_id AS "transactionId", r.order_id AS "orderId", r.status::text,
        coalesce(s.paid_at, r.updated_at) AS "paidAt", (s.approved_at IS NOT NULL AND
          (s.approved_at + interval '7 hours')::date <> (r.updated_at + interval '7 hours')::date) AS changed
      FROM refunds r LEFT JOIN refund_settlements s ON s.refund_id = r.id
      WHERE r.status <> 'REJECTED' AND upper(btrim(r.bank_ref_code)) = ${ref}`;
    if (used.some(r => r.transactionId !== transactionId || r.orderId === target.orderId ||
        r.status !== 'COMPLETED' || r.changed || vnDay(r.paidAt) !== vnDay(paidAt))) {
      throw new ConflictException('Mã chi đã sử dụng. Kiểm tra lại chứng từ ngân hàng.');
    }
  }
  const updated = await tx.refund.updateMany({ where: { id: target.id, transactionId, status: 'REQUESTED' },
    data: { status: input.decision, approvedById: actorId, bankRefCode: ref, updatedAt: now } });
  if (updated.count !== 1) throw conflict();
  if (ref) {
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(hashtextextended('close/' || ${String(botId)}::text, 0))`;
    const day = new Date(+paidAt + 7 * 3600000).toISOString().slice(0, 10);
    const [closed] = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM reconciliation_closures WHERE bot_id = ${botId} AND period_date >= ${day}::date LIMIT 1`;
    if (closed) throw new ConflictException('Ngày chi đã chốt, cần lập chứng từ điều chỉnh kỳ trước.');
    await tx.$executeRaw`
      INSERT INTO refund_settlements(refund_id,bot_id,transaction_id,paid_amount_vnd,paid_at,approved_at,accounting_date,proof_hash)
      SELECT id,${botId},transaction_id,amount_vnd,${paidAt.toISOString()}::timestamp,updated_at,${day}::date,${fingerprint(ref)}
      FROM refunds WHERE id = ${target.id}`;
  }
  await tx.auditLog.create({ data: { botId, actorId, action: 'REFUND_' + input.decision, targetType: 'refunds',
    targetId, metadataRedacted: { transactionId: String(transactionId), orderId, amountVnd: String(target.amountVnd),
      requestedById: String(target.requestedById), ...(ref ? { bankRefHash: fingerprint(ref) } : { reasonHash: fingerprint(input.reason!) }) } } });
}

@Injectable()
export class RefundService {
  constructor(private readonly db: PrismaService) {}

  order(orders: OrdersService, botId: bigint, orderId: bigint, actorId: bigint, input?: OrderRefundInput) {
    return this.db.$transaction(tx => orderRefund(tx, orders, botId, orderId, actorId, input), { timeout: 15_000 });
  }

  run(botId: bigint, transactionId: bigint, actorId: bigint, input?: Create | Review) {
    return this.db.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      const receipt = await loadReceipt(tx, botId, transactionId);
      const fetchRows = () => tx.refund.findMany({ where: { transactionId }, orderBy: { id: 'desc' } });
      const rows = await fetchRows();
      let parts: Part[] = [];
      let blockedReason: string | null = null;
      try {
        parts = await receiptParts(tx, receipt);
        validateActive(rows, parts, receipt.amountVnd);
      } catch (error) {
        // Late evidence must never authorize payment. Existing requests must
        // remain visible and rejectable, including after a lost response.
        if (!(error instanceof ConflictException) || !rows.length) throw error;
        blockedReason = error.message;
        parts = [];
      }
      if (input && 'requestId' in input) await requestRefund(tx, botId, transactionId, actorId, input, rows, parts);
      else if (input) await decideRefund(tx, botId, transactionId, actorId, input, rows, parts, receipt.occurredAt);
      const latest = input ? await fetchRows() : rows;
      const settlements = await tx.$queryRaw<{ id: bigint; paidAt: Date; approvedAt: Date; accountingDate: string }[]>`
        SELECT refund_id AS id, paid_at AS "paidAt", approved_at AS "approvedAt", accounting_date::text AS "accountingDate"
        FROM refund_settlements WHERE bot_id = ${botId} AND transaction_id = ${transactionId}`;
      const proof = new Map(settlements.map(s => [s.id, s]));
      return { transactionId: String(transactionId), amountVnd: String(receipt.amountVnd), blockedReason,
        parts: parts.map(p => {
          const reason = p.reason ?? (latest.some(r => r.status !== 'REJECTED' && pointer(r.orderId) === p.orderId)
            ? 'Phần tiền này đã có phiếu hoàn.' : null);
          return { ...p, reason, eligible: !reason };
        }),
        refunds: latest.map(r => {
          const canReview = r.status === 'REQUESTED' && r.requestedById !== actorId;
          return { ...proof.get(r.id), requestedAt: r.createdAt, id: String(r.id), orderId: pointer(r.orderId), amountVnd: String(r.amountVnd),
            status: r.status, reason: r.reason, bankRefCode: r.bankRefCode, canReview,
            canComplete: canReview && parts.some(p => p.orderId === pointer(r.orderId) && !p.reason) };
        }) };
    }, { timeout: 15000 }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2024', 'P2028', 'P2034'].includes(error.code)) {
        throw new ServiceUnavailableException('Chưa xác định được kết quả. Tải lại chứng từ và giữ nguyên mã yêu cầu khi thử lại.');
      }
      throw error;
    });
  }
}
