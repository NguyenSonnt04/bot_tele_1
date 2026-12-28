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
  const lookupKeys: string[] = [];
  let lookupUnavailable = false;
  let cash = 10_000;
  let loseResponse = true;
  let failTelegram = true;
  const nasteleBuys: number[] = [];
  const clonzenRequests: string[] = [];
  let clonzenKey: string;
  const roboticBuys: string[] = [];
  let roboticDeliveryReady = false;
  let botId: bigint, adminId: bigint, userId: bigint, supplierId: bigint;

  beforeAll(async () => {
    vi.stubEnv('SUPPLIER_API_ENDPOINTS', '{"Test Shop":"https://supplier.example/api"}');
    const fallback = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.roboticvn.com') {
        expect(new Headers(init?.headers).get('x-api-key')).toBe('fake-robotic');
        const success = (data: unknown) => Response.json({ data });
        const path = url.pathname;
        if (path === '/api/v2/wallet/balance') return success({ vnd: 5000, usd: 99 });
        if (path === '/api/v2/products') return Response.json({
          data: [{ id: 'prod_a', title: 'A' }], meta: { count: 1, limit: 100, offset: 0 },
        });
        if (path === '/api/v2/products/prod_a') return success({ id: 'prod_a', title: 'A', variants: [
          { id: 'manual', title: 'Manual', manual_upgrade: true, prices: { vnd: 2000 }, in_stock: true, available_quantity: 3 },
          ...['auto', 'timeout'].map(id => ({ id, title: id, manual_upgrade: false, prices: { vnd: 2400 }, in_stock: true, available_quantity: 3 })),
        ] });
        if (path === '/api/v2/products/prod_a/quote') {
          const body = JSON.parse(String(init?.body));
          expect(body).toEqual({ variant_id: expect.any(String), quantity: expect.any(Number), currency_code: 'vnd' });
          return success({ ...body, product_id: 'prod_a', unit_price: 2400, total: body.quantity * 2400,
            available_quantity: 3, can_purchase: true, realtime: true });
        }
        if (path === '/api/v2/orders' && init?.method === 'POST') {
          const body = JSON.parse(String(init.body));
          const id = body.items[0].variant_id;
          expect(body).toEqual({ items: [{ variant_id: id, quantity: 2 }], currency_code: 'vnd', payment_method: 'wallet' });
          roboticBuys.push(id);
          if (id === 'timeout') throw new Error('Unknown debit');
          return success({ order_id: 'order_a', status: 'completed', payment: { method: 'wallet', amount: 4800, currency_code: 'vnd' } });
        }
        if (path === '/api/v2/orders/order_a') return success({ id: 'order_a', status: 'completed', payment_status: 'captured',
          total: 4800, currency_code: 'vnd', items: [{ id: 'item_a', variant_id: 'auto', product_id: 'prod_a', quantity: 2 }] });
        if (path === '/api/v2/orders/order_a/delivery') {
          const rows = roboticDeliveryReady ? [
            { item_id: 'item_a', account: 'fixture-r1', password: 'license', additional_info: 'note' },
            { item_id: 'item_a', account: 'fixture-r2', password: 'license' },
          ] : [];
          return Response.json({ deliveredAccount: rows, delivered_accounts: rows });
        }
        throw new Error('Unexpected RoboticVN request');
      }
      if (url.hostname === 'api.clonzen.tech') {
        expect(url.protocol).toBe('https:');
        expect(new Headers(init?.headers).get('X-Api-Key')).toBe('fake-clonzen');
        expect(new Headers(init?.headers).has('Authorization')).toBe(false);
        if (url.pathname === '/api/v1/balance') return Response.json({ success: true, data: { balance: 5000, currency: 'VND' } });
        if (url.pathname === '/api/v1/products') return Response.json({ success: true, data: [
          { id: 'sp_a', name: 'Test C', price: 3000, stock: 8, min_quantity: 2, pricing_tiers: [{ quantity: 2, price: 2400 }] },
        ] });
        clonzenRequests.push(init?.method + ' ' + url.pathname);
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body));
          expect(body).toEqual({ product_id: 'sp_a', quantity: 2, request_id: expect.any(String) });
          clonzenKey = body.request_id;
          return Response.json({ success: true, data: { ...body, order_id: '482913', amount: 4800, status: 'PROCESSING' } }, { status: 202 });
        }
        expect(url.pathname).toBe('/api/v1/orders/' + clonzenKey);
        return Response.json({ success: true, data: {
          product_id: 'sp_a', quantity: 2, request_id: clonzenKey, order_id: '482913',
          amount: 4800, status: 'COMPLETED', items: ['fixture-c1|license', 'fixture-c2|license'],
        } });
      }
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
      if (url.pathname.startsWith('/api/orders/by-key/')) {
        expect(init?.method).toBe('GET');
        expect(init?.body).toBeUndefined();
        const key = decodeURIComponent(url.pathname.split('/').at(-1)!);
        lookupKeys.push(key);
        const receipt = receipts.get(key);
        return receipt && !lookupUnavailable ? Response.json(receipt) : new Response(null, { status: 404 });
      }
      if (url.pathname !== '/api/orders') return new Response(null, { status: 404 });
      expect(init?.method).toBe('POST');
      const order = JSON.parse(String(init?.body)) as { idempotencyKey: string; sku: string; quantity: number; maxTotalCostVnd: string; walletId: string };
      expect(order.maxTotalCostVnd).toBe(String(2500 * order.quantity));
      expect(order.walletId).toBe('fake-wallet');
      buyKeys.push(order.idempotencyKey);
      let receipt = receipts.get(order.idempotencyKey);
      if (!receipt) {
        const costVnd = 2400 * order.quantity;
        cash -= costVnd;
        receipt = { orderId: 'order-' + receipts.size, costVnd, status: 'COMPLETED',
          idempotencyKey: order.idempotencyKey, sku: order.sku, quantity: order.quantity,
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
    await due(DELIVER_SUPPLIER_ORDER);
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
    expect(buyKeys).toHaveLength(1);
    expect(lookupKeys).toEqual([buyKeys[0]]);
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
    expect(buyKeys).toHaveLength(1);
    expect(lookupKeys).toHaveLength(1);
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

  it('holds an uncertain debit when lookup is unavailable and admin retry also reads only', async () => {
    const before = { cash, buys: buyKeys.length, lookups: lookupKeys.length };
    const order = await checkout('legacy', 1);
    lookupUnavailable = true;
    loseResponse = true;
    try {
      await orders.confirmManualPayment(order.id, adminId);
      await due(SUPPLIER_PURCHASE);
      await purchasing.poll();
      await due(SUPPLIER_PURCHASE);
      await purchasing.poll();
      const review = async () => {
        const detail = await orders.getById(order.id, adminId);
        expect(detail.status).toBe('PAID');
        expect(detail.supplierPurchase).toMatchObject({ status: 'REVIEW', issue: expect.stringContaining('đối soát') });
        expect(detail.accounts).toHaveLength(0);
      };
      await review();
      await orders.retrySupplierOrder(order.id, adminId);
      await due(SUPPLIER_PURCHASE);
      await purchasing.poll();
      await review();
      expect(buyKeys).toHaveLength(before.buys + 1);
      expect(lookupKeys.slice(before.lookups)).toEqual([buyKeys[before.buys], buyKeys[before.buys]]);
      expect(cash).toBe(before.cash - 2400);
    } finally {
      lookupUnavailable = false;
      loseResponse = false;
    }
  });

  it('only accepts a configured shop name for new connections', async () => {
    const admin = { id: adminId };
    const { endpoints } = await adminApi.list(String(botId), admin);
    expect(Object.keys(endpoints).sort()).toEqual(['Clonzen', 'Nastele', 'RoboticVN', 'Test Shop']);
    for (const endpointName of ['custom', 'https://shop.example.com/api', 'constructor']) {
      await expect(adminApi.create(String(botId), { name: 'Example', endpointName, apiKey: 'fixture' }, admin))
        .rejects.toThrow('Chọn shop nguồn');
    }
  });

  it('uses the Clonzen preset, checks tiers and minimums, and polls an accepted order without buying twice', async () => {
    const admin = { id: adminId };
    const shop = await adminApi.create(String(botId), {
      name: 'Clonzen', endpointName: 'Clonzen', apiKey: 'fake-clonzen',
    }, admin);
    expect(shop).toMatchObject({ endpoint: 'https://api.clonzen.tech/api/v1', apiFormat: 'CLONZEN' });
    expect((await adminApi.list(String(botId), admin)).endpoints.Clonzen).toBe(shop.endpoint);
    expect(await adminApi.choices(String(botId), admin)).toContainEqual(expect.objectContaining({ id: shop.id, activationOnly: true }));
    await expect(adminApi.update(String(shop.id), { apiKey: 'other' }, admin)).rejects.toThrow('kết nối mới');
    expect(await adminApi.catalog(String(shop.id), String(botId), admin)).toEqual([
      { sku: 'sp_a', name: 'Test C', priceVnd: 3000n, stock: 8, minQuantity: 2 },
    ]);
    const product = await products.create({
      botId: Number(botId), name: 'Clonzen test', priceVnd: 5000, stockMode: 'SUPPLIER_API',
      supplierId: Number(shop.id), supplierSku: 'sp_a', supplierMaxCostVnd: 2500, supplierMinMinutes: 0,
    }, adminId);
    const checkout = (quantity: number) => orders.createAndReserve({ botId, botUserId: userId, productId: product.id, quantity });
    await expect(checkout(1)).rejects.toThrow('vượt tồn khả dụng');
    await expect(checkout(3)).rejects.toThrow('vượt tồn khả dụng');
    const order = await checkout(2);
    expect(clonzenRequests).toHaveLength(0);
    await orders.confirmManualPayment(order.id, adminId);
    await purchasing.poll();
    expect(await db.productAccount.count({ where: { orderId: order.id } })).toBe(0);
    await due(SUPPLIER_PURCHASE);
    await purchasing.poll();
    await deliver();
    const detail = await orders.getById(order.id, adminId);
    expect(detail.status).toBe('DELIVERED');
    expect(detail.supplierPurchase).toMatchObject({ upstreamOrderId: '482913', costVnd: 4800n, status: 'ACQUIRED' });
    expect(clonzenRequests).toEqual(['POST /api/v1/orders', 'GET /api/v1/orders/' + clonzenKey]);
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

  it('persists the RoboticVN order before delivery, retries reads only and stops on an ambiguous debit', async () => {
    const admin = { id: adminId };
    const shop = await adminApi.create(String(botId), {
      name: 'RoboticVN', endpointName: 'RoboticVN', apiKey: 'fake-robotic',
    }, admin);
    expect(shop).toMatchObject({ endpoint: 'https://api.roboticvn.com/api/v2', apiFormat: 'ROBOTICVN' });
    expect(await adminApi.balance(String(shop.id), admin)).toMatchObject({ balanceVnd: 5000n });
    expect(await adminApi.catalog(String(shop.id), String(botId), admin)).toEqual([{ id: 'prod_a', name: 'A' }]);
    expect(await adminApi.catalog(String(shop.id), String(botId), admin, 'prod_a')).toEqual([
      { sku: 'prod_a:auto', name: 'auto', priceVnd: 2400n, stock: 3 },
      { sku: 'prod_a:timeout', name: 'timeout', priceVnd: 2400n, stock: 3 },
    ]);
    const add = (sku: string) => products.create({
      botId: Number(botId), name: sku, priceVnd: 5000, stockMode: 'SUPPLIER_API', supplierId: Number(shop.id),
      supplierSku: sku, supplierMaxCostVnd: 2500, supplierMinMinutes: 0,
    }, adminId);
    await expect(add('prod_a')).rejects.toThrow('gói RoboticVN');
    const product = await add('prod_a:auto');
    const checkout = (productId: bigint, quantity = 2) => orders.createAndReserve({ botId, botUserId: userId, productId, quantity });
    await expect(checkout((await add('prod_a:manual')).id)).rejects.toThrow('vượt tồn');
    await expect(checkout(product.id, 3)).rejects.toThrow('vượt tồn');
    const order = await checkout(product.id);
    expect(roboticBuys).toEqual([]);
    await orders.confirmManualPayment(order.id, adminId);
    for (let i = 0; i < 3; i++) {
      await due(SUPPLIER_PURCHASE);
      await purchasing.poll();
      expect((await orders.getById(order.id, adminId)).supplierPurchase?.upstreamOrderId).toBe('order_a');
    }
    const pending = await orders.getById(order.id, adminId);
    expect(pending.supplierPurchase).toMatchObject({ status: 'REVIEW', canFetchDelivery: true });
    expect(pending.accounts).toHaveLength(0);
    roboticDeliveryReady = true;
    await orders.retrySupplierOrder(order.id, adminId);
    // PostgreSQL rounds next_run_at to milliseconds. Make the new job due
    // before polling on the application clock, just as for the read retries.
    await due(SUPPLIER_PURCHASE);
    await purchasing.poll();
    expect((await orders.getById(order.id, adminId)).supplierPurchase?.status).toBe('ACQUIRED');
    await deliver();
    const detail = await orders.getById(order.id, adminId);
    expect(detail.status).toBe('DELIVERED');
    expect(detail.supplierPurchase).toMatchObject({ costVnd: 4800n, status: 'ACQUIRED' });
    expect(detail.accounts).toHaveLength(2);
    expect(sent.at(-1)).toContain('fixture-r1|license');
    const uncertain = await checkout((await add('prod_a:timeout')).id);
    await orders.confirmManualPayment(uncertain.id, adminId);
    await due(SUPPLIER_PURCHASE);
    await purchasing.poll();
    expect((await orders.getById(uncertain.id, adminId)).supplierPurchase).toMatchObject({ status: 'REVIEW', needsReconciliation: true });
    await expect(orders.retrySupplierOrder(uncertain.id, adminId)).rejects.toThrow('Kiểm tra lịch sử');
    expect(roboticBuys).toEqual(['auto', 'timeout']);
  });
});
