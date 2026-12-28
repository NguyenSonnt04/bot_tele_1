import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import { AuditService } from '../common/audit/audit.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { OrdersService } from '../modules/orders/orders.service';
import { RefundService } from '../modules/payments/refund.service';
import { ReconciliationService } from '../modules/payments/reconciliation.service';
import { postWallet, walletPeriod } from '../modules/payments/wallet-ledger';
import { UsersService } from '../modules/users/users.service';
import { FinancialAlerts } from '../modules/payments/financial-alerts';
import { commerceSummary } from '../modules/payments/commerce-summary';
import { BotsService } from '../modules/bots/bots.service';

const db = new PrismaService();
const config = new ConfigService(), crypto = new CryptoService(config);
const orders = new OrdersService(db, crypto, new AuditService(db), config);
const refunds = new RefundService(db), users = new UsersService(db);
let botId: bigint, owner: bigint, accountant: bigint, support: bigint, userId: bigint, productId: bigint;
const amount = 100000;
const reason = 'Kiểm tra đối soát';
const body = () => ({ pointsBalance: amount, expectedBalance: 0, requestId: randomUUID(), kind: 'GIFT' as const,
  reason, evidence: 'QA-01' });
const balance = async () => (await db.botUser.findUniqueOrThrow({ where: { id: userId } })).pointsBalance;
const totals = () => db.$transaction(tx => walletPeriod(tx, botId, new Date(Date.now() + 3600000)));
const buy = () => orders.createAndPayWithBalance({ botId, botUserId: userId, productId, quantity: 1,
  quotedUnitPriceVnd: BigInt(amount), idempotencyKey: randomUUID() });

beforeEach(async () => {
  botId = (await db.bot.create({ data: { name: randomUUID(), tokenEncrypted: 'unused', webhookSecret: 'unused',
    isActive: true, paymentSettingsJson: { walletEnabled: true } } })).id;
  const actor = (role: 'OWNER' | 'ACCOUNTANT' | 'SUPPORT') => db.adminUser.create({ data: {
    username: randomUUID(), passwordHash: 'disabled', permissions: { create: { botId, role } },
  } });
  owner = (await actor('OWNER')).id;
  accountant = (await actor('ACCOUNTANT')).id;
  support = (await actor('SUPPORT')).id;
  userId = (await db.botUser.create({ data: { botId, telegramUserId: 99217n } })).id;
  productId = (await db.product.create({ data: { botId, name: 'SKU', priceVnd: amount, stockMode: 'INFINITE',
    infiniteContentEncrypted: crypto.encrypt('test') } })).id;
});

afterEach(async () => {
  await db.refund.deleteMany({ where: { order: { botId } } });
  await db.refund.deleteMany({ where: { transaction: { botId } } });
  await db.jobOutbox.deleteMany({ where: { botId } });
  await db.auditLog.deleteMany({ where: { botId } });
  await db.order.deleteMany({ where: { botId } });
  await db.product.deleteMany({ where: { botId } });
  await db.bot.delete({ where: { id: botId } });
  await db.adminUser.deleteMany({ where: { id: { in: [owner, accountant, support] } } });
});
afterAll(() => db.$disconnect());

it('preserves the bot and ledger after audited adjustments bring a wallet back to zero', async () => {
  await users.update(userId, body(), owner);
  await users.update(userId, { ...body(), kind: 'ADJUSTMENT', pointsBalance: 0, expectedBalance: amount }, owner);
  const bots = new BotsService(db, crypto, new AuditService(db), {} as never);
  await expect(bots.remove(botId, owner)).rejects.toMatchObject({ status: 400 });
  expect(await balance()).toBe(0n);
  expect(await db.walletLedger.count({ where: { botId } })).toBe(2);
});

it('scopes drift alerts, serializes decisions and sends only one redacted digest across restarts', async () => {
  const alerts = new FinancialAlerts(db);
  await users.update(userId, body(), owner);
  await db.botUser.update({ where: { id: userId }, data: { pointsBalance: 100001n } });
  await expect(alerts.list(botId, support)).rejects.toMatchObject({ status: 403 });
  await expect(alerts.list(botId + 100000n, owner)).rejects.toMatchObject({ status: 403 });
  const row = (await alerts.list(botId, accountant)).items.find(r => r.code === 'LEDGER_DRIFT')!;
  expect(row.severity).toBe('P0');
  expect(row.amount).toBe('1');
  const action = { key: row.key, version: '0', state: 'REVIEWED' as const, caseRef: 'QA-ALERT' };
  const results = await Promise.allSettled([owner, accountant].map(a => alerts.record(botId, a, action)));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect((await alerts.list(botId, owner)).items.find(r => r.key === row.key)?.events).toHaveLength(1);
  await alerts.notify(botId);
  expect(await db.jobOutbox.count({ where: { botId, jobType: 'SHOP_NOTICE' } })).toBe(0);
  await db.notificationRecipient.create({ data: { botId, chatId: '123', title: 'QA', chatType: 'private', financialAlerts: true } });
  await Promise.all([alerts.notify(botId), alerts.notify(botId)]);
  await new FinancialAlerts(db).notify(botId);
  const jobs = await db.jobOutbox.findMany({ where: { botId, jobType: 'SHOP_NOTICE' } });
  expect(jobs).toHaveLength(1);
  const message = (jobs[0].payloadJson as { text: string }).text;
  expect(message).toContain('P0 (1)');
  expect(message).not.toMatch(/100001|99217|QA-ALERT|LEDGER_DRIFT/);
  await db.botUser.update({ where: { id: userId }, data: { pointsBalance: 100000n } });
  expect((await alerts.list(botId, owner)).archived.map(r => r.key)).toContain(row.key);
});

it('records an independently approved USDT payout once, rejects inbound proof and a wrong decimal', async () => {
  const paidAt = new Date(Date.now() - 60000);
  const ref = randomUUID().toUpperCase();
  const receipt = await db.paymentTransaction.create({ data: { botId, provider: 'BINANCE', providerTxId: 'UID:' + ref,
    amountVnd: 50000n, transferContent: 'QA', occurredAt: paidAt, matchStatus: 'MATCHED',
    rawPayloadJson: { verified: true, method: 'UID', usdtAmount: '2.00' } } });
  const order = await db.order.create({ data: { botId, productId, botUserId: userId, orderCode: randomUUID(),
    paymentMethod: 'BINANCE_USDT', status: 'REFUNDED', paidAt, quantity: 1, totalVnd: 50000n, unitPriceVnd: 50000n,
    productSnapshotJson: { checkout: { binance: { method: 'UID', usdtAmount: '2.00', payId: '12345678' } } },
    allocations: { create: { transactionId: receipt.id, allocatedVnd: 50000n } } } });
  await db.auditLog.create({ data: { botId, actorId: owner, targetType: 'orders', targetId: String(order.id),
    action: 'ORDER_RECORD_STATUS', metadataRedacted: { status: 'REFUNDED', refundMethod: 'BINANCE_USDT', refundedVnd: '50000' } } });
  const run = (actor: bigint, input: Parameters<RefundService['order']>[4]) => refunds.order(orders, botId, order.id, actor, input);
  const request = await run(owner, { requestId: randomUUID(), amountVnd: '50000', reason });
  const decision = { refundId: BigInt(request.refunds[0].id), decision: 'COMPLETED' as const,
    paidAt: new Date().toISOString(), paidAmountUsdt: '2.00', payoutRef: randomUUID() };
  await expect(run(owner, decision)).rejects.toMatchObject({ status: 403 });
  await expect(run(accountant, { ...decision, paidAmountUsdt: '2.00000001' })).rejects.toMatchObject({ status: 400 });
  await expect(run(accountant, { ...decision, payoutRef: ref })).rejects.toMatchObject({ status: 409 });
  await Promise.all([run(accountant, decision), run(accountant, decision)]);
  const blockers = new Set<string>();
  const day = await db.$transaction(tx => commerceSummary(tx, botId, new Date(Date.now() + 3600000), blockers));
  expect(day.receivedUsdt).toMatch(/^2\.0+$/);
  expect(day.refundedUsdt).toMatch(/^2(?:\.0+)?$/);
  expect(blockers.size).toBe(0);
  expect(await balance()).toBe(0n);
});

it('F02 one of 20 debits wins and a replay after spending everything posts no second credit', async () => {
  const gift = body();
  for (const change of [{ requestId: '' }, { reason: '   ' }, { evidence: ' ' }, { expectedBalance: undefined }]) {
    await expect(users.update(userId, { ...gift, ...change }, owner)).rejects.toMatchObject({ status: 400 });
  }
  await expect(users.update(userId, gift, support)).rejects.toMatchObject({ status: 403 });
  await Promise.all([users.update(userId, gift, owner), users.update(userId, gift, owner)]);
  expect(await balance()).toBe(100000n);
  const results = await Promise.allSettled(Array.from({ length: 20 }, buy));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(await db.order.count({ where: { botId, status: 'PAID' } })).toBe(1);
  expect(await balance()).toBe(0n);
  await users.update(userId, gift, owner);
  await expect(users.update(userId, gift, accountant)).rejects.toMatchObject({ status: 409 });
  await expect(users.update(userId, { ...gift, reason: 'Lý do khác' }, owner)).rejects.toMatchObject({ status: 409 });
  expect(await balance()).toBe(0n);
  expect(await totals()).toMatchObject({ openingVnd: '0', increasesVnd: '100000', purchasesVnd: '100000',
    closingVnd: '0', actualVnd: '0', unverifiedCount: '0', mismatchCount: '0' });
  expect(await db.auditLog.count({ where: { botId, action: 'BOT_USER_UPDATE' } })).toBe(1);
}, 30000);

it('rolls back both writes after a simulated process error, rejects historical mutation, detects drift', async () => {
  await expect(db.$transaction(async tx => {
    await tx.botUser.update({ where: { id: userId }, data: { pointsBalance: 500n } });
    await postWallet(tx, { botId, userId, delta: 500n, after: 500n, key: randomUUID(), actorId: owner, kind: 'GIFT',
      reason, evidence: 'QA-02' });
    throw new Error('simulated interruption');
  })).rejects.toThrow('simulated interruption');
  expect(await balance()).toBe(0n);
  expect(await totals()).toMatchObject({ increasesVnd: '0', actualVnd: '0', mismatchCount: '0' });
  await users.update(userId, body(), owner);
  await expect(db.$executeRaw`UPDATE wallet_ledger SET after_vnd = 1 WHERE bot_id = ${botId}`).rejects.toThrow();
  await expect(db.$executeRaw`DELETE FROM wallet_ledger WHERE bot_id = ${botId}`).rejects.toThrow();
  await expect(db.botUser.update({ where: { id: userId }, data: { pointsBalance: -1n } })).rejects.toThrow();
  await db.botUser.update({ where: { id: userId }, data: { pointsBalance: 1n } });
  expect(await totals()).toMatchObject({ actualVnd: '1', mismatchCount: '1', closingVnd: '100000' });
});

it('preserves a legacy balance as unverified until explicitly reconciled, even after a debit', async () => {
  await db.botUser.update({ where: { id: userId }, data: { pointsBalance: 100000n } });
  await buy();
  expect(await totals()).toMatchObject({ unverifiedCount: '1' });
  await db.$executeRaw`
    INSERT INTO wallet_openings(bot_id,wallet_id,amount_vnd,effective_at,evidence,owner_id,reviewer_id)
    VALUES (${botId},${userId},100000,now() AT TIME ZONE 'UTC' - interval '2 days','QA-03',${owner},${accountant})`;
  expect(await totals()).toMatchObject({ openingVnd: '100000', purchasesVnd: '100000', closingVnd: '0',
    unverifiedCount: '0', mismatchCount: '0' });
  expect(await balance()).toBe(0n);
});

it('POINTS needs independent approval after delivery is resolved and credits exactly one reversal', async () => {
  await users.update(userId, body(), owner);
  const { order } = await buy();
  const ask = { amountVnd: String(amount), requestId: randomUUID(), reason };
  const run = (actor: bigint, input?: Parameters<RefundService['order']>[4]) =>
    refunds.order(orders, botId, order.id, actor, input);
  await expect(run(owner, ask)).rejects.toMatchObject({ status: 409 });
  await db.jobOutbox.updateMany({ where: { botId, jobType: 'DELIVER_ORDER' }, data: { status: 'DONE' } });
  await orders.recordStatus(order.id, owner, 'PAID', 'DELIVERED');
  await expect(orders.recordStatus(order.id, owner, 'DELIVERED', 'REFUNDED')).rejects.toMatchObject({ status: 409 });
  const [a, b] = await Promise.all([run(owner, ask), run(owner, ask)]);
  expect(a.refunds).toEqual(b.refunds);
  expect(a.refunds).toHaveLength(1);
  expect(await balance()).toBe(0n);
  const decision = { decision: 'COMPLETED' as const, refundId: BigInt(a.refunds[0].id) };
  await expect(run(owner, decision)).rejects.toMatchObject({ status: 403 });
  await Promise.all([run(accountant, decision), run(accountant, decision)]);
  await expect(run(owner, { ...ask, requestId: randomUUID() })).rejects.toMatchObject({ status: 409 });
  expect(await balance()).toBe(100000n);
  expect(await totals()).toMatchObject({ purchasesVnd: '100000', refundsVnd: '100000', closingVnd: '100000', mismatchCount: '0' });
  expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('REFUNDED');
  const day = await db.$transaction(tx => commerceSummary(tx, botId, new Date(Date.now() + 3600000), new Set()));
  expect(day).toMatchObject({ deliveredVnd: '100000', salesRefundVnd: '100000', netSalesVnd: '0' });
});

it.each([false, true])('F06 books the actual 23:59 disbursement once, independently of later approval (allocated=%s)', async allocated => {
  const channel = await db.paymentChannel.create({ data: { botId, provider: 'BANK', bankBin: '970416',
    bankCode: 'ACB', accountHolder: 'TEST', accountNumber: '912' + botId } });
  const receipt = await db.paymentTransaction.create({ data: { botId, provider: 'BANK', channelId: channel.id,
    providerTxId: randomUUID(), amountVnd: 5000n, transferContent: 'QA', rawPayloadJson: {},
    occurredAt: new Date('2025-04-29T13:00:00Z') } });
  let orderId: string | null = null;
  if (allocated) {
    const order = await db.order.create({ data: { botId, productId, botUserId: userId, orderCode: randomUUID(),
      paymentMethod: 'BANK_TRANSFER', paymentChannelId: channel.id, productSnapshotJson: {}, status: 'REFUNDED',
      paidAt: receipt.occurredAt, quantity: 1, totalVnd: 5000n, unitPriceVnd: 5000n,
      allocations: { create: { transactionId: receipt.id, allocatedVnd: 5000n, createdAt: receipt.occurredAt } } } });
    orderId = String(order.id);
    await db.auditLog.create({ data: { botId, actorId: owner, targetType: 'orders', targetId: orderId,
      action: 'ORDER_RECORD_STATUS', metadataRedacted: { status: 'REFUNDED', refundedVnd: '5000' } } });
  }
  const ticket = await refunds.run(botId, receipt.id, owner, {
    amountVnd: '5000', orderId, requestId: randomUUID(), reason });
  const input = { refundId: BigInt(ticket.refunds[0].id), decision: 'COMPLETED' as const, bankRefCode: randomUUID(),
    paidAmountVnd: '5000', paidAt: '2025-04-29T23:59:00+07:00' };
  await expect(refunds.run(botId, receipt.id, accountant, { ...input, paidAmountVnd: '4999' })).rejects.toMatchObject({ status: 400 });
  await refunds.run(botId, receipt.id, accountant, input);
  const ledger = new ReconciliationService(db);
  const rollback = new Error('discard close');
  await expect(db.$transaction(async tx => {
    const first = await ledger.within(tx, botId, owner, '2025-04-29');
    expect(first).toMatchObject({ bankInVnd: '5000', bankOutVnd: '5000', blockers: [] });
    await ledger.within(tx, botId, owner, first.date, { requestId: randomUUID(), statementRef: 'QA-04',
      bankInVnd: '5000', bankOutVnd: '5000', version: first.version });
    const second = await ledger.within(tx, botId, owner, '2025-04-30');
    expect(second).toMatchObject({ bankInVnd: '0', bankOutVnd: '0', blockers: [] });
    throw rollback;
  })).rejects.toBe(rollback);
});
