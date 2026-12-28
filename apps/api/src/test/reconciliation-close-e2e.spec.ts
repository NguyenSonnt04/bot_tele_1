import { afterAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../common/prisma/prisma.service';
import { databaseReady } from '../modules/health/database-readiness';
import { ReconciliationService } from '../modules/payments/reconciliation.service';
import { recordLateReceipt } from '../modules/payments/late-receipt';
import type { Prisma } from '@prisma/client';

const db = new PrismaService();
const second = new PrismaService();
afterAll(async () => { await Promise.all([db.$disconnect(), second.$disconnect()]); });

const period = '2025-04-29';
const occurredAt = new Date(period + 'T04:00:00Z');
async function setup(tx: Prisma.TransactionClient, amountVnd: bigint, allocatedVnd: bigint,
  status: 'PENDING_PAYMENT' | 'EXPIRED' | 'CANCELLED' | 'REFUNDED') {
  const { id: botId } = await tx.bot.create({ data: {
    name: 'T21 partial receipt', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
  } });
  const admin = (role: 'OWNER' | 'ACCOUNTANT') => tx.adminUser.create({ data: {
    username: randomUUID(), passwordHash: 'unused', permissions: { create: { botId, role } },
  } });
  const { id: owner } = await admin('OWNER'), { id: actor } = await admin('ACCOUNTANT');
  const { id: botUserId } = await tx.botUser.create({ data: { botId, telegramUserId: 123n } });
  const { id: channelId } = await tx.paymentChannel.create({ data: {
    botId, provider: 'BANK', bankBin: '970416', bankCode: 'ACB', accountNumber: '990' + botId, accountHolder: 'TEST',
  } });
  const { id: productId } = await tx.product.create({ data: { botId, name: 'SKU', priceVnd: 25000n } });
  const { id: transactionId } = await tx.paymentTransaction.create({ data: { botId, channelId,
    provider: 'BANK', providerTxId: randomUUID(), transferContent: 'test', rawPayloadJson: {}, occurredAt, amountVnd } });
  const { id: orderId } = await tx.order.create({ data: { botId, botUserId, productId, quantity: 1, status,
    orderCode: randomUUID(), productSnapshotJson: { stockMode: 'ACCOUNT_POOL' }, unitPriceVnd: 25000n, totalVnd: 25000n,
    createdAt: occurredAt, paymentChannelId: channelId,
    allocations: { create: { transactionId, allocatedVnd, createdAt: occurredAt } },
  } });
  const refund = (value: bigint, part: bigint | null = null, bankRefCode = 'FT-REF') =>
    tx.refund.create({ data: { transactionId, orderId: part, amountVnd: value, requestedById: owner, approvedById: actor,
      status: 'COMPLETED', bankRefCode, refundMethod: 'BANK', reason: 'fixture', createdAt: occurredAt, updatedAt: occurredAt } });
  const service = new ReconciliationService(db);
  const preview = (day = period) => service.within(tx, botId, actor, day);
  const submit = ({ version, bankInVnd, bankOutVnd }: Awaited<ReturnType<typeof preview>>) =>
    service.within(tx, botId, actor, period, { version, bankInVnd, bankOutVnd, statementRef: 'ST-1', requestId: randomUUID() });
  const blocked = async (fragment: string) => {
    const report = await preview();
    expect(report.blockers.join()).toContain(fragment);
    await expect(submit(report)).rejects.toMatchObject({ status: 409 });
    expect(await tx.reconciliationClosure.count({ where: { botId } })).toBe(0);
    expect(await tx.auditLog.count({ where: { botId, action: 'RECONCILIATION_CLOSE' } })).toBe(0);
  };
  return { botId, botUserId, channelId, transactionId, productId, orderId, refund, preview, submit, blocked, actor, owner };
}

async function isolated(test: (tx: Prisma.TransactionClient) => Promise<void>) {
  const rollback = new Error('discard isolated T21 fixture');
  try {
    await db.$transaction(async tx => {
      await test(tx);
      throw rollback;
    }, { isolationLevel: 'RepeatableRead', timeout: 30_000 });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}

it('F07 posts an independently approved late receipt once without inflating the next bank statement', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 10000n, 10000n, 'EXPIRED');
    const original = await f.submit(await f.preview());
    const d2 = '2025-04-30';
    const receipt = await tx.paymentTransaction.create({ data: {
      botId: f.botId, channelId: f.channelId, provider: 'BANK', providerTxId: randomUUID(),
      transferContent: 'late', occurredAt, rawPayloadJson: {}, amountVnd: 15000n,
    } });
    const input = { transactionId: String(receipt.id), amountVnd: '15000', statementRef: 'CORR-20250429-01',
      requestId: randomUUID(), decision: 'REQUEST' as const };
    expect((await f.preview(d2)).blockers.join()).toContain('giao dịch đến muộn');
    const ask = () => recordLateReceipt(tx, f.botId, f.actor, d2, input);
    expect(await ask()).toEqual(await ask());
    const approval = { ...input, decision: 'APPROVE' as const };
    await expect(recordLateReceipt(tx, f.botId, f.actor, d2, approval)).rejects.toMatchObject({ status: 403 });
    await expect(recordLateReceipt(tx, f.botId, f.owner, d2, { ...approval, amountVnd: '15001' }))
      .rejects.toMatchObject({ status: 409 });
    await expect(recordLateReceipt(tx, f.botId, f.owner, d2, { ...approval, statementRef: 'OTHER' }))
      .rejects.toMatchObject({ status: 409 });
    const approve = () => recordLateReceipt(tx, f.botId, f.owner, d2, approval);
    expect(await approve()).toEqual(await approve());
    const preview = await f.preview(d2);
    expect(preview).toMatchObject({ blockers: [], bankInVnd: '0', lateInVnd: '15000', heldVnd: '15000',
      lateReceipts: [{ transactionId: String(receipt.id), approved: true, requestId: input.requestId }] });
    const close = await new ReconciliationService(db).within(tx, f.botId, f.owner, d2, {
      bankInVnd: '0', bankOutVnd: '0', statementRef: 'D2-ST', version: preview.version, requestId: randomUUID(),
    });
    expect(close.closed).toBe(true);
    expect(await f.preview()).toEqual(original);
    expect(await f.preview('2025-05-01')).toMatchObject({ blockers: [], bankInVnd: '0', lateInVnd: '0', heldVnd: '0' });
    await expect(ask()).rejects.toMatchObject({ status: 409 });
  });
});

it('F05 distinguishes evidence of no issue from disappeared stock after refund', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 25000n, 25000n, 'REFUNDED');
    await tx.order.update({ where: { id: f.orderId }, data: { paidAt: occurredAt } });
    await f.refund(25000n, f.orderId);
    await f.blocked('sổ kho');
    const audit = { botId: f.botId, targetType: 'orders', targetId: String(f.orderId), createdAt: occurredAt };
    await tx.auditLog.create({ data: { ...audit, action: 'PAID_POOL_NOT_ISSUED',
      metadataRedacted: { productId: String(f.productId), quantity: 1, amountVnd: '25000', previousStatus: 'EXPIRED' } } });
    await tx.auditLog.create({ data: { ...audit, action: 'ORDER_RECORD_STATUS', actorId: f.actor,
      metadataRedacted: { previousStatus: 'EXCEPTION', status: 'REFUNDED', refundedVnd: '25000' } } });
    const report = await f.preview();
    expect(report).toMatchObject({ bankOutVnd: '25000', stockMismatchCount: 0, blockers: [] });
    await tx.$executeRaw`SAVEPOINT issued`;
    await tx.jobOutbox.create({ data: { botId: f.botId, jobType: 'DELIVER_ORDER',
      payloadJson: { orderId: String(f.orderId) } } });
    await f.blocked('sổ kho');
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT issued`;
    await tx.order.update({ where: { id: f.orderId }, data: { deliveredAt: occurredAt } });
    await f.blocked('sổ kho');
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT issued`;
    expect((await f.submit(report)).closed).toBe(true);
  });
});

it.each(['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'] as const)(
  'T21 never refunds an assigned 10,000 VND as excess on a 25,000 VND %s order', async status => {
    await isolated(async tx => {
      const f = await setup(tx, 10000n, 10000n, status);
      expect(await f.preview()).toMatchObject({ bankInVnd: '10000', heldVnd: '10000', salesVnd: '0', blockers: [] });
      const invalid = await f.refund(10000n);
      await f.blocked('chưa phân bổ');
      await tx.refund.update({ where: { id: invalid.id }, data: { orderId: f.orderId, updatedAt: occurredAt } });
      await f.blocked('trạng thái đơn');
    });
  });

it('T21 distinguishes the actual excess down to one dong and rejects split or invalid evidence', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 15000n, 10000n, 'EXPIRED');
    const row = await f.refund(5001n);
    await f.blocked('chưa phân bổ');
    await tx.refund.update({ where: { id: row.id }, data: { amountVnd: 4999n, updatedAt: occurredAt } });
    await f.blocked('chưa phân bổ');
    await tx.$executeRaw`SAVEPOINT split_ref`;
    await f.refund(1n, null, 'FT-B');
    await f.blocked('nhiều phiếu hoàn');
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT split_ref`;
    await tx.refund.update({ where: { id: row.id }, data: { amountVnd: 5000n, bankRefCode: '000', updatedAt: occurredAt } });
    await f.blocked('thiếu chứng từ');
    await tx.refund.update({ where: { id: row.id }, data: { bankRefCode: 'FT-02', updatedAt: occurredAt } });
    const valid = await f.preview();
    expect(valid).toMatchObject({ bankInVnd: '15000', bankOutVnd: '5000', heldVnd: '10000', salesVnd: '0', blockers: [] });
    expect((await f.submit(valid)).closed).toBe(true);
  });
});

it('T21 accepts a refunded shortfall only with a separate full proof per part', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 15000n, 10000n, 'REFUNDED');
    await f.refund(5000n);
    await f.blocked('chưa đủ chứng từ');
    const orderRefund = await f.refund(9999n, f.orderId);
    await f.blocked('phân bổ cho đơn');
    await tx.refund.update({ where: { id: orderRefund.id }, data: { amountVnd: 10000n, updatedAt: occurredAt } });
    const report = await f.preview();
    expect(report).toMatchObject({ bankInVnd: '15000', bankOutVnd: '15000', salesVnd: '0', heldVnd: '0', blockers: [] });
    expect((await f.submit(report)).closed).toBe(true);
  });
});

it('T21 rejects a refund on a wallet receipt, even without any order allocation', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 10000n, 10000n, 'EXPIRED');
    await tx.paymentAllocation.deleteMany({ where: { transactionId: f.transactionId } });
    await tx.walletDeposit.create({ data: {
      botUserId: f.botUserId, channelId: f.channelId, transactionId: f.transactionId, createdAt: occurredAt, amountVnd: 10000n,
    } });
    expect(await f.preview()).toMatchObject({ bankInVnd: '10000', walletVnd: '10000', heldVnd: '0', blockers: [] });
    await f.refund(10000n);
    await f.blocked('nạp ví');
  });
});

it('T21 signs the allocation even when editing it cannot change accounting totals', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 10000n, 9999n, 'EXPIRED');
    const old = await f.preview();
    const edit = (allocatedVnd: bigint) => tx.paymentAllocation.updateMany({
      where: { transactionId: f.transactionId }, data: { allocatedVnd },
    });
    await edit(10000n);
    const current = await f.preview();
    expect(current.heldVnd).toBe(old.heldVnd);
    expect(current.version).not.toBe(old.version);
    await expect(f.submit(old)).rejects.toMatchObject({ status: 409 });
    const saved = await f.submit(current);
    await edit(9999n);
    expect((await f.preview('2025-04-30')).blockers.join()).toContain('đã chốt bị thay đổi');
    expect(await f.preview()).toEqual(saved);
  });
});

it('T21 reconciles free referral inventory without requiring a fictitious receipt', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 10000n, 10000n, 'EXPIRED');
    const reward = await tx.order.create({ data: { botId: f.botId, botUserId: f.botUserId, productId: f.productId,
      quantity: 1, status: 'PAID', orderCode: 'REF-' + f.botId + '-A', productSnapshotJson: { stockMode: 'ACCOUNT_POOL' },
      unitPriceVnd: 0n, totalVnd: 0n, paidAt: occurredAt, createdAt: occurredAt } });
    await f.blocked('sổ kho');
    await tx.productAccount.create({ data: { botId: f.botId, productId: f.productId, orderId: reward.id,
      status: 'SOLD', soldAt: occurredAt, credentialEncrypted: 'fixture',
      credentialHash: randomUUID().replaceAll('-', '').repeat(2), searchHint: 'test' } });
    expect(await f.preview()).toMatchObject({ bankInVnd: '10000', salesVnd: '0', heldVnd: '10000', blockers: [] });
  });
});

it('T21 detects missing partner stock even when the product counters still agree', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 10000n, 10000n, 'EXPIRED');
    const partner = await tx.partnerAccount.create({ data: { botId: f.botId, name: 'T21 partner' } });
    const sale = await tx.partnerOrder.create({ data: { partnerId: partner.id, productId: f.productId,
      quantity: 1, orderCode: randomUUID(), idempotencyKey: randomUUID(), sku: String(f.productId),
      unitPriceVnd: 25000n, totalVnd: 25000n } });
    await f.blocked('sổ kho');
    await tx.productAccount.create({ data: { botId: f.botId, productId: f.productId, partnerOrderId: sale.id,
      status: 'SOLD', soldAt: occurredAt, credentialEncrypted: 'fixture',
      credentialHash: randomUUID().replaceAll('-', '').repeat(2), searchHint: 'test' } });
    expect((await f.preview()).blockers).toEqual([]);
  });
});

it('T21 catches a missing match and an outgoing movement misused as a refund source', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 10000n, 10000n, 'EXPIRED');
    const where = { id: f.transactionId };
    await tx.paymentAllocation.deleteMany({ where: { transactionId: f.transactionId } });
    await tx.paymentTransaction.update({ where, data: { matchStatus: 'MATCHED' } });
    await f.blocked('thiếu phân bổ');
    await tx.paymentTransaction.update({ where, data: { direction: 'OUT' } });
    await f.refund(10000n);
    await f.blocked('không có biên lai hợp lệ');
  });
});

it('T21 blocks backdated adjustments after a close without mutating the original snapshot', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 15000n, 10000n, 'EXPIRED');
    const saved = await f.submit(await f.preview());
    await tx.$executeRaw`SAVEPOINT backdated`;
    await f.refund(5000n);
    expect((await f.preview('2025-04-30')).blockers.join()).toContain('Chứng từ chi mới mang ngày');
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT backdated`;
    await tx.paymentAllocation.create({ data: { transactionId: f.transactionId, orderId: f.orderId,
      allocatedVnd: 1n, createdAt: occurredAt } });
    expect((await f.preview('2025-04-30')).blockers.join()).toContain('Phân bổ mới mang ngày');
    expect(await f.preview()).toEqual(saved);
  });
});

it('T21 keeps exact BigInt totals and detects a reused bank reference across 500-row pages', async () => {
  await isolated(async tx => {
    const f = await setup(tx, 15000n, 10000n, 'EXPIRED');
    await f.refund(5000n, null, 'FT-PAGE');
    const amountVnd = 9007199254740993n;
    await tx.paymentTransaction.createMany({ data: Array.from({ length: 500 }, () => ({
      botId: f.botId, channelId: f.channelId, provider: 'BANK' as const, providerTxId: randomUUID(),
      transferContent: 'T21', rawPayloadJson: {}, occurredAt, amountVnd,
    })) });
    const total = amountVnd * 500n + 15000n;
    expect(await f.preview()).toMatchObject({ bankInVnd: String(total), bankOutVnd: '5000',
      heldVnd: String(total - 5000n), salesVnd: '0', blockers: [] });
    const last = await tx.paymentTransaction.findFirstOrThrow({ where: { botId: f.botId }, orderBy: { id: 'desc' } });
    const first = await tx.refund.findFirstOrThrow({ where: { transactionId: f.transactionId } });
    await tx.refund.create({ data: { transactionId: last.id, amountVnd, requestedById: first.requestedById,
      approvedById: first.approvedById, status: 'COMPLETED', refundMethod: 'BANK', reason: 'test',
      bankRefCode: 'ft-page', createdAt: occurredAt, updatedAt: occurredAt } });
    await f.blocked('Mã chi hoàn');
  });
}, 20000);

it('T21 closes balanced periods once, protects prior evidence and links the next refund and late match', async () => {
  const service = new ReconciliationService(db);
  const rollback = new Error('discard isolated fixture');
  const d1 = '2025-04-29', d2 = '2025-04-30';
  const first = new Date(d1 + 'T04:00:00Z'), next = new Date(d2 + 'T05:00:00Z');
  await expect(db.$transaction(async tx => {
    const [schema] = await tx.$queryRaw<{ installed: boolean }[]>`
      SELECT to_regclass('reconciliation_closures') IS NOT NULL AS installed`;
    if (!schema.installed) {
      const sql = readFileSync(resolve(__dirname, '../../prisma/add-reconciliation-close.sql'), 'utf8');
      for (const stmt of sql.split('-- statement-breakpoint')) await tx.$executeRawUnsafe(stmt);
    }
    expect(await databaseReady(tx, true)).toBe(true);
    await tx.$executeRaw`SAVEPOINT check_protection`;
    await tx.$executeRaw`ALTER TABLE reconciliation_closures DISABLE TRIGGER trg_reconciliation_immutable`;
    expect(await databaseReady(tx, true)).toBe(false);
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT check_protection`;
    const { id: botId } = await tx.bot.create({ data: {
      name: 'T21 fixture', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
    } });
    async function admin(role: 'ACCOUNTANT' | 'OWNER' | 'SUPPORT') {
      return (await tx.adminUser.create({ data: { username: randomUUID(), passwordHash: 'unused',
        permissions: { create: { botId, role } } } })).id;
    }
    const actor = await admin('ACCOUNTANT'), owner = await admin('OWNER'), support = await admin('SUPPORT');
    const preview = (date: string) => service.within(tx, botId, actor, date);
    await expect(service.within(tx, botId, support, d1)).rejects.toMatchObject({ status: 403 });
    await expect(service.within(tx, botId + 1n, actor, d1)).rejects.toMatchObject({ status: 403 });
    await expect(preview('2025-02-29')).rejects.toMatchObject({ status: 400 });
    await expect(preview('2999-12-31')).rejects.toMatchObject({ status: 400 });
    const { id: botUserId } = await tx.botUser.create({ data: { botId, telegramUserId: 123n } });
    const { id: channelId } = await tx.paymentChannel.create({ data: {
      botId, provider: 'BANK', bankBin: '970416', bankCode: 'ACB', accountNumber: '990' + botId, accountHolder: 'TEST',
    } });
    const { id: productId } = await tx.product.create({ data: { botId, name: 'SKU', priceVnd: 25000n } });
    const receipt = (amountVnd: bigint) => tx.paymentTransaction.create({ data: { botId, channelId,
      provider: 'BANK', providerTxId: randomUUID(), transferContent: 'test', rawPayloadJson: {}, occurredAt: first, amountVnd } });
    const paid = await receipt(30000n), late = await receipt(25000n), topup = await receipt(10000n);
    await tx.walletDeposit.create({ data: {
      botUserId, channelId, transactionId: topup.id, createdAt: first, amountVnd: 10000n,
    } });
    const sale = async (transactionId: bigint, paidAt: Date) => {
      const order = await tx.order.create({ data: { botId, botUserId, productId, quantity: 1, orderCode: randomUUID(),
        productSnapshotJson: { stockMode: 'ACCOUNT_POOL' }, status: 'DELIVERED', unitPriceVnd: 25000n, totalVnd: 25000n,
        paidAt, deliveredAt: paidAt, paymentChannelId: channelId,
        allocations: { create: { transactionId, allocatedVnd: 25000n, createdAt: paidAt } } } });
      await tx.productAccount.create({ data: { botId, productId, orderId: order.id, status: 'SOLD', soldAt: paidAt,
        credentialEncrypted: 'fixture', credentialHash: randomUUID().replaceAll('-', '').repeat(2), searchHint: 'test' } });
      return order.id;
    };
    const orderId = await sale(paid.id, first);
    const before = await preview(d1);
    expect(before).toMatchObject({ closed: false, salesVnd: '25000', heldVnd: '30000', walletVnd: '10000',
      bankInVnd: '65000', bankOutVnd: '0', blockers: [] });
    const close = { bankInVnd: '65000', bankOutVnd: '0', statementRef: 'FT-1', version: before.version, requestId: randomUUID() };
    const submit = (patch: Partial<typeof close>) => service.within(tx, botId, actor, d1, { ...close, ...patch });
    await expect(submit({ bankInVnd: '65001' })).rejects.toMatchObject({ status: 409 });
    await expect(submit({ version: 'a'.repeat(64) })).rejects.toMatchObject({ status: 409 });
    await tx.product.update({ where: { id: productId }, data: { availableCount: 1 } });
    expect((await preview(d1)).stockMismatchCount).toBe(1);
    await expect(submit({})).rejects.toMatchObject({ status: 409 });
    await tx.product.update({ where: { id: productId }, data: { availableCount: 0 } });
    await tx.$executeRaw`SAVEPOINT retrospective`;
    await tx.order.update({ where: { id: orderId }, data: { status: 'REFUNDED' } });
    await tx.auditLog.create({ data: { actorId: owner, botId, action: 'ORDER_RECORD_STATUS', targetType: 'orders',
      targetId: String(orderId), createdAt: next, metadataRedacted: { status: 'REFUNDED' } } });
    // Money uses the Vietnamese day cutoff, stock uses the current warehouse.
    // A refunded but still SOLD credential is an error even on this preview.
    expect((await preview(d1)).stockMismatchCount).toBe(1);
    await tx.productAccount.updateMany({ where: { orderId }, data: { status: 'DEFECTIVE' } });
    expect((await preview(d1)).blockers).toEqual([]);
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT retrospective`;
    const saved = await submit({});
    expect(saved.closed).toBe(true);
    expect(await submit({})).toEqual(saved);
    await expect(submit({ statementRef: 'FT-2' })).rejects.toMatchObject({ status: 409 });
    await expect(service.within(tx, botId, owner, d1, close)).rejects.toMatchObject({ status: 409 });
    // A competing session cannot take the lock held by this transaction. Do not
    // commit the fixture or disable database immutability to tear down the test.
    const [other] = await second.$queryRaw<{ ok: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended('close/' || ${String(botId)}::text, 0)) AS ok`;
    expect(other.ok).toBe(false);
    await tx.order.update({ where: { id: orderId }, data: { status: 'REFUNDED' } });
    await tx.productAccount.updateMany({ where: { orderId }, data: { status: 'DEFECTIVE' } });
    await sale(late.id, next);
    expect((await preview(d2)).blockers.join()).toContain('chứng từ chi');
    const refund = { transactionId: paid.id, requestedById: owner, approvedById: actor, status: 'COMPLETED' as const,
      bankRefCode: 'GD08', refundMethod: 'BANK' as const, reason: 'D2', createdAt: next, updatedAt: next };
    await tx.refund.create({ data: { ...refund, orderId, amountVnd: 25000n } });
    const extra = await tx.refund.create({ data: { ...refund, amountVnd: 5001n } });
    expect((await preview(d2)).blockers.join()).toContain('vượt');
    await tx.refund.update({ where: { id: extra.id }, data: { amountVnd: 5000n, updatedAt: next } });
    await tx.$executeRaw`SAVEPOINT duplicate_doc`;
    await tx.refund.create({ data: { ...refund, transactionId: late.id, amountVnd: 5000n } });
    expect((await preview(d2)).blockers.join()).toContain('Mã chi hoàn');
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT duplicate_doc`;
    const later = await preview(d2);
    expect(later).toMatchObject({ bankInVnd: '0', bankOutVnd: '30000', salesVnd: '0', heldVnd: '-30000',
      walletVnd: '0', blockers: [], adjustments: [
        { transactionId: String(paid.id), sourceDate: d1, salesDeltaVnd: '-25000', heldDeltaVnd: '-5000' },
        { transactionId: String(late.id), sourceDate: d1, salesDeltaVnd: '25000', heldDeltaVnd: '-25000' },
      ] });
    const d2Close = { bankInVnd: '0', bankOutVnd: '30000', statementRef: 'FT-2', version: later.version };
    await expect(service.within(tx, botId, actor, d2, { ...d2Close, requestId: close.requestId })).rejects.toMatchObject({ status: 409 });
    expect((await service.within(tx, botId, owner, d2, { ...d2Close, requestId: randomUUID() })).closed).toBe(true);
    expect(await preview(d1)).toEqual(saved);
    expect(await tx.auditLog.count({ where: { botId, action: 'RECONCILIATION_CLOSE' } })).toBe(2);
    await tx.$executeRaw`SAVEPOINT tamper`;
    await expect(tx.$executeRaw`UPDATE reconciliation_closures SET snapshot = '{}' WHERE bot_id = ${botId}`)
      .rejects.toMatchObject({ meta: { code: '23514' } });
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT tamper`;
    await expect(tx.$executeRaw`DELETE FROM reconciliation_closures WHERE bot_id = ${botId}`)
      .rejects.toMatchObject({ meta: { code: '23514' } });
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT tamper`;
    await expect(tx.$executeRaw`TRUNCATE TABLE reconciliation_closures`)
      .rejects.toMatchObject({ meta: { code: '23514' } });
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT tamper`;
    await expect(tx.$executeRaw`DELETE FROM bots WHERE id = ${botId}`)
      .rejects.toMatchObject({ meta: { code: '23503' } });
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT tamper`;
    const d3 = '2025-05-01';
    await receipt(1n);
    expect((await preview(d3)).blockers.join()).toContain('giao dịch đến muộn');
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT tamper`;
    await tx.walletDeposit.deleteMany({ where: { transactionId: topup.id } });
    expect((await preview(d3)).blockers.join()).toContain('đã chốt bị thay đổi');
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT tamper`;
    await tx.refund.update({ where: { id: extra.id }, data: { bankRefCode: 'NEW001', updatedAt: next } });
    expect((await preview(d3)).blockers.join()).toContain('đã chốt bị thay đổi');
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT tamper`;
    expect(await preview(d1)).toEqual(saved);
    throw rollback;
  }, { isolationLevel: 'RepeatableRead', timeout: 30000 })).rejects.toBe(rollback);
}, 40000);
