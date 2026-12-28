import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { SupplierApiFormat } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../common/audit/audit.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { AccountsService } from '../modules/accounts/accounts.service';
import { ProductsService } from '../modules/products/products.service';
import { OrdersService } from '../modules/orders/orders.service';
import { SupplierApi } from '../modules/suppliers/supplier-api';
import { DELIVER_SUPPLIER_ORDER, SUPPLIER_PURCHASE, SupplierFulfillment } from '../modules/suppliers/supplier-fulfillment';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import type { TelegramManagerService } from '../modules/telegram/telegram-manager.service';

describe('Supplier credentials are exclusive even across products', () => {
  const db = new PrismaService();
  const config = new ConfigService();
  const crypto = new CryptoService(config);
  const api = new SupplierApi(crypto);
  const orders = new OrdersService(db, crypto, new AuditService(db), config, api);
  const accounts = new AccountsService(db, crypto, new AuditService(db), new ProductsService(db, crypto, new AuditService(db)));
  const worker = new SupplierFulfillment(db, api, crypto);
  const sendMessage = vi.fn().mockResolvedValue({ message_id: 1 });
  const telegram = new OutboxWorker(db, crypto, {
    getOrCreateBot: async () => ({ api: { sendMessage, sendDocument: vi.fn().mockResolvedValue({ message_id: 2 }) } }),
  } as unknown as TelegramManagerService);
  let adminId: bigint, botId: bigint, userId: bigint, poolId: bigint;
  const request = vi.fn();

  beforeAll(async () => {
    vi.spyOn(api, 'availability').mockResolvedValue(10);
    vi.spyOn(api as unknown as { request: typeof request }, 'request').mockImplementation(request);
    adminId = (await db.adminUser.findFirstOrThrow({ where: { isSuperAdmin: true, isActive: true } })).id;
    botId = (await db.bot.create({ data: {
      name: 'Duplicate supply fixtures', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
      notificationRecipients: { create: { title: 'Mock', chatId: '1', chatType: 'private' } },
    } })).id;
    userId = (await db.botUser.create({ data: { botId, telegramUserId: 57321 } })).id;
    poolId = (await db.product.create({ data: { botId, name: 'Local', priceVnd: 5000 } })).id;
  });

  afterAll(async () => {
    if (botId) {
      await db.jobOutbox.deleteMany({ where: { botId } });
      await db.auditLog.deleteMany({ where: { botId } });
      await db.productAccount.deleteMany({ where: { botId } });
      await db.order.deleteMany({ where: { botId } });
      await db.product.deleteMany({ where: { botId } });
      await db.bot.delete({ where: { id: botId } });
    }
    await db.$disconnect();
  });

  async function purchase(apiFormat: SupplierApiFormat, items: string[]) {
    const supplier = await db.supplierConnection.create({ data: {
      botId, apiFormat, name: 'Fixture', walletId: 'fixture', endpoint: 'https://example.invalid', apiKeyEncrypted: 'unused',
    } });
    const product = await db.product.create({ data: {
      botId, name: 'API', stockMode: 'SUPPLIER_API', priceVnd: 5000, supplierId: supplier.id,
    } });
    const sku = apiFormat === 'ROBOTICVN' ? 'prod:var' : '42';
    const key = randomUUID();
    const channel = await db.paymentChannel.create({ data: {
      botId, provider: 'BANK', bankBin: '970416', bankCode: 'ACB', accountNumber: '99' + product.id, accountHolder: 'QA',
    } });
    const order = await db.order.create({ data: {
      paymentChannelId: channel.id,
      allocations: { create: { allocatedVnd: items.length * 5000, transaction: { create: {
        botId, channelId: channel.id, provider: 'BANK', providerTxId: randomUUID(), matchStatus: 'MATCHED',
        amountVnd: items.length * 5000, occurredAt: new Date(), transferContent: 'QA', rawPayloadJson: {},
      } } } },
      botId, botUserId: userId, productId: product.id, quantity: items.length, unitPriceVnd: 5000, totalVnd: items.length * 5000,
      productSnapshotJson: { name: product.name, stockMode: product.stockMode }, status: 'PAID', paidAt: new Date(), orderCode: key,
      supplierPurchase: { create: { supplierId: supplier.id, sku, requestKey: key, maxCostVnd: 3000, minMinutes: 0 } },
    } });
    request.mockReset();
    switch (apiFormat) {
      case 'GENERIC':
        request.mockResolvedValueOnce({ orderId: '123', costVnd: 4000, items: items.map(content => ({ content })) });
        break;
      case 'NASTELE':
        request.mockResolvedValueOnce({ orderId: 123, totalAmount: 4000, items: [{ accounts: items }] });
        break;
      case 'CLONZEN':
        request.mockResolvedValueOnce({ request_id: key, product_id: sku, quantity: items.length, status: 'COMPLETED',
          order_id: '123', amount: 4000, items });
        break;
      case 'ROBOTICVN':
        request.mockResolvedValueOnce({ data: { order_id: '123' } })
          .mockResolvedValueOnce({ data: { id: '123', payment_status: 'paid', currency_code: 'vnd', total: 4000,
            items: [{ id: 'row', variant_id: 'var', quantity: items.length }] } })
          .mockResolvedValueOnce({ delivered_accounts: items.map(item => {
            const [account, additional_info] = item.split('\n');
            return { account, additional_info };
          }) });
    }
    const job = await db.jobOutbox.create({ data: {
      botId, jobType: 'TEST_' + SUPPLIER_PURCHASE, payloadJson: { orderId: String(order.id) }, nextRunAt: new Date(0),
    } });
    await worker['process'](job);
    return { order, job };
  }

  const delivery = (id: bigint) => db.jobOutbox.findFirst({
    where: { botId, jobType: DELIVER_SUPPLIER_ORDER, payloadJson: { path: ['orderId'], equals: String(id) } },
  });

  it.each(['GENERIC', 'NASTELE', 'CLONZEN', 'ROBOTICVN'] as const)('holds an entire partial duplicate from %s without another debit', async format => {
    const secret = format + '-fixture|test-only';
    await db.productAccount.create({ data: {
      productId: poolId, botId, credentialEncrypted: crypto.encrypt(secret), credentialHash: crypto.hashCredential(secret), searchHint: '',
    } });
    const { order, job } = await purchase(format, [' ' + secret + ' ', 'fresh-' + format]);
    const detail = await orders.getById(order.id, adminId);
    expect(detail.supplierPurchase).toMatchObject({ status: 'REVIEW', costVnd: 4000n, upstreamOrderId: '123', issue: expect.stringContaining('trùng') });
    expect(detail.status).toBe('PAID');
    expect(detail.paidAt).toEqual(order.paidAt);
    expect(detail.accounts).toHaveLength(0);
    expect(detail.statusOptions).toEqual(['REFUNDED']);
    expect(await delivery(order.id)).toBeNull();
    const calls = request.mock.calls.length;
    await worker['process'](job);
    await expect(orders.retrySupplierOrder(order.id, adminId)).rejects.toThrow();
    await expect(orders.retryDelivery(order.id, adminId)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(calls);
    const notices = await db.jobOutbox.findMany({ where: { botId, jobType: 'SHOP_NOTICE' }, select: { payloadJson: true } });
    expect(JSON.stringify(notices)).toContain(order.orderCode);
    expect(JSON.stringify(notices)).not.toContain(secret);
    await orders.recordStatus(order.id, adminId, 'PAID', 'REFUNDED');
    expect((await orders.getById(order.id, adminId)).supplierPurchase).toMatchObject({ costVnd: 4000n, upstreamOrderId: '123' });
    expect(await db.productAccount.count({ where: { productId: poolId, credentialHash: crypto.hashCredential(secret), status: 'AVAILABLE' } })).toBe(1);
  });

  it('does not treat a changed delivery note as a different login', async () => {
    const login = randomUUID() + '|fixture';
    const first = await purchase('ROBOTICVN', [login + '\nnote A', randomUUID()]);
    const second = await purchase('ROBOTICVN', [login + '\nnote B', randomUUID()]);
    expect(await delivery(first.order.id)).toBeTruthy();
    expect(await delivery(second.order.id)).toBeNull();
    expect((await orders.getById(second.order.id, adminId)).supplierPurchase?.status).toBe('REVIEW');
    await expect(db.productAccount.create({ data: {
      botId, productId: poolId, credentialEncrypted: crypto.encrypt(login),
      credentialHash: crypto.hashCredential(login), searchHint: '',
    } })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects a private login across local pools even with optional filtering off', async () => {
    const other = await db.product.create({ data: { botId, name: 'Other pool', priceVnd: 5000 } });
    const login = randomUUID();
    const results = await Promise.allSettled([poolId, other.id].map(id =>
      accounts.addSingle(id, { credential: login, checkDuplicate: false }, adminId)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const bulk = await accounts.addBulk(poolId, { rawText: login + '\n' + login, checkDuplicate: false }, adminId);
    expect(bulk).toMatchObject({ added: 0, skippedDuplicates: 2 });
    expect(await db.productAccount.count({ where: { credentialHash: crypto.hashCredential(login) } })).toBe(1);
  });

  it('guards both directions of multiline local imports and edits with duplicate checks off', async () => {
    const login = randomUUID();
    const local = await accounts.addSingle(poolId, { credential: login + '\nlocal note', checkDuplicate: false }, adminId);
    const held = await purchase('GENERIC', [login + '\nchanged note', randomUUID()]);
    expect((await orders.getById(held.order.id, adminId)).supplierPurchase?.status).toBe('REVIEW');
    const sold = randomUUID();
    const first = await purchase('GENERIC', [sold, randomUUID()]);
    expect(await delivery(first.order.id)).toBeTruthy();
    await expect(accounts.addSingle(poolId, { credential: sold + '\nextra', checkDuplicate: false }, adminId)).rejects.toThrow('trùng');
    await expect(accounts.updateCredential(local.account.id, sold + '\nextra', adminId)).rejects.toThrow('trùng');
    const bulk = await accounts.addBulk(poolId, { rawText: sold, checkDuplicate: false }, adminId);
    expect(bulk).toMatchObject({ added: 0, skippedDuplicates: 1 });
  });

  it('keeps previously issued private accounts protected when the catalog switches to INFINITE', async () => {
    const p = await db.product.create({ data: { botId, name: 'Switched', priceVnd: 5000, stockMode: 'ACCOUNT_POOL' } });
    const login = randomUUID();
    await db.productAccount.create({ data: {
      botId, productId: p.id, status: 'SOLD', soldAt: new Date(), searchHint: '',
      credentialEncrypted: crypto.encrypt(login), credentialHash: crypto.hashCredential(login),
    } });
    await db.product.update({ where: { id: p.id }, data: { stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('shared') } });
    const result = await purchase('GENERIC', [login, randomUUID()]);
    expect((await orders.getById(result.order.id, adminId)).supplierPurchase?.status).toBe('REVIEW');
    expect(await delivery(result.order.id)).toBeNull();
    await expect(db.productAccount.create({ data: {
      botId, productId: result.order.productId, credentialEncrypted: crypto.encrypt(login),
      credentialHash: crypto.hashCredential(login), searchHint: '',
    } })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('recognizes a multiline login imported before switching from INFINITE to local inventory', async () => {
    const p = await db.product.create({ data: { botId, name: 'Shared first', priceVnd: 5000, stockMode: 'INFINITE' } });
    const login = randomUUID();
    await accounts.addSingle(p.id, { credential: login + '\nold note' }, adminId);
    await db.product.update({ where: { id: p.id }, data: { stockMode: 'ACCOUNT_POOL' } });
    const result = await purchase('GENERIC', [login, randomUUID()]);
    expect((await orders.getById(result.order.id, adminId)).supplierPurchase?.status).toBe('REVIEW');
    expect(await delivery(result.order.id)).toBeNull();
  });

  it('serializes direct writes to different API products and allows shared INFINITE content', async () => {
    const products = await Promise.all((['SUPPLIER_API', 'SUPPLIER_API', 'INFINITE'] as const).map(stockMode =>
      db.product.create({ data: { botId, name: 'Direct write', stockMode, priceVnd: 5000 } })));
    const login = randomUUID();
    const credentialHash = crypto.hashCredential(login);
    const row = (productId: bigint, value = login) => ({
      botId, productId, credentialHash: crypto.hashCredential(value), credentialEncrypted: crypto.encrypt(value), searchHint: '',
    });
    const writes = await Promise.allSettled(products.slice(0, 2).map(p => db.productAccount.create({ data: row(p.id) })));
    expect(writes.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(writes.find(r => r.status === 'rejected')).toMatchObject({ reason: { code: 'P2002' } });
    await db.productAccount.createMany({ data: [row(products[2].id), row(products[2].id)] });
    expect(await db.productAccount.count({ where: { botId, credentialHash } })).toBe(3);
    const local = await db.productAccount.create({ data: row(poolId, randomUUID()) });
    await expect(db.productAccount.update({ where: { id: local.id }, data: { credentialHash } })).rejects.toMatchObject({ code: 'P2002' });
    const batch = row(products[0].id, randomUUID());
    await expect(db.productAccount.createMany({ data: [batch, batch] })).rejects.toMatchObject({ code: 'P2002' });
    expect(await db.productAccount.count({ where: { credentialHash: batch.credentialHash } })).toBe(0);
  });

  it('allows a single complete replacement after a duplicate batch, with no further purchase', async () => {
    const { order } = await purchase('GENERIC', ['same', 'same ']);
    const detail = await orders.getById(order.id, adminId);
    expect(detail.supplierPurchase).toMatchObject({ status: 'REVIEW', upstreamOrderId: '123', costVnd: 4000n });
    expect(detail.accounts).toHaveLength(0);
    expect(detail.statusOptions).toEqual(['REFUNDED']);
    const replace = (items: string[]) => orders.replaceSupplierItems(order.id, adminId, items);
    await expect(replace(['one'])).rejects.toThrow();
    await expect(replace(['one', ' one'])).rejects.toThrow();
    const attempts = await Promise.allSettled([replace(['one', 'two']), replace(['three', 'four'])]);
    expect(attempts.filter(attempt => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(1);
    const job = (await delivery(order.id))!;
    await db.jobOutbox.update({ where: { id: job.id }, data: { nextRunAt: new Date(0) } });
    await telegram['processOne'](job);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const replaced = await orders.getById(order.id, adminId);
    expect(replaced.status).toBe('DELIVERED');
    expect(replaced.supplierPurchase).toMatchObject({ status: 'ACQUIRED', upstreamOrderId: '123', costVnd: 4000n });
    expect(replaced.accounts).toHaveLength(2);
    await orders.recordStatus(order.id, adminId, 'DELIVERED', 'REFUNDED');
    expect(await db.productAccount.count({ where: { orderId: order.id, status: 'DEFECTIVE' } })).toBe(2);
    const another = await purchase('GENERIC', ['one', 'three']);
    expect((await orders.getById(another.order.id, adminId)).supplierPurchase?.status).toBe('REVIEW');
  });

  it('rechecks already queued deliveries against legacy conflicts before any Telegram send', async () => {
    const login = randomUUID();
    const { order } = await purchase('GENERIC', [login, randomUUID()]);
    const job = (await delivery(order.id))!;
    // Simulate an old conflicting local row without disabling the database guard.
    const old = await db.product.create({ data: { botId, name: 'Historical', priceVnd: 5000, stockMode: 'INFINITE' } });
    await db.productAccount.create({ data: {
      botId, productId: old.id, credentialEncrypted: crypto.encrypt(login), credentialHash: crypto.hashCredential(login), searchHint: '',
    } });
    await db.product.update({ where: { id: old.id }, data: { stockMode: 'ACCOUNT_POOL' } });
    const calls = sendMessage.mock.calls.length;
    await db.jobOutbox.update({ where: { id: job.id }, data: { nextRunAt: new Date(0) } });
    await telegram['processOne'](job);
    const detail = await orders.getById(order.id, adminId);
    expect(sendMessage).toHaveBeenCalledTimes(calls);
    expect(detail.supplierPurchase).toMatchObject({ status: 'REVIEW', costVnd: 4000n, upstreamOrderId: '123', canReplaceItems: true });
    expect(detail.statusOptions).toEqual(['REFUNDED']);
    await expect(orders.retryDelivery(order.id, adminId)).rejects.toThrow();
    await orders.replaceSupplierItems(order.id, adminId, [randomUUID(), randomUUID()]);
    expect(await db.productAccount.count({ where: { orderId: order.id, status: 'DEFECTIVE' } })).toBe(2);
    expect(await db.productAccount.count({ where: { orderId: order.id, status: 'SOLD' } })).toBe(2);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
