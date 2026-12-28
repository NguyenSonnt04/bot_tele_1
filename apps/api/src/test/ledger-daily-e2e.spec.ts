import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Bot } from 'grammy';
import { afterAll, expect, it, vi } from 'vitest';
import { AuditService } from '../common/audit/audit.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { DashboardService } from '../modules/dashboard/dashboard.service';
import { OrdersService } from '../modules/orders/orders.service';
import { PaymentsService } from '../modules/payments/payments.service';
import { RefundService } from '../modules/payments/refund.service';
import { ReconciliationService } from '../modules/payments/reconciliation.service';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import type { TelegramManagerService } from '../modules/telegram/telegram-manager.service';
import { TicketsService } from '../modules/tickets/tickets.service';

const db = new PrismaService();
afterAll(() => db.$disconnect());

it('T19 reconciles GD01–08 and BH01 against the bank, dashboard, allocations and both stock pools', async () => {
  const config = new ConfigService();
  const crypto = new CryptoService(config);
  const orders = new OrdersService(db, crypto, new AuditService(db), config);
  const payments = new PaymentsService(db, crypto, orders, config);
  const tickets = new TicketsService(db, crypto);
  const { id: botId } = await db.bot.create({ data: {
    name: 'T19 fixture', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
  } });
  const staff = (role: 'OWNER' | 'ACCOUNTANT') => db.adminUser.create({ data: {
    username: randomUUID(), passwordHash: 'unused', permissions: { create: { role, botId } },
  } });
  const admin = await staff('OWNER'), accountant = await staff('ACCOUNTANT');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No network in T19')));
  try {
    const user = await db.botUser.create({ data: { botId, telegramUserId: 101n } });
    const channel = await db.paymentChannel.create({ data: {
      botId, provider: 'BANK', bankBin: '970416', bankCode: 'ACB', accountNumber: '990' + botId, accountHolder: 'TEST',
    } });
    async function stock(name: string, priceVnd: bigint, count: number) {
      const product = await db.product.create({ data: { botId, name, priceVnd, stockMode: 'ACCOUNT_POOL' } });
      await db.productAccount.createMany({ data: Array.from({ length: count }, () => {
        const item = randomUUID();
        return { botId, productId: product.id, credentialEncrypted: crypto.encrypt(item),
          credentialHash: crypto.hashCredential(item), searchHint: 'fixture' };
      }) });
      return product;
    }
    const a = await stock('3211', 45000n, 10);
    const b = await stock('3207', 25000n, 5);
    async function reserve(product: typeof a, quantity: number) {
      const reservedUntil = new Date(Date.now() + 600000);
      const order = await db.order.create({ data: {
        botId, botUserId: user.id, productId: product.id, orderCode: 'NT' + randomBytes(7).toString('hex').toUpperCase(),
        productSnapshotJson: { stockMode: 'ACCOUNT_POOL', warrantyHours: 48 }, reservedUntil, quantity,
        paymentChannelId: channel.id, unitPriceVnd: product.priceVnd, totalVnd: product.priceVnd * BigInt(quantity),
      } });
      const rows = await db.productAccount.findMany({ where: { productId: product.id, status: 'AVAILABLE' }, take: quantity });
      await db.productAccount.updateMany({ where: { id: { in: rows.map(row => row.id) } },
        data: { orderId: order.id, status: 'RESERVED', reservedUntil } });
      return order;
    }
    const first = await reserve(a, 1);
    const second = await reserve(b, 2);
    const short = await reserve(a, 1);
    const fourth = await reserve(b, 1);
    const now = new Date();
    const record = (ref: string, vnd: bigint, code: string) =>
      payments.recordBank(botId, admin.id, channel.id, ref, vnd, code, now);
    await record('FT000001', 45000n, first.orderCode);
    await expect(record('FT000001', 45000n, first.orderCode)).rejects.toMatchObject({ status: 409 });
    await record('FT000002', 50000n, second.orderCode);
    const duplicate = await record('FT000003', 50000n, second.orderCode);
    await record('FT000004', 40000n, short.orderCode);
    const over = await record('FT000005', 30000n, fourth.orderCode);
    await record('FT000006', 25000n, 'no match');
    await db.order.update({ where: { id: short.id }, data: { reservedUntil: new Date(0) } });
    await orders.releaseExpiredReservations();
    expect((await db.order.findUniqueOrThrow({ where: { id: short.id } })).status).toBe('EXPIRED');

    const telegram = new Bot('123:fake');
    telegram.api.config.use(async (_prev, method) => {
      if (!['sendMessage', 'sendDocument'].includes(method)) throw new Error('Unexpected Telegram method');
      return { ok: true, result: { message_id: 1 } as never };
    });
    const worker = new OutboxWorker(db, crypto, { getOrCreateBot: async () => telegram } as unknown as TelegramManagerService);
    const jobs = await db.jobOutbox.findMany({ where: { botId, jobType: 'DELIVER_ORDER' } });
    expect(jobs).toHaveLength(3);
    for (const job of jobs) await worker['processOne'](job);
    expect(await db.order.count({ where: { botId, status: 'DELIVERED' } })).toBe(3);

    async function checkStock(productId: bigint, expected: number[]) {
      const product = await db.product.findUniqueOrThrow({ where: { id: productId } });
      const rows = await db.productAccount.findMany({ where: { productId }, select: { status: true } });
      expect(rows).toHaveLength(expected.reduce((sum, n) => sum + n, 0));
      expect(['AVAILABLE', 'RESERVED', 'SOLD', 'WARRANTY_REPLACED', 'DEFECTIVE']
        .map(status => rows.filter(row => row.status === status).length)).toEqual(expected);
      expect([product.availableCount, product.reservedCount, product.soldCount,
        product.warrantyReplacedCount, product.defectiveCount]).toEqual(expected);
    }
    await checkStock(a.id, [9, 0, 1, 0, 0]);
    await checkStock(b.id, [2, 0, 3, 0, 0]);
    const receipts = await db.paymentTransaction.findMany({
      where: { botId, direction: 'IN' }, orderBy: { id: 'asc' }, include: { allocations: { include: { order: true } } },
    });
    const bank = receipts.reduce((sum, r) => sum + r.amountVnd, 0n);
    expect(bank).toBe(240000n);
    // Partial allocations on an expired order are still pending money, never sales.
    const held = receipts.map(r => r.amountVnd - r.allocations.reduce((sum, line) =>
      line.order.status === 'DELIVERED' ? sum + line.allocatedVnd : sum, 0n));
    expect(held).toEqual([0n, 0n, 50000n, 40000n, 5000n, 25000n]);
    const pending = held.reduce((sum, n) => sum + n, 0n);
    const dashboard = new DashboardService(db);
    const reportAt = new Date();
    const d1Report = await dashboard.getSummary(botId, admin.id, reportAt);
    const day1 = d1Report.revenue.today;
    expect(day1).toMatchObject({ totalVnd: 120000, ordersCount: 3 });
    expect(d1Report.revenue.averageOrderValueMonth).toBe(40000);
    expect(day1.totalVnd / day1.ordersCount).toBe(40000);
    expect(BigInt(day1.totalVnd) + pending).toBe(bank);

    // D2 is a second logical checkpoint. Its statement lines are independent test inputs.
    const sold = await db.productAccount.findFirstOrThrow({ where: { orderId: first.id, status: 'SOLD' } });
    const ticket = await tickets.createCustomerTicket({ botId, botUserId: user.id, orderId: first.id,
      subject: 'BH01', message: 'Test exchange' });
    await tickets.swapWarrantyAccount(ticket.id, sold.id, 'Test warranty exchange', admin.id);
    await orders.recordStatus(fourth.id, admin.id, 'DELIVERED', 'REFUNDED');
    await checkStock(a.id, [8, 0, 0, 1, 1]);
    await checkStock(b.id, [2, 0, 2, 0, 1]);
    const refund = await db.auditLog.findFirstOrThrow({ where: {
      botId, action: 'ORDER_RECORD_STATUS', targetId: String(fourth.id),
    } });
    expect(refund.metadataRedacted).toMatchObject({ status: 'REFUNDED', refundedVnd: '25000' });
    const revenueRefund = BigInt((refund.metadataRedacted as { refundedVnd: string }).refundedVnd);
    const gd07 = { transactionId: duplicate.id, amountVnd: 50000n };
    const gd08 = { transactionId: over.id, amountVnd: 30000n };
    expect(gd07.transactionId).toBe(receipts[2].id);
    expect(gd08.transactionId).toBe(receipts[4].id);
    expect(gd07.amountVnd).toBe(held[2]);
    expect(gd08.amountVnd - revenueRefund).toBe(held[4]);
    const out = gd07.amountVnd + gd08.amountVnd;
    const heldRefund = out - revenueRefund;
    expect([out, heldRefund, pending - heldRefund]).toEqual([80000n, 55000n, 65000n]);
    const netSales = (await db.order.aggregate({ where: { botId, status: 'DELIVERED' }, _sum: { totalVnd: true } }))._sum.totalVnd;
    expect(netSales).toBe(95000n);
    expect(bank - out).toBe(160000n);
    expect(bank - out).toBe((netSales ?? 0n) + pending - heldRefund);

    // A live sales summary is recomputed from order status. Compare the two-day
    // aggregate without treating the chart as an immutable D1 accounting close.
    const d2Report = await dashboard.getSummary(botId, admin.id, new Date(reportAt.getTime() + 86400000));
    expect(d2Report.revenue.today).toMatchObject({ totalVnd: 0, ordersCount: 0 });
    const twoDays = d2Report.chart.slice(-2);
    expect(twoDays.reduce((sum, point) => sum + point.ordersCount, 0)).toBe(2);
    expect(BigInt(twoDays.reduce((sum, point) => sum + point.totalVnd, 0))).toBe(netSales);

    // The two independent statement totals above must also agree with real
    // two-person refund decisions. GD08 covers an order and an excess.
    const refunds = new RefundService(db);
    // Actual disbursement predates approval. Keep immutable approval evidence at its real timestamp.
    await db.paymentTransaction.updateMany({ where: { id: { in: [gd07.transactionId, gd08.transactionId] } },
      data: { occurredAt: new Date('2025-04-29T05:00:00Z') } });
    async function confirm(transactionId: bigint, orderId: bigint | null, amountVnd: bigint, bankRefCode: string) {
      const request = await refunds.run(botId, transactionId, admin.id, {
        requestId: randomUUID(), orderId: orderId === null ? null : String(orderId),
        amountVnd: String(amountVnd), reason: 'T19 statement',
      });
      const pending = request.refunds.find(r => r.status === 'REQUESTED')!;
      expect(pending).toMatchObject({ amountVnd: String(amountVnd), canReview: false });
      const result = await refunds.run(botId, transactionId, accountant.id, {
        refundId: BigInt(pending.id), decision: 'COMPLETED', bankRefCode,
        paidAt: '2025-04-30T05:00:00Z', paidAmountVnd: String(amountVnd),
      });
      expect(result.refunds.find(r => r.id === pending.id)).toMatchObject({ status: 'COMPLETED', bankRefCode });
    }
    await confirm(gd07.transactionId, null, gd07.amountVnd, 'GD07-' + botId);
    await confirm(gd08.transactionId, fourth.id, revenueRefund, 'GD08-' + botId);
    await confirm(gd08.transactionId, null, gd08.amountVnd - revenueRefund, 'GD08-' + botId);

    // Date the isolated records inside a rollback-only transaction. This
    // exercises both real closes without weakening the immutability triggers.
    const reconciliation = new ReconciliationService(db);
    const rollback = new Error('discard T19 dated statements');
    try {
      await db.$transaction(async tx => {
        const d1 = '2025-04-29', d2 = '2025-04-30';
        const firstDay = new Date(d1 + 'T05:00:00Z'), nextDay = new Date(d2 + 'T05:00:00Z');
        await tx.paymentTransaction.updateMany({ where: { botId }, data: { occurredAt: firstDay } });
        await tx.paymentAllocation.updateMany({ where: { transaction: { botId } }, data: { createdAt: firstDay } });
        await tx.order.updateMany({ where: { botId, paidAt: { not: null } }, data: { paidAt: firstDay } });
        await tx.auditLog.update({ where: { id: refund.id }, data: { createdAt: nextDay } });
        const approvals = await tx.refund.findMany({ where: { transaction: { botId } } });
        expect(approvals).toHaveLength(3);
        expect(approvals.every(r => +r.updatedAt > +nextDay)).toBe(true);
        const preview = (date: string) => reconciliation.within(tx, botId, accountant.id, date);
        const close = async (date: string, bankInVnd: string, bankOutVnd: string) => {
          const report = await preview(date);
          expect(report.blockers).toEqual([]);
          return reconciliation.within(tx, botId, accountant.id, date, {
            version: report.version, requestId: randomUUID(), bankInVnd, bankOutVnd, statementRef: 'T19-' + date,
          });
        };
        const saved = await close(d1, '240000', '0');
        expect(saved).toMatchObject({ closed: true, salesVnd: '120000', heldVnd: '120000', walletVnd: '0', stockMismatchCount: 0 });
        const next = await close(d2, '0', '80000');
        expect(next).toMatchObject({ closed: true, salesVnd: '-25000', heldVnd: '-55000', walletVnd: '0', stockMismatchCount: 0 });
        expect(next.adjustments).toHaveLength(2);
        expect(await preview(d1)).toEqual(saved);
        throw rollback;
      }, { timeout: 15000, isolationLevel: 'Serializable' });
    } catch (error) {
      if (error !== rollback) throw error;
    }
  } finally {
    vi.unstubAllGlobals();
    await db.jobOutbox.deleteMany({ where: { botId } });
    await db.auditLog.deleteMany({ where: { botId } });
    await db.refund.deleteMany({ where: { transaction: { botId } } });
    await db.ticket.deleteMany({ where: { botId } });
    await db.productAccount.deleteMany({ where: { botId } });
    await db.order.deleteMany({ where: { botId } });
    await db.product.deleteMany({ where: { botId } });
    await db.bot.delete({ where: { id: botId } });
    await db.adminUser.deleteMany({ where: { id: { in: [admin.id, accountant.id] } } });
  }
}, 20000);
