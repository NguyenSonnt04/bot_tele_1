import { ConfigService } from '@nestjs/config';
import { Bot } from 'grammy';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../common/audit/audit.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { OrdersService } from '../modules/orders/orders.service';
import { ProductsService } from '../modules/products/products.service';
import { SupplierApi } from '../modules/suppliers/supplier-api';
import { DELIVER_SUPPLIER_ORDER, SUPPLIER_PURCHASE, SupplierFulfillment } from '../modules/suppliers/supplier-fulfillment';
import { SuppliersController } from '../modules/suppliers/suppliers.controller';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import type { TelegramManagerService } from '../modules/telegram/telegram-manager.service';

describe('Prepaid supplier orders', () => {
  const db = new PrismaService();
  const config = new ConfigService();
  const crypto = new CryptoService(config);
  const audit = new AuditService(db);
  const api = new SupplierApi(crypto);
  const adminApi = new SuppliersController(db, crypto, api, audit);
  const orders = new OrdersService(db, crypto, audit, config, api);
  const products = new ProductsService(db, crypto, audit);
  const purchasing = new SupplierFulfillment(db, api, crypto);
  const otherWorker = new SupplierFulfillment(db, api, crypto);
  const telegram = new Bot('123:fake');
  const sent: string[] = [];
  const worker = new OutboxWorker(db, crypto, { getOrCreateBot: async () => telegram } as unknown as TelegramManagerService);
  const receipts = new Map<string, object>();
  const buyKeys: string[] = [];
  let cash = 10_000;
  let loseResponse = true;
  let failTelegram = true;
  const nasteleBuys: number[] = [];
  let botId: bigint, adminId: bigint, userId: bigint, supplierId: bigint;

  beforeAll(async () => {
    vi.stubEnv('SUPPLIER_API_ENDPOINTS', '{"Test Shop":"https://supplier.example/api"}');
    const fallback = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'nastele.online') {
        expect(new Headers(init?.headers).get('X-API-Key')).toBe('fake-nastele');
        if (url.pathname.endsWith('/balance')) return Response.json({ success: true, data: { balance: 10000, currency: 'VND' } });
        if (url.pathname.endsWith('/products')) return Response.json({ success: true, data: [
          { id: 43, name: 'Test catalog', price: 3000, stock: 5 },
        ] });
        if (url.pathname.includes('/products/')) return Response.json({ success: true, data: {
          id: Number(url.pathname.split('/').at(-1)), price: 3000, stock: 5,
          wholesale_tiers: [{ minQuantity: 2, unitPrice: 2400 }],
        } });
        const body = JSON.parse(String(init?.body)) as { productId: number; qty: number };
        expect(body).toEqual({ productId: body.productId, qty: 2 });
        nasteleBuys.push(body.productId);
        if (body.productId === 44) throw new Error('Timeout after debit');
        return Response.json({ success: true, data: { orderId: 2244, totalAmount: 4800, items: [
          { quantity: 2, accounts: ['nastele-first|license', 'nastele-second|license'] },
        ] } });
      }
      if (url.hostname !== 'supplier.example') return fallback(input, init);
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fake-secret');
      if (url.pathname === '/api/balance') return Response.json({ walletId: 'fake-wallet', balanceVnd: cash });
      if (url.pathname === '/api/stock') return Response.json({ available: 3, unitCostVnd: 2400 });
      if (url.pathname !== '/api/orders') return new Response(null, { status: 404 });
      const order = JSON.parse(String(init?.body)) as { idempotencyKey: string; sku: string; quantity: number; maxTotalCostVnd: string; walletId: string };
      expect(order.maxTotalCostVnd).toBe(String(2500 * order.quantity));
      expect(order.walletId).toBe('fake-wallet');
      buyKeys.push(order.idempotencyKey);
      let receipt = receipts.get(order.idempotencyKey);
      if (!receipt) {
        const costVnd = 2400 * order.quantity;
        cash -= costVnd;
        receipt = { orderId: 'order-' + receipts.size, costVnd,
          items: Array.from({ length: order.quantity }, (_, index) => ({
            content: `fixture-${order.sku}-${index}:license`,
            expiresAt: new Date(Date.now() + (order.sku === 'today' ? 30 : 120) * 60_000).toISOString(),
          })) };
        receipts.set(order.idempotencyKey, receipt);
        if (loseResponse) {
          loseResponse = false;
          return new Response(null, { status: 502 });
        }
      }
      return Response.json(receipt);
    });
    telegram.api.config.use(async (_prev, method, payload) => {
      if (method === 'sendDocument') return { ok: true, result: { message_id: 2 } as never };
      if (method !== 'sendMessage') throw new Error('Unexpected Telegram method: ' + method);
      if (failTelegram) {
        failTelegram = false;
        throw new Error('Temporary Telegram failure');
      }
      sent.push((payload as { text: string }).text);
      return { ok: true, result: { message_id: 1 } as never };
    });
    adminId = (await db.adminUser.findFirstOrThrow({ where: { isSuperAdmin: true, isActive: true } })).id;
    botId = (await db.bot.create({ data: { name: 'Supplier API E2E', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false } })).id;
    userId = (await db.botUser.create({ data: { botId, telegramUserId: 987654321 } })).id;
    const supplier = await adminApi.create(String(botId), {
      name: 'Test Shop', endpointName: 'Test Shop', apiKey: 'fake-secret', lowBalanceVnd: 6_000,
    }, { id: adminId });
    expect(supplier).not.toHaveProperty('apiKeyEncrypted');
    supplierId = supplier.id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    if (botId) {
      await db.jobOutbox.deleteMany({ where: { botId } });
      await db.auditLog.deleteMany({ where: { botId } });
      await db.productAccount.deleteMany({ where: { botId } });
      await db.order.deleteMany({ where: { botId } });
      await db.product.deleteMany({ where: { botId } });
      await db.botUser.deleteMany({ where: { botId } });
      await db.bot.delete({ where: { id: botId } });
    }
    await db.$disconnect();
  });

  async function checkout(sku: string, quantity: number) {
    const product = await products.create({
      botId: Number(botId), name: sku, priceVnd: 5000, stockMode: 'SUPPLIER_API',
      supplierId: Number(supplierId), supplierSku: sku, supplierMaxCostVnd: 2500, supplierMinMinutes: 60,
    }, adminId);
    return orders.createAndReserve({ botId, botUserId: userId, productId: product.id, quantity });
  }

  async function due(jobType: string, status: 'PENDING' | 'PROCESSING' = 'PENDING') {
    await db.jobOutbox.updateMany({ where: { botId, jobType, status }, data: { nextRunAt: new Date(0) } });
  }

  async function deliver() {
    const job = await db.jobOutbox.findFirst({
      where: { botId, jobType: DELIVER_SUPPLIER_ORDER, status: { in: ['PENDING', 'PROCESSING'] }, nextRunAt: { lte: new Date() } },
    });
    if (job) await worker['processOne'](job);
  }

  it('charges only after payment, recovers the same purchase, and retries delivery without buying again', async () => {
    const order = await checkout('fresh', 2);
    await purchasing.poll();
    expect(cash).toBe(10_000);
    expect(buyKeys).toHaveLength(0);
    expect(await db.productAccount.count({ where: { orderId: order.id } })).toBe(0);

    const confirmation = await orders.confirmManualPayment(order.id, adminId);
    expect(confirmation.order.status).toBe('PAID');
    await expect(orders.confirmManualPayment(order.id, adminId)).rejects.toThrow();
    await purchasing.poll();
    expect(cash).toBe(5200);
    expect(buyKeys).toHaveLength(1);
    // Simulate recovery after the worker loses a claim before recording its result.
    await db.jobOutbox.updateMany({ where: { botId, jobType: SUPPLIER_PURCHASE }, data: { status: 'PROCESSING' } });
    await due(SUPPLIER_PURCHASE, 'PROCESSING');
    await Promise.all([purchasing.poll(), otherWorker.poll()]);
    expect(buyKeys).toEqual([buyKeys[0], buyKeys[0]]);
    expect(receipts.size).toBe(1);
    expect(cash).toBe(5200);
    expect(await adminApi.balance(String(supplierId), { id: adminId })).toEqual({ balanceVnd: 5200n, low: true });

    await deliver();
    expect((await orders.getById(order.id, adminId)).status).toBe('PAID');
    await db.jobOutbox.updateMany({
      where: { botId, jobType: DELIVER_SUPPLIER_ORDER, status: 'PENDING' },
      data: { status: 'PROCESSING', nextRunAt: new Date(0) },
    });
    await deliver();
    const detail = await orders.getById(order.id, adminId);
    expect(detail.status).toBe('DELIVERED');
    expect(detail.supplierPurchase).toMatchObject({ upstreamOrderId: 'order-0', costVnd: 4800n, status: 'ACQUIRED' });
    expect(detail.accounts).toHaveLength(2);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('fixture-fresh-1:license');
    expect(buyKeys).toHaveLength(2);
  });

  it('blocks checkout on insufficient wallet funds and withholds paid items that are too close to expiry', async () => {
    await expect(checkout('too-many', 3)).rejects.toThrow('vượt tồn khả dụng');
    const order = await checkout('today', 1);
    await orders.confirmManualPayment(order.id, adminId);
    await purchasing.poll();
    await deliver();
    const detail = await orders.getById(order.id, adminId);
    expect(detail.status).toBe('PAID');
    expect(detail.supplierPurchase).toMatchObject({ upstreamOrderId: 'order-1', costVnd: 2400n, status: 'REVIEW' });
    expect(detail.supplierPurchase?.issue).toContain('đủ hạn');
    expect(detail.accounts).toHaveLength(0);
    await expect(orders.retrySupplierOrder(order.id, adminId)).rejects.toThrow('Đối soát');
    expect(sent).toHaveLength(1);
  });

  it('uses the Nastele contract and sends an ambiguous purchase to review without repeating the debit', async () => {
    const admin = { id: adminId };
    const nastele = await adminApi.create(String(botId), {
      name: 'Nastele', endpointName: 'Nastele', apiKey: 'fake-nastele',
    }, admin);
    expect(await adminApi.catalog(String(nastele.id), String(botId), admin)).toEqual([
      { sku: '43', name: 'Test catalog', priceVnd: 3000n, stock: 5 },
    ]);
    async function add(sku: string, minMinutes: number) {
      return products.create({
        botId: Number(botId), name: 'Nastele ' + sku, priceVnd: 5000, stockMode: 'SUPPLIER_API', supplierId: Number(nastele.id),
        supplierSku: sku, supplierMaxCostVnd: 2500, supplierMinMinutes: minMinutes,
      }, adminId);
    }
    await expect(add('43', 60)).rejects.toThrow('từ lúc kích hoạt');
    const good = await add('43', 0);
    const uncertain = await add('44', 0);
    for (const product of [good, uncertain]) {
      const order = await orders.createAndReserve({ botId, botUserId: userId, productId: product.id, quantity: 2 });
      await orders.confirmManualPayment(order.id, adminId);
      await purchasing.poll();
      await deliver();
      const detail = await orders.getById(order.id, adminId);
      if (product === good) {
        expect(detail.status).toBe('DELIVERED');
        expect(detail.supplierPurchase).toMatchObject({ upstreamOrderId: '2244', costVnd: 4800n });
      } else {
        expect(detail.status).toBe('PAID');
        expect(detail.supplierPurchase).toMatchObject({ status: 'REVIEW', needsReconciliation: true });
        await expect(orders.retrySupplierOrder(order.id, adminId)).rejects.toThrow('Kiểm tra lịch sử');
      }
    }
    await purchasing.poll();
    expect(nasteleBuys).toEqual([43, 44]);
  });
});
