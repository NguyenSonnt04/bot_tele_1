import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { OrderStatus } from '@prisma/client';
import { Bot } from 'grammy';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardService } from '../modules/dashboard/dashboard.service';
import { AuditService } from '../common/audit/audit.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { OrdersService } from '../modules/orders/orders.service';
import { PaymentsService } from '../modules/payments/payments.service';
import { evidenceKey, reviewKey } from '../modules/payments/bank-reconciliation';
import type { DomesticProvider } from '../modules/payments/payment-settings';
import { SupplierApi } from '../modules/suppliers/supplier-api';
import { DELIVER_SUPPLIER_ORDER, SupplierFulfillment } from '../modules/suppliers/supplier-fulfillment';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import type { TelegramManagerService } from '../modules/telegram/telegram-manager.service';

describe('P0 PostgreSQL concurrency', () => {
  const db = new PrismaService();
  const config = new ConfigService();
  const crypto = new CryptoService(config);
  const api = new SupplierApi(crypto);
  const orders = new OrdersService(db, crypto, new AuditService(db), config, api);
  const payments = new PaymentsService(db, crypto, orders, config);
  const secret = randomBytes(32).toString('hex');
  const channels = {} as Record<DomesticProvider, bigint>;
  let botId: bigint, adminId: bigint, userId: bigint, accountNumber: string, productId: bigint;

  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request')));
    adminId = (await db.adminUser.findFirstOrThrow({ where: { isSuperAdmin: true, isActive: true } })).id;
    botId = (await db.bot.create({ data: {
      name: 'Concurrency fixture', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
      notificationRecipients: { create: { chatId: '100', chatType: 'private', title: 'Accounting' } },
    } })).id;
    userId = (await db.botUser.create({ data: { botId, telegramUserId: 124567n } })).id;
    accountNumber = '9940' + botId;
    for (const provider of ['BANK', 'SEPAY', 'THUEAPIBANK', 'PAY2S'] as const) {
      channels[provider] = (await db.paymentChannel.create({ data: {
        botId, provider, bankBin: '970416', bankCode: 'ACB', accountNumber, accountHolder: 'TEST',
        webhookSecretEncrypted: crypto.encrypt(secret),
      } })).id;
    }
    productId = (await db.product.create({ data: {
      botId, name: 'Shared', priceVnd: 15000n, stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('shared'),
    } })).id;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (!botId) return;
    await db.jobOutbox.deleteMany({ where: { botId } });
    await db.auditLog.deleteMany({ where: { botId } });
    await db.productAccount.deleteMany({ where: { botId } });
    await db.order.deleteMany({ where: { botId } });
    await db.product.deleteMany({ where: { botId } });
    await db.bot.delete({ where: { id: botId } });
  });
  afterAll(() => db.$disconnect());

  function checkout(status: OrderStatus = 'PENDING_PAYMENT') {
    return db.order.create({ data: {
      botId, botUserId: userId, productId, orderCode: 'NT' + randomBytes(7).toString('hex').toUpperCase(),
      paymentChannelId: channels.SEPAY, productSnapshotJson: { stockMode: 'INFINITE' }, quantity: 1,
      unitPriceVnd: 15000n, totalVnd: 15000n, status, reservedUntil: new Date(Date.now() + 60_000),
    } });
  }

  function receipt(content: string, at = new Date()) {
    const transactionDate = new Date(+at + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    const [day, time] = transactionDate.split(' ');
    const id = String(100000000000000n + BigInt('0x' + randomBytes(6).toString('hex')));
    const transfer = { id, gateway: 'ACB', accountNumber, transactionDate, content, transferType: 'in', transferAmount: 7500 };
    return {
      bank: () => payments.recordBank(botId, adminId, channels.BANK, 'FT-9324', 7500n, content, at),
      sepay: () => {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const raw = Buffer.from(JSON.stringify({ ...transfer, content: 'CK ' + content, referenceCode: '-' }));
        const signature = 'sha256=' + createHmac('sha256', secret).update(timestamp + '.').update(raw).digest('hex');
        return payments.receive('SEPAY', channels.SEPAY, { timestamp, signature }, raw);
      },
      pay2s: () => payments.receive('PAY2S', channels.PAY2S, { token: secret },
        Buffer.from(JSON.stringify({ transactions: [{ ...transfer, referenceNumber: 'UNKNOWN' }] }))),
      thue: (transactionID = 'FT9324') => payments.receive('THUEAPIBANK', channels.THUEAPIBANK, { token: secret },
        Buffer.from(JSON.stringify({ transactions: [{ transactionID, type: 'IN', description: content, amount: 7500,
          transactionDate: day.split('-').reverse().join('/') + ' ' + time }] }))),
    };
  }

  async function allocations(orderId: bigint) {
    return (await db.paymentAllocation.findMany({ where: { orderId } })).map(row => row.allocatedVnd);
  }

  it('keeps labelled exceptions and expiries searchable and restores their system status', async () => {
    for (const status of ['EXCEPTION', 'EXPIRED'] as const) {
      const order = await checkout(status);
      await orders.setAdminStatus(order.id, adminId, { previousStatus: status, previousDisplay: status, status: 'PROCESSING' });
      const list = await orders.list(adminId, { botId, status });
      expect(list.items).toMatchObject([{ id: order.id, adminStatus: 'PROCESSING' }]);
      await expect(orders.setAdminStatus(order.id, adminId, {
        previousStatus: status, previousDisplay: 'PROCESSING', status: status === 'EXPIRED' ? 'EXCEPTION' : 'EXPIRED',
      })).rejects.toMatchObject({ status: 409 });
      expect(await orders.setAdminStatus(order.id, adminId, {
        previousStatus: status, previousDisplay: 'PROCESSING', status,
      })).toEqual({ adminStatus: null });
    }
  });

  it('serializes twenty retries, manual confirmation and expiry without a second allocation', async () => {
    const order = await checkout();
    await db.order.update({ where: { id: order.id }, data: { reservedUntil: new Date(0) } });
    const r = receipt(order.orderCode);
    await Promise.all([
      orders.releaseExpiredReservations(),
      expect(orders.confirmManualPayment(order.id, adminId)).rejects.toMatchObject({ status: 400 }),
      ...Array.from({ length: 20 }, () => r.sepay()),
    ]);
    expect(await allocations(order.id)).toEqual([7500n]);
    expect(await db.paymentTransaction.count({ where: { botId } })).toBe(1);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(0);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('EXPIRED');
  }, 15000);

  it('releases expired stock on a late installment even if the sweep missed its lock', async () => {
    const order = await checkout();
    const reservedUntil = new Date(Date.now() - 1000);
    await db.product.update({ where: { id: productId }, data: { stockMode: 'ACCOUNT_POOL' } });
    await db.order.update({ where: { id: order.id }, data: {
      productSnapshotJson: { stockMode: 'ACCOUNT_POOL' }, reservedUntil, paymentMessageId: 17,
    } });
    const item = randomUUID();
    const account = await db.productAccount.create({ data: {
      botId, productId, status: 'RESERVED', orderId: order.id, reservedUntil,
      credentialEncrypted: crypto.encrypt(item), credentialHash: crypto.hashCredential(item), searchHint: 'fixture',
    } });
    await receipt(order.orderCode).sepay();
    expect(await allocations(order.id)).toEqual([7500n]);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: 'EXPIRED', paymentMessageId: null });
    expect(await db.productAccount.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({
      orderId: null, reservedUntil: null, status: 'AVAILABLE',
    });
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'ORDER_PAYMENT_UI' } })).toBe(1);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(0);
  });

  it('retains cancelled receipts after 17 days, including search and manual recovery', async () => {
    const order = await checkout('CANCELLED');
    await receipt(order.orderCode).sepay();
    const row = await db.paymentTransaction.findFirstOrThrow({ where: { botId } });
    expect(row.matchStatus).toBe('LATE_EXPIRED');
    await db.paymentTransaction.update({ where: { id: row.id }, data: { occurredAt: new Date(Date.now() - 17 * 86400000) } });
    await payments.pruneBankHistory();
    const history = await payments.list(botId, adminId, undefined, 'SEPAY', false, channels.SEPAY, { search: order.orderCode });
    expect(history.transactions).toMatchObject([{ id: row.id, transferContent: 'CK ' + order.orderCode }]);
    await payments.match(botId, row.id, adminId, order.orderCode, 'Verified bank receipt');
    expect(await allocations(order.id)).toEqual([7500n]);
  });

  it('records a refund just once across two admins and flags fresh money after refund', async () => {
    const order = await checkout('DELIVERED');
    await db.order.update({ where: { id: order.id }, data: { paidAt: new Date() } });
    const other = await db.adminUser.create({ data: { username: randomUUID(), passwordHash: 'unused',
      permissions: { create: { botId, role: 'ACCOUNTANT' } } } });
    try {
      const actions = await Promise.allSettled([adminId, other.id, adminId].map(id =>
        orders.recordStatus(order.id, id, 'DELIVERED', 'REFUNDED')));
      expect(actions.filter(a => a.status === 'fulfilled')).toHaveLength(1);
      expect(await db.auditLog.count({ where: { botId, action: 'ORDER_RECORD_STATUS' } })).toBe(1);
      await receipt(order.orderCode).sepay();
      expect(await db.paymentTransaction.findFirst({ where: { botId } })).toMatchObject({ matchStatus: 'LATE_EXPIRED' });
      expect(await allocations(order.id)).toEqual([]);
      expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('REFUNDED');
    } finally {
      await db.auditLog.deleteMany({ where: { botId, actorId: other.id } });
      await db.adminUser.delete({ where: { id: other.id } });
    }
  });

  it('separates cash at midnight in Vietnam and excludes wallet purchases', async () => {
    const midnight = Date.parse('2026-12-20T17:00:00Z');
    for (const offset of [-1, 0, 1]) {
      const order = await checkout('DELIVERED');
      await db.order.update({ where: { id: order.id }, data: {
        paymentMethod: offset === 1 ? 'POINTS' : 'BANK_TRANSFER', paidAt: new Date(midnight + offset),
      } });
    }
    const summary = await new DashboardService(db).getSummary(botId, adminId, new Date(midnight + 1000));
    expect(summary.revenue.today).toMatchObject({ ordersCount: 1, totalVnd: 15000 });
    expect(summary.revenue.month).toMatchObject({ ordersCount: 2, totalVnd: 30000 });
  });

  it('holds unpaid exceptions, and permits a refund on paid QR exceptions before an API request', async () => {
    const supplier = await db.supplierConnection.create({ data: {
      botId, name: 'Offline', endpoint: 'https://supplier.invalid', walletId: 'fixture', apiKeyEncrypted: 'unused',
    } });
    const item = await db.product.create({ data: {
      botId, name: 'Paused', priceVnd: 15000, stockMode: 'SUPPLIER_API', supplierId: supplier.id, isActive: false,
    } });
    const order = await checkout('EXPIRED');
    await db.order.update({ where: { id: order.id }, data: {
      productId: item.id, productSnapshotJson: { stockMode: 'SUPPLIER_API' }, paymentMethod: 'BANK_TRANSFER',
      supplierPurchase: { create: { supplierId: supplier.id, sku: 'test', maxCostVnd: 1000, minMinutes: 0 } },
    } });
    await payments.recordBank(botId, adminId, channels.BANK, 'PAY001', 15000n, order.orderCode, new Date());
    expect(await orders.getById(order.id, adminId)).toMatchObject({ status: 'EXCEPTION', statusOptions: ['REFUNDED'] });
    await orders.recordStatus(order.id, adminId, 'EXCEPTION', 'REFUNDED');
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'SUPPLIER_PURCHASE' } })).toBe(0);
    expect(await db.supplierPurchase.findUnique({ where: { orderId: order.id } })).toMatchObject({ status: 'REVIEW', requestedAt: null });
    const broken = await checkout('EXCEPTION');
    await db.order.update({ where: { id: broken.id }, data: { paidAt: new Date() } });
    await expect(orders.retryPaidException(broken.id, adminId)).rejects.toThrow('đối soát đủ tiền');
  });

  it('F05 writes positive evidence for a fully paid expired pool order without stock', async () => {
    const order = await checkout('EXPIRED');
    await db.product.update({ where: { id: productId }, data: { stockMode: 'ACCOUNT_POOL' } });
    await db.order.update({ where: { id: order.id }, data: { productSnapshotJson: { stockMode: 'ACCOUNT_POOL' } } });
    await payments.recordBank(botId, adminId, channels.BANK, 'NOSTOCK01', 15000n, order.orderCode, new Date());
    expect(await allocations(order.id)).toEqual([15000n]);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      status: 'EXCEPTION', paidAt: expect.any(Date), deliveredAt: null,
    });
    await orders.recordStatus(order.id, adminId, 'EXCEPTION', 'REFUNDED');
    expect(await db.auditLog.findFirstOrThrow({ where: { botId, targetId: String(order.id), action: 'PAID_POOL_NOT_ISSUED' } }))
      .toMatchObject({ metadataRedacted: { productId: String(productId), amountVnd: '15000', quantity: 1 } });
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(0);
    expect(await db.productAccount.count({ where: { botId, orderId: order.id } })).toBe(0);
  });

  it('does not spend a receipt reserved for a refund or already returned', async () => {
    const order = await checkout();
    const { id } = await payments.recordBank(botId, adminId, channels.BANK, 'REFUND01', 15000n, 'no memo', new Date());
    const refund = await db.refund.create({ data: {
      transactionId: id, requestedById: adminId, amountVnd: 15000n, refundMethod: 'BANK', reason: 'QA',
    } });
    try {
      const match = () => payments.match(botId, id, adminId, order.orderCode, 'checked statement');
      for (const status of ['REQUESTED', 'APPROVED', 'COMPLETED'] as const) {
        await db.refund.update({ where: { id: refund.id }, data: { status } });
        await expect(match()).rejects.toMatchObject({ status: 409 });
        expect(await allocations(order.id)).toEqual([]);
        const history = await payments.list(botId, adminId, undefined, 'BANK', false, channels.BANK);
        expect(history.transactions).toMatchObject([{ id, refundBlocked: true }]);
      }
      await db.refund.update({ where: { id: refund.id }, data: { status: 'REJECTED' } });
      await match();
      expect(await allocations(order.id)).toEqual([15000n]);
    } finally {
      await db.refund.delete({ where: { id: refund.id } });
    }
  });

  it('does not reuse a BANK receipt for a wallet while a refund is pending, approved or completed', async () => {
    const r = receipt('NAP 124567');
    const { id } = await r.bank();
    const refund = await db.refund.create({ data: {
      transactionId: id, requestedById: adminId, amountVnd: 7500n, refundMethod: 'BANK', reason: 'QA',
    } });
    try {
      for (const status of ['REQUESTED', 'APPROVED', 'COMPLETED'] as const) {
        await db.refund.update({ where: { id: refund.id }, data: { status } });
        await r.thue('FT-9324');
        expect(await db.walletDeposit.count({ where: { transactionId: id } })).toBe(0);
        expect((await db.botUser.findUniqueOrThrow({ where: { id: userId } })).pointsBalance).toBe(0n);
      }
      expect(await db.paymentTransaction.count({ where: { botId } })).toBe(1);
    } finally {
      await db.refund.delete({ where: { id: refund.id } });
    }
  });

  it('credits an eligible bank top-up once after its refund request is rejected', async () => {
    const r = receipt('NAP 124567');
    const { id } = await r.bank();
    const refund = await db.refund.create({ data: {
      transactionId: id, requestedById: adminId, amountVnd: 7500n, refundMethod: 'BANK', reason: 'QA', status: 'REJECTED',
    } });
    try {
      await Promise.all([r.thue('FT-9324'), r.thue('FT-9324')]);
      expect(await db.walletDeposit.count({ where: { transactionId: id } })).toBe(1);
      expect((await db.botUser.findUniqueOrThrow({ where: { id: userId } })).pointsBalance).toBe(7500n);
    } finally {
      await db.refund.delete({ where: { id: refund.id } });
    }
  });

  it('holds a legacy duplicate when its original receipt was already refunded', async () => {
    const order = await checkout();
    const { id } = await receipt('manual transfer').bank();
    const refund = await db.refund.create({ data: {
      transactionId: id, requestedById: adminId, amountVnd: 7500n, refundMethod: 'BANK', reason: 'QA', status: 'COMPLETED',
    } });
    try {
      const duplicate = await db.paymentTransaction.create({ data: {
        botId, channelId: channels.SEPAY, provider: 'SEPAY', providerTxId: randomUUID(),
        amountVnd: 7500n, transferContent: 'manual transfer', occurredAt: new Date(), rawPayloadJson: { referenceCode: 'FT-9324' },
      } });
      await expect(payments.match(botId, duplicate.id, adminId, order.orderCode, 'Legacy statement'))
        .rejects.toMatchObject({ status: 409 });
      expect(await allocations(order.id)).toEqual([]);
      const held = await payments.list(botId, adminId, undefined, undefined, false, undefined, { review: true });
      expect(held.transactions).toMatchObject([{ id: duplicate.id, matchStatus: 'REVIEW' }]);
    } finally {
      await db.refund.delete({ where: { id: refund.id } });
    }
  });

  it('allows accounting to resolve a suspicious late receipt without reviving its cancelled order', async () => {
    const cancelled = await checkout('CANCELLED');
    const paid = await checkout();
    await receipt(paid.orderCode).bank();
    const late = await db.paymentTransaction.create({ data: {
      botId, channelId: channels.SEPAY, provider: 'SEPAY', providerTxId: randomUUID(),
      amountVnd: 7500n, transferContent: cancelled.orderCode, occurredAt: new Date(),
      matchStatus: 'LATE_EXPIRED', rawPayloadJson: { referenceCode: 'FT-9324' },
    } });
    await expect(payments.match(botId, late.id, adminId, cancelled.orderCode, 'Legacy statement'))
      .rejects.toMatchObject({ status: 409 });
    const held = await payments.list(botId, adminId, undefined, undefined, false, undefined, { review: true });
    expect(held.transactions).toMatchObject([{ id: late.id, matchStatus: 'REVIEW' }]);
    await expect(payments.review(botId, late.id, adminId, 'DUPLICATE', 'Verified bank statement'))
      .resolves.toMatchObject({ matchStatus: 'DUPLICATE' });
    await expect(payments.match(botId, late.id, adminId, cancelled.orderCode, 'Legacy statement'))
      .rejects.toMatchObject({ status: 409 });
    expect(await allocations(cancelled.id)).toEqual([]);
    expect(await allocations(paid.id)).toEqual([7500n]);
  });

  it('rejects a wallet memo as the optional note on a VietQR order', async () => {
    for (const note of ['NAP 124567', 'thanh toan nap124567', 'NAP   124567 don hang']) {
      await expect(payments.saveSettings(botId, adminId, { transferNote: note })).rejects.toMatchObject({ status: 400 });
    }
    expect(await payments.saveSettings(botId, adminId, { transferNote: 'NAPAS SHOP' })).toMatchObject({ transferNote: 'NAPAS SHOP' });
  });

  it('rejects stale amounts and permits only one manual assignment of a receipt', async () => {
    const order = await checkout();
    const other = await checkout();
    const { id } = await payments.recordBank(botId, adminId, channels.BANK, 'MISS01', 15000n, 'no memo', new Date());
    const target = await payments.matchTarget(botId, adminId, order.orderCode);
    expect(target).toMatchObject({ telegramUserId: '124567', due: '15000', status: 'PENDING_PAYMENT' });
    await expect(payments.match(botId, id, adminId, order.orderCode, 'stale', { due: '7500' })).rejects.toMatchObject({ status: 409 });
    await expect(payments.match(botId, id, adminId, order.orderCode, 'stale', { available: '7500' })).rejects.toMatchObject({ status: 409 });
    const attempts = await Promise.allSettled([order, other].map(o =>
      payments.match(botId, id, adminId, o.orderCode, 'verified transfer', { available: '15000', due: '15000' })));
    expect(attempts.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(await db.paymentAllocation.findMany({ where: { transactionId: id } })).toMatchObject([{ allocatedVnd: 15000n }]);
  });

  it('holds both versions of a conflicting batch reference before crediting any order', async () => {
    const order = await checkout();
    const row = { transactionID: 'TEST-BATCH', type: 'IN', description: order.orderCode, amount: 15000 };
    for (const conflict of [{ amount: 7500 }, { type: 'OUT' }, { description: 'other' }]) {
      await expect(payments.receive('THUEAPIBANK', channels.THUEAPIBANK, { token: secret },
        Buffer.from(JSON.stringify({ transactions: [row, { ...row, ...conflict }] })))).rejects.toMatchObject({ status: 409 });
    }
    expect(await allocations(order.id)).toEqual([]);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(0);
    expect(await db.paymentTransaction.count({ where: { botId } })).toBe(0);
  });

  it('serializes four sources and repeated webhooks for one 7,500 VND payment', async () => {
    const order = await checkout();
    const r = receipt(order.orderCode);
    await Promise.all([r.bank(), r.sepay(), r.pay2s(), r.thue(), r.sepay(), r.pay2s(), r.thue()]);
    await Promise.all([r.sepay(), r.pay2s(), r.thue()]);
    expect(await allocations(order.id)).toEqual([7500n]);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: 'PENDING_PAYMENT', paidAt: null });
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(0);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'SHOP_NOTICE' } })).toBeGreaterThan(0);
    expect(await db.paymentTransaction.count({ where: { botId } })).toBeLessThanOrEqual(4);
  });

  it('uses the same order-code boundaries for matching and reconciliation', async () => {
    const created = await checkout();
    // A VietQR code can consist entirely of letters. Both feeds decorate it with underscores.
    const order = await db.order.update({ where: { id: created.id }, data: { orderCode: 'NTABCDEFABCDEFAB' } });
    await receipt('ACB_' + order.orderCode + '_X').bank();
    await receipt('VCB_' + order.orderCode + '_Y').sepay();
    expect(await allocations(order.id)).toEqual([7500n]);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(0);
    const held = await payments.list(botId, adminId, undefined, undefined, false, undefined, { review: true });
    expect(held.transactions).toHaveLength(1);
    expect(held.transactions[0].matchStatus).toBe('REVIEW');
  });

  it('labels an earlier pending source as under review in the third report', async () => {
    const order = await checkout();
    const r = receipt(order.orderCode);
    await r.bank();
    await r.sepay();
    await r.pay2s();
    const page = await payments.list(botId, adminId, undefined, undefined, false, undefined, { review: true });
    expect(page.transactions).toHaveLength(2);
    expect(page.transactions[0]).toMatchObject({ provider: 'PAY2S', review: {
      candidates: expect.arrayContaining([expect.objectContaining({ provider: 'SEPAY', matchStatus: 'REVIEW' })]),
    } });
    expect(await allocations(order.id)).toEqual([7500n]);
  });

  it('serializes manual matches of legacy rows without a shared reference and blocks a rejected receipt', async () => {
    const order = await checkout();
    const persisted = await db.paymentTransaction.createManyAndReturn({ data: [
      { botId, channelId: channels.BANK, provider: 'BANK', providerTxId: '970416:' + accountNumber + ':FT-9324',
        amountVnd: 7500n, transferContent: order.orderCode, occurredAt: new Date(), rawPayloadJson: { reference: 'FT-9324' } },
      { botId, channelId: channels.SEPAY, provider: 'SEPAY', providerTxId: randomUUID(),
        amountVnd: 7500n, transferContent: order.orderCode, occurredAt: new Date(), rawPayloadJson: { referenceCode: '-' } },
    ] });
    const match = (id: bigint) => payments.match(botId, id, adminId, order.orderCode, 'Legacy bank statement');
    const results = await Promise.allSettled(persisted.map(row => match(row.id)));
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(await allocations(order.id)).toEqual([7500n]);
    const pending = await payments.list(botId, adminId, undefined, undefined, false, undefined, { review: true });
    expect(pending.transactions).toHaveLength(1);
    const id = pending.transactions[0].id;
    const evidence = await db.paymentTransaction.findUniqueOrThrow({ where: { id: persisted.find(row => row.id !== id)!.id } });
    expect(evidence.rawPayloadJson).toMatchObject({ [evidenceKey]: true });
    await payments.review(botId, id, adminId, 'DUPLICATE', 'One verified transaction only');
    await expect(match(id)).rejects.toThrow();
    await expect(payments.review(botId, id, adminId, 'INDEPENDENT', 'Conflicting second decision')).rejects.toThrow();
    expect(await allocations(order.id)).toEqual([7500n]);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(0);
  });

  it('holds a date-only statement with no memo on the same Vietnamese banking day', async () => {
    const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const at = new Date(day + 'T12:30:00+07:00');
    await receipt('fixture memo', at).bank();
    await payments.receive('THUEAPIBANK', channels.THUEAPIBANK, { token: secret },
      Buffer.from(JSON.stringify({ transactions: [{ transactionID: 'DIFFERENT', type: 'IN', description: '', amount: 7500,
        transactionDate: day.split('-').reverse().join('/') }] })));
    const statement = await db.paymentTransaction.findFirstOrThrow({ where: { botId, provider: 'THUEAPIBANK' } });
    expect(statement.rawPayloadJson).toMatchObject({ [reviewKey]: { state: 'PENDING' } });
    expect(await db.paymentAllocation.count({ where: { transactionId: statement.id } })).toBe(0);
  });

  it('credits two distinct confirmed installments in one statement despite equal amounts and memos', async () => {
    const order = await checkout();
    const r = receipt(order.orderCode);
    await Promise.all([r.thue('INSTALLMENT1'), r.thue('INSTALLMENT2'), r.thue('INSTALLMENT1')]);
    expect(await allocations(order.id)).toEqual([7500n, 7500n]);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(1);
  });

  it('does not credit an uncertain wallet receipt even when the Thue webhook is retried', async () => {
    const r = receipt('NAP 124567');
    await r.sepay();
    await Promise.all([r.thue(), r.thue(), r.pay2s()]);
    expect((await db.botUser.findUniqueOrThrow({ where: { id: userId } })).pointsBalance).toBe(0n);
    expect(await db.walletDeposit.count({ where: { botUserId: userId } })).toBe(0);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'SHOP_NOTICE' } })).toBeGreaterThan(0);
  });

  it('preserves one confirmed wallet credit on repeated and delayed statements', async () => {
    const r = receipt('NAP 124567');
    await r.thue();
    await Promise.all([r.thue(), r.sepay(), r.pay2s(), r.thue()]);
    expect((await db.botUser.findUniqueOrThrow({ where: { id: userId } })).pointsBalance).toBe(7500n);
    expect(await db.walletDeposit.count({ where: { botUserId: userId } })).toBe(1);
  });

  it.each(['EXPIRED', 'CANCELLED', 'REFUNDED'] as const)('never revives a %s order from repeated partial receipts', async status => {
    const order = await checkout(status);
    const r = receipt(order.orderCode);
    await Promise.all([r.bank(), r.sepay(), r.pay2s()]);
    expect(await allocations(order.id)).toEqual(status === 'EXPIRED' ? [7500n] : []);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(status);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(0);
  });

  it('allows only one recipient when two workers finish buying the same credential concurrently', async () => {
    const supplier = await db.supplierConnection.create({ data: {
      botId, name: 'Fixture', endpoint: 'https://supplier.example', walletId: 'fixture', apiKeyEncrypted: 'unused',
    } });
    const product = await db.product.create({ data: {
      botId, name: 'Private', priceVnd: 15000n, stockMode: 'SUPPLIER_API', supplierId: supplier.id,
      supplierSku: 'private', supplierMaxCostVnd: 2500n,
    } });
    const other = await db.botUser.create({ data: { botId, telegramUserId: 129876n } });
    const jobs = await Promise.all([userId, other.id].map(async botUserId => {
      const order = await db.order.create({ data: {
        botId, botUserId, productId: product.id, orderCode: randomUUID(), status: 'PAID', paidAt: new Date(),
        paymentChannelId: channels.BANK,
        allocations: { create: { allocatedVnd: 15000n, transaction: { create: {
          botId, channelId: channels.BANK, provider: 'BANK', providerTxId: randomUUID(), matchStatus: 'MATCHED',
          amountVnd: 15000n, occurredAt: new Date(), transferContent: 'QA', rawPayloadJson: {},
        } } } },
        quantity: 1, unitPriceVnd: 15000n, totalVnd: 15000n, productSnapshotJson: { stockMode: 'SUPPLIER_API' },
        supplierPurchase: { create: { supplierId: supplier.id, sku: 'private', minMinutes: 0, maxCostVnd: 2500n } },
      } });
      // The suite shares PostgreSQL with other pollers. Only these workers can see this test queue.
      return db.jobOutbox.create({ data: {
        botId, jobType: 'TEST_SUPPLIER_PURCHASE', nextRunAt: new Date(0), payloadJson: { orderId: String(order.id) },
      } });
    }));
    const credential = 'fixture-' + randomUUID() + '|example';
    vi.spyOn(api, 'availability').mockResolvedValue(2);
    let release!: () => void;
    const bothRequested = new Promise<void>(resolve => { release = resolve; });
    const requests = new Set<string>();
    vi.spyOn(api, 'buy').mockImplementation(async (_supplier, input) => {
      requests.add(input.requestKey);
      if (requests.size === 2) release();
      await bothRequested;
      return { upstreamOrderId: input.orderCode, items: [credential], costVnd: 2400n, expiresAt: null, issue: null, canSaveItems: true };
    });
    const process = () => Promise.all(jobs.map(job => new SupplierFulfillment(db, api, crypto)['process'](job)));
    await process();
    await process();
    expect(api.buy).toHaveBeenCalledTimes(2);
    const rows = await db.order.findMany({ where: { botId }, include: { supplierPurchase: true, accounts: true } });
    expect(rows.map(row => row.supplierPurchase?.status).sort()).toEqual(['ACQUIRED', 'REVIEW']);
    for (const row of rows) {
      expect(row.paidAt).not.toBeNull();
      expect(row.supplierPurchase).toMatchObject({ upstreamOrderId: row.orderCode, costVnd: 2400n });
      expect(row.accounts).toHaveLength(row.supplierPurchase?.status === 'ACQUIRED' ? 1 : 0);
    }
    const held = rows.find(row => row.supplierPurchase?.status === 'REVIEW')!;
    await expect(orders.retrySupplierOrder(held.id, adminId)).rejects.toThrow();
    await expect(orders.retryDelivery(held.id, adminId)).rejects.toThrow();
    const notices = await db.jobOutbox.findMany({ where: { botId, jobType: 'SHOP_NOTICE' } });
    expect(notices).toHaveLength(1);
    expect(JSON.stringify(notices[0].payloadJson)).not.toContain(credential);
    const deliveries = await db.jobOutbox.findMany({ where: { botId, jobType: DELIVER_SUPPLIER_ORDER } });
    expect(deliveries).toHaveLength(1);
    const telegram = new Bot('123:fake');
    const recipients: number[] = [];
    telegram.api.config.use(async (_prev, method, payload) => {
      if (method !== 'sendMessage') throw new Error('Unexpected Telegram method');
      recipients.push(Number((payload as { chat_id: number }).chat_id));
      return { ok: true, result: { message_id: 1 } as never };
    });
    const outbox = new OutboxWorker(db, crypto, { getOrCreateBot: async () => telegram } as unknown as TelegramManagerService);
    const job = await db.jobOutbox.update({ where: { id: deliveries[0].id }, data: { nextRunAt: new Date(0) } });
    await Promise.all([outbox['processOne'](job), outbox['processOne'](job)]);
    const winner = rows.find(row => row.supplierPurchase?.status === 'ACQUIRED')!;
    expect(recipients).toEqual([winner.botUserId === userId ? 124567 : 129876]);
    expect((await db.order.findUniqueOrThrow({ where: { id: winner.id } })).status).toBe('DELIVERED');
    expect((await db.order.findUniqueOrThrow({ where: { id: held.id } })).status).toBe('PAID');
  });
});
