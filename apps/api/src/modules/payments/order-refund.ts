import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Order, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { accountingRoles, assertBotAccess } from '../../common/guards/bot-access';
import type { OrdersService } from '../orders/orders.service';
import { binanceInvoice, binanceReference } from './binance-history';
import { postWallet } from './wallet-ledger';

type Tx = Prisma.TransactionClient;
type NewRequest = { requestId: string; amountVnd: string; reason: string };
type Decision = { refundId: bigint; decision: 'COMPLETED' | 'REJECTED'; reason?: string;
  payoutRef?: string; paidAmountUsdt?: string; paidAt?: string };
export type OrderRefundInput = NewRequest | Decision;
const conflict = () => new ConflictException('Đơn hoặc chứng từ hoàn đã thay đổi. Kiểm tra lại trước khi tiếp tục.');
const malformed = () => new BadRequestException('Thiếu hoặc sai thông tin phiếu hoàn.');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const missing = () => new NotFoundException('Không tìm thấy đơn của bot.');

export async function orderRefund(tx: Tx, orders: OrdersService, botId: bigint, orderId: bigint, actor: bigint,
  input?: OrderRefundInput) {
  await assertBotAccess(tx, actor, botId, accountingRoles);
  const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM orders WHERE id = ${orderId} AND bot_id = ${botId} FOR UPDATE`;
  if (!locked) throw missing();
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
  if (input && 'requestId' in input) {
    if (String(order.totalVnd) !== input.amountVnd || !input.reason.trim()) throw conflict();
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(hashtextextended(${'refund/' + botId + '/' + input.requestId}, 0))`;
  } else if (input) {
    if (input.decision === 'REJECTED' ? !input.reason?.trim() || input.payoutRef || input.paidAt || input.paidAmountUsdt
      : input.decision !== 'COMPLETED' || input.reason !== undefined) throw malformed();
  }
  if (order.paymentMethod === 'BINANCE_USDT') return usdtRefund(tx, order, actor, input);
  if (order.paymentMethod !== 'POINTS') throw missing();
  const [paid] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM wallet_ledger WHERE bot_id = ${botId} AND bot_user_id = ${order.botUserId}
      AND order_id = ${orderId} AND kind = 'TELEGRAM_PURCHASE' AND delta_vnd = ${-order.totalVnd}`;
  const [active] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM job_outbox WHERE bot_id = ${botId} AND payload_json->>'orderId' = ${String(orderId)}
      AND status IN ('PENDING','PROCESSING')
      AND job_type IN ('SUPPLIER_PURCHASE','DELIVER_ORDER','DELIVER_SUPPLIER_ORDER','DELIVER_WARRANTY_SWAP') LIMIT 1`;
  const eligible = !!paid && !!order.paidAt && order.totalVnd > 0n && !active &&
    ['DELIVERED','PAID','EXCEPTION'].includes(order.status);
  const load = () => tx.refund.findMany({ where: { orderId }, orderBy: { id: 'desc' } });
  const rows = await load();
  const open = rows.filter(r => r.status !== 'REJECTED');
  if (input && 'requestId' in input) {
    const previous = await tx.auditLog.findFirst({ where: { botId, action: 'WALLET_REFUND_REQUEST',
      metadataRedacted: { path: ['requestId'], equals: input.requestId } } });
    if (previous) {
      if (previous.actorId !== actor || !rows.some(r => String(r.id) === previous.targetId &&
          r.reason === input.reason && String(r.amountVnd) === input.amountVnd)) throw conflict();
    } else {
      if (!eligible || open.length) throw conflict();
      const row = await tx.refund.create({ data: { orderId, requestedById: actor, refundMethod: 'POINTS',
        reason: input.reason, amountVnd: order.totalVnd } });
      await tx.auditLog.create({ data: { actorId: actor, botId, action: 'WALLET_REFUND_REQUEST',
        targetType: 'refunds', targetId: String(row.id), metadataRedacted: { orderId: String(orderId),
          amountVnd: input.amountVnd, reasonHash: hash(input.reason), requestId: input.requestId, debitId: String(paid.id) } } });
    }
  } else if (input) {
    if (input.paidAmountUsdt || input.paidAt || input.payoutRef) throw malformed();
    const r = rows.find(row => row.id === input.refundId && row.refundMethod === 'POINTS');
    if (!r) throw missing();
    if (r.requestedById === actor) throw new ForbiddenException('Người lập phiếu không được tự duyệt.');
    if (r.status !== 'REQUESTED') {
      if (r.status !== input.decision || r.approvedById !== actor || (input.reason && !await tx.auditLog.findFirst({
        where: { botId, actorId: actor, action: 'WALLET_REFUND_REJECTED', targetId: String(r.id),
          metadataRedacted: { path: ['reasonHash'], equals: hash(input.reason) } },
      }))) throw conflict();
    } else {
      if (input.decision === 'COMPLETED') {
        if (!eligible || open.length !== 1 || r.amountVnd !== order.totalVnd || r.transactionId !== null) throw conflict();
        const request = await tx.auditLog.findFirst({ where: { botId, actorId: r.requestedById,
          action: 'WALLET_REFUND_REQUEST', targetType: 'refunds', targetId: String(r.id) } });
        const entry = request?.metadataRedacted as Prisma.JsonObject | undefined;
        if (!entry || entry.orderId !== String(orderId) || entry.debitId !== String(paid.id) ||
            entry.amountVnd !== String(r.amountVnd) || entry.reasonHash !== hash(r.reason)) throw conflict();
        await orders.recordStatusWithin(tx, orderId, actor, order.status, 'REFUNDED');
        const user = await tx.botUser.update({ where: { id: order.botUserId, botId },
          data: { pointsBalance: { increment: r.amountVnd } }, select: { pointsBalance: true } });
        await postWallet(tx, { botId, userId: order.botUserId, orderId, refundId: r.id, kind: 'WALLET_REFUND',
          delta: r.amountVnd, after: user.pointsBalance, reason: r.reason, actorId: actor, key: 'refund/' + r.id });
      }
      const changed = await tx.refund.updateMany({ where: { id: r.id, orderId, status: 'REQUESTED' },
        data: { approvedById: actor, status: input.decision } });
      if (changed.count !== 1) throw conflict();
      await tx.auditLog.create({ data: { botId, actorId: actor, action: 'WALLET_REFUND_' + input.decision,
        targetType: 'refunds', targetId: String(r.id), metadataRedacted: { orderId: String(orderId),
          amountVnd: String(r.amountVnd), ...(input.reason ? { reasonHash: hash(input.reason) } : {}) } } });
    }
  }
  const latest = input ? await load() : rows;
  return { method: 'POINTS', eligible: eligible && !latest.some(r => r.status !== 'REJECTED'),
    refunds: latest.filter(r => r.refundMethod === 'POINTS').map(r => ({
      id: String(r.id), status: r.status, reason: r.reason, amountVnd: String(r.amountVnd), requestedAt: r.createdAt,
      canReview: r.status === 'REQUESTED' && r.requestedById !== actor,
    })) };
}

type UsdtRow = { id: bigint; requester: bigint; amountVnd: string; reason: string; status: string;
  requestId: string; approver: bigint | null; proof: string | null; paidAt: Date | null; rejection: string | null };

async function usdtRefund(tx: Tx, order: Order, actor: bigint, input?: OrderRefundInput) {
  const { id: orderId, botId } = order, invoice = binanceInvoice(order);
  const lines = await tx.paymentAllocation.findMany({ where: { orderId }, include: {
    transaction: { include: { walletDeposit: true, _count: { select: { allocations: true } } } } } });
  const receipt = lines[0]?.transaction, raw = receipt?.rawPayloadJson as Prisma.JsonObject | null;
  const amount = invoice?.usdtAmount;
  const eligible = !!invoice && !!amount && /^\d{1,24}(?:\.\d{1,18})?$/.test(amount) &&
    new Prisma.Decimal(amount).gt(0) && order.status === 'REFUNDED' && !!order.paidAt && order.totalVnd > 0n &&
    lines.length === 1 && lines[0].allocatedVnd === order.totalVnd && receipt.botId === botId &&
    receipt.provider === 'BINANCE' && receipt.direction === 'IN' && receipt.matchStatus === 'MATCHED' &&
    !receipt.walletDeposit && receipt._count.allocations === 1 && receipt.amountVnd === order.totalVnd &&
    raw?.verified === true && raw.usdtAmount === amount && raw.method === invoice.method &&
    !!await tx.auditLog.findFirst({ where: { botId, targetType: 'orders', targetId: String(orderId),
      action: 'ORDER_RECORD_STATUS', metadataRedacted: { path: ['refundMethod'], equals: 'BINANCE_USDT' } } });
  const load = () => tx.$queryRaw<UsdtRow[]>`
    SELECT r.id, r.actor_id AS requester, r.amount_vnd::text AS "amountVnd", r.reason, r.request_id::text AS "requestId",
      coalesce(d.status,r.status) AS status, d.actor_id AS approver, d.proof_hash AS proof, d.paid_at AS "paidAt", d.reason AS rejection
    FROM usdt_refund_events r LEFT JOIN usdt_refund_events d ON d.original_id = r.id
    WHERE r.bot_id = ${botId} AND r.order_id = ${orderId} AND r.status = 'REQUESTED' ORDER BY r.id DESC`;
  const rows = await load();
  if (input && 'requestId' in input) {
    const previous = rows.find(r => r.requestId === input.requestId);
    if (previous) {
      if (previous.requester !== actor || previous.reason !== input.reason || previous.amountVnd !== input.amountVnd) throw conflict();
    } else {
      if (!eligible || rows.some(r => r.status !== 'REJECTED')) throw conflict();
      const saved = await tx.$executeRaw`
        INSERT INTO usdt_refund_events(bot_id,order_id,transaction_id,actor_id,amount_usdt,amount_vnd,status,reason,request_id)
        VALUES (${botId},${orderId},${receipt.id},${actor},${amount}::numeric,${order.totalVnd},'REQUESTED',
          ${input.reason},${input.requestId}::uuid) ON CONFLICT DO NOTHING`;
      if (!saved) throw conflict();
    }
  } else if (input) {
    const target = rows.find(r => r.id === input.refundId);
    if (!target) throw missing();
    if (target.requester === actor) throw new ForbiddenException('Người lập phiếu không được tự duyệt.');
    let proof: string | null = null, paidAt: Date | null = null;
    if (input.decision === 'COMPLETED') {
      if (!eligible || !invoice?.method || !input.paidAt || !input.payoutRef || !input.paidAmountUsdt ||
          !/^\d{1,24}(?:\.\d{1,18})?$/.test(input.paidAmountUsdt) ||
          !new Prisma.Decimal(input.paidAmountUsdt).eq(amount!)) throw malformed();
      paidAt = new Date(input.paidAt);
      if (!Number.isFinite(+paidAt) || +paidAt > Date.now() || paidAt < receipt.occurredAt) throw malformed();
      const reference = binanceReference(invoice.method, input.payoutRef);
      if (await tx.paymentTransaction.findFirst({ where: { provider: 'BINANCE',
        providerTxId: { equals: invoice.method + ':' + reference, mode: 'insensitive' } } })) throw conflict();
      proof = hash(reference.toUpperCase());
    }
    if (target.status !== 'REQUESTED') {
      if (target.status !== input.decision || target.approver !== actor || target.proof !== proof ||
        target.paidAt?.getTime() !== paidAt?.getTime() || target.rejection !== (input.reason ?? null)) throw conflict();
    } else {
      if (paidAt) {
        await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(hashtextextended('close/' || ${String(botId)}::text, 0))`;
        const day = new Date(+paidAt + 7 * 3600000).toISOString().slice(0, 10);
        const [closed] = await tx.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM reconciliation_closures WHERE bot_id = ${botId} AND period_date >= ${day}::date LIMIT 1`;
        if (closed) throw new ConflictException('Ngày chi USDT đã chốt, cần đối chiếu chứng từ điều chỉnh kỳ trước.');
      }
      const saved = await tx.$executeRaw`
        INSERT INTO usdt_refund_events(bot_id,order_id,transaction_id,actor_id,amount_usdt,amount_vnd,status,reason,original_id,proof_hash,paid_at)
        SELECT bot_id,order_id,transaction_id,${actor},amount_usdt,amount_vnd,${input.decision},${input.reason ?? null}::text,
          id,${proof}::text,${paidAt?.toISOString() ?? null}::timestamp FROM usdt_refund_events WHERE id = ${target.id}
          AND (${input.decision} = 'REJECTED' OR (transaction_id = ${receipt?.id ?? null}::bigint
            AND amount_usdt = ${amount ?? null}::numeric AND amount_vnd = ${order.totalVnd}))
        ON CONFLICT DO NOTHING`;
      if (!saved) throw conflict();
    }
  }
  const latest = input ? await load() : rows;
  return { method: 'BINANCE_USDT', amountUsdt: amount, eligible: eligible && !latest.some(r => r.status !== 'REJECTED'),
    refunds: latest.map(r => ({ id: String(r.id), status: r.status, reason: r.reason, amountVnd: r.amountVnd,
      paidAt: r.paidAt, canReview: r.status === 'REQUESTED' && r.requester !== actor })) };
}
