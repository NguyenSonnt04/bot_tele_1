import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { accountingRoles, assertBotAccess } from '../../common/guards/bot-access';
import { bankReview, lockIncomingReceipt, reviewKey } from './bank-reconciliation';

type Tx = Prisma.TransactionClient;
type Source = {
  id: bigint; channelId: bigint | null; amountVnd: bigint; occurredAt: Date; provider: string; providerTxId: string;
  channel: { bankBin: string; accountNumber: string } | null;
};
export type LateInput = {
  transactionId: string; requestId: string; amountVnd: string; statementRef: string; decision: 'REQUEST' | 'APPROVE';
};
export type LateReceipt = {
  transactionId: string; sourceDate: string; amountVnd: string; approved: boolean;
  requestId?: string; statementRef?: string; requestLogId?: string; approvalLogId?: string;
};
const request = 'LATE_RECEIPT_REQUEST';
const approve = 'LATE_RECEIPT_APPROVE';
const targetType = 'payment_transactions';
const conflict = () => new ConflictException('Biên lai, chứng từ hoặc kỳ điều chỉnh đã thay đổi. Tải lại để kiểm tra.');
const sourceDay = (d: Date) => new Date(+d + 7 * 3600000).toISOString().slice(0, 10);
function fingerprint(row: Source) {
  return createHash('sha256').update(JSON.stringify([String(row.id), String(row.channelId), row.provider,
    row.providerTxId, String(row.amountVnd), row.occurredAt.toISOString(), row.channel?.bankBin,
    row.channel?.accountNumber])).digest('hex');
}

// Audit events are append-only for the runtime role. A decision covers the exact
// receipt identity and the next open accounting date, never just the amount.
export async function lateReceipt(tx: Tx, botId: bigint, date: string, row: Source) {
  const transactionId = String(row.id);
  const document: LateReceipt = {
    transactionId, sourceDate: sourceDay(row.occurredAt), amountVnd: String(row.amountVnd), approved: false,
  };
  const events = await tx.auditLog.findMany({
    where: { botId, targetType, targetId: transactionId, action: { in: [request, approve] } },
    orderBy: { id: 'desc' }, take: 2,
    select: { id: true, actorId: true, action: true, metadataRedacted: true },
  });
  const req = events.find(e => e.action === request);
  const meta = req?.metadataRedacted as Prisma.JsonObject | undefined;
  if (!req?.actorId || !meta || meta.date !== date || meta.fingerprint !== fingerprint(row) ||
      typeof meta.requestId !== 'string' || typeof meta.statementRef !== 'string') return { document };
  document.requestId = meta.requestId;
  document.statementRef = meta.statementRef;
  document.requestLogId = String(req.id);
  const decision = events[0];
  const approval = decision.metadataRedacted as Prisma.JsonObject | null;
  if (decision.action === approve && decision.actorId && decision.actorId !== req.actorId &&
      approval?.requestLogId === document.requestLogId && approval.date === date &&
      approval.requestId === document.requestId && approval.fingerprint === meta.fingerprint &&
      approval.statementRef === document.statementRef) {
    document.approved = true;
    document.approvalLogId = String(decision.id);
  }
  return { document, requester: req.actorId, approver: document.approved ? decision.actorId : null };
}

export async function recordLateReceipt(tx: Tx, botId: bigint, actorId: bigint, date: string, input: LateInput) {
  await assertBotAccess(tx, actorId, botId, accountingRoles);
  const [lock] = await tx.$queryRaw<{ ok: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtextextended('close/' || ${String(botId)}::text, 0)) AS ok`;
  if (!lock?.ok) throw conflict();
  const id = BigInt(input.transactionId);
  await lockIncomingReceipt(tx, botId, id);
  const row = await tx.paymentTransaction.findUniqueOrThrow({
    where: { id }, include: { channel: { select: { bankBin: true, accountNumber: true } } },
  });
  if (row.amountVnd <= 0n || String(row.amountVnd) !== input.amountVnd || row.matchStatus === 'DUPLICATE' ||
      !row.rawPayloadJson || typeof row.rawPayloadJson !== 'object' || Array.isArray(row.rawPayloadJson) ||
      (Object.hasOwn(row.rawPayloadJson, reviewKey) &&
      bankReview(row.rawPayloadJson)?.state !== 'INDEPENDENT')) throw conflict();
  const src = sourceDay(row.occurredAt);
  const [open] = await tx.$queryRaw<{ ok: boolean }[]>`
    SELECT max(period_date) + 1 = ${date}::date AND ${src}::date <= max(period_date)
      AND NOT EXISTS (SELECT 1 FROM reconciliation_closures c,
        LATERAL jsonb_array_elements(c.snapshot->'lines') line
        WHERE c.bot_id = ${botId} AND line->>'transactionId' = ${String(id)}) AS ok
    FROM reconciliation_closures WHERE bot_id = ${botId}`;
  if (!open?.ok) throw conflict();
  const { document, requester, approver } = await lateReceipt(tx, botId, date, row);
  const requestId = input.requestId.toLowerCase();
  const same = document.requestId === requestId && document.statementRef === input.statementRef;
  const metadata = { date, requestId, sourceDate: src, amountVnd: input.amountVnd, statementRef: input.statementRef,
    fingerprint: fingerprint(row) };
  if (input.decision === 'REQUEST') {
    if (same && requester === actorId) return document;
    if (document.approved || await tx.auditLog.findFirst({ where: { botId, action: request, targetType,
      metadataRedacted: { path: ['requestId'], equals: requestId } }, select: { id: true } })) throw conflict();
    // Corrections to a pending request get a new id. Old approvals can never match the revision.
    await tx.auditLog.create({ data: { botId, actorId, action: request, targetType, targetId: String(id),
      metadataRedacted: metadata } });
  } else {
    if (!same || !document.requestLogId || input.decision !== 'APPROVE') throw conflict();
    if (requester === actorId) throw new ForbiddenException('Người lập không được tự duyệt điều chỉnh.');
    if (document.approved) {
      if (approver === actorId) return document;
      throw conflict();
    }
    await tx.auditLog.create({ data: { botId, actorId, action: approve, targetType, targetId: String(id),
      metadataRedacted: { ...metadata, requestLogId: document.requestLogId } } });
  }
  return (await lateReceipt(tx, botId, date, row)).document;
}
