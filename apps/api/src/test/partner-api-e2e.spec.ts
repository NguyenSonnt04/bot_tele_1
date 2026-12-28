import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { INestApplication, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { OrdersService } from '../modules/orders/orders.service';
import type { Update } from 'grammy/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuditService } from '../common/audit/audit.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { BigIntSerializerInterceptor } from '../common/interceptors/bigint.interceptor';
import { PartnerService } from '../modules/partners/partner.service';
import { partnerDashboard, partnerHistory } from '../modules/partners/partner-report';
import { SupplierApi } from '../modules/suppliers/supplier-api';
import { createShopBot, type TelegramBotDeps } from '../modules/telegram/telegram.builder';

const loadApi = createRequire(resolve(__dirname, '../../dist/src/app.module.js'));
const { PartnerController } = loadApi('./modules/partners/partner.controller');
const db = new PrismaService();
const crypto = new CryptoService();
const partners = new PartnerService(db, crypto, new AuditService(db));
const orders = new OrdersService(db, crypto, new AuditService(db), new ConfigService());
@Module({
  controllers: [PartnerController],
  providers: [{ provide: loadApi('./modules/partners/partner.service').PartnerService, useValue: partners }],
})
class TestModule {}

describe('Telegram partner API v2', () => {
  let app: INestApplication, base: string, botId: bigint, seq = 0;
  let bot: ReturnType<typeof createShopBot>;
  type Panel = { text: string; reply_markup: { inline_keyboard: {
    url?: string; callback_data?: string; copy_text?: { text: string };
  }[][] } };
  const panels: Panel[] = [];
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
    app.setGlobalPrefix('api');
    app.useGlobalInterceptors(new BigIntSerializerInterceptor());
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl() + '/api/v2';
    vi.stubEnv('PARTNER_API_ENDPOINT', 'https://api.example.com/api/v2/');
    vi.stubEnv('PARTNER_API_DOCS_URL', '');
    botId = (await db.bot.create({ data: { name: 'Partner E2E', tokenEncrypted: 'unused', webhookSecret: 'unused' } })).id;
    bot = createShopBot(botId, '123:fake', { prisma: db, partnerService: partners } as TelegramBotDeps);
    bot.api.config.use(async (_, method, payload) => {
      if (method === 'editMessageText' || method === 'sendMessage') panels.push(payload as Panel);
      return { ok: true, result: { id: 123, is_bot: true, first_name: 'Shop', username: 'shop_bot' } as never };
    });
    await bot.init();
  });

  async function tap(id: number, data = 'menu:api', group = false) {
    const from = { id, first_name: 'Guest', is_bot: false };
    const chat = group ? { id: -34, type: 'group', title: 'group' } : { id, type: 'private', first_name: 'Guest' };
    const before = panels.length;
    await bot.handleUpdate({ update_id: ++seq, callback_query: {
      from, id: String(seq), chat_instance: 'test', data, message: { chat, date: 1, message_id: seq, text: 'Menu' },
    } } as Update);
    return panels[before];
  }
  const key = (panel: Panel) => panel.reply_markup.inline_keyboard[0][0].copy_text!.text;
  const request = (token: string, path: string, body?: object) => fetch(base + path, {
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
  });

  it('publishes public, locally hosted docs and protects business routes', async () => {
    expect(await (await fetch(base + '/docs')).text()).toContain('/api/v2/openapi.json');
    for (const asset of ['swagger-ui.css', 'swagger-ui-bundle.js']) {
      const result = await fetch(base + '/docs/' + asset);
      expect(result.status).toBe(200);
      await result.body?.cancel();
    }
    const doc = await (await fetch(base + '/openapi.json')).json();
    expect(doc.servers[0].url).toBe('/api/v2');
    expect(Object.keys(doc.paths)).toHaveLength(7);
    expect(doc.paths['/orders/by-key/{idempotencyKey}'].get.operationId).toBe('getOrderByKey');
    expect((await fetch(base + '/orders/by-key/one')).status).toBe(401);
    expect((await fetch(base + '/balance')).status).toBe(401);
  });

  it('keeps keys private, links by internal user id, and rejects revoked keys and stale rotations', async () => {
    const id = 825317388;
    expect(await tap(id, 'menu:api', true)).toBeUndefined();
    const panel = await tap(id);
    expect(panel.reply_markup.inline_keyboard[1][0]).toEqual({ text: '📘 Tài liệu API', url: 'https://api.example.com/api/v2/docs' });
    const first = key(panel);
    expect(key(await tap(id))).toBe(first);
    expect(key(await tap(id + 1))).not.toBe(first);
    const user = await db.botUser.findUniqueOrThrow({ where: { botId_telegramUserId: { botId, telegramUserId: id } } });
    const rotate = panel.reply_markup.inline_keyboard[0][1].callback_data!;
    const confirm = (await tap(id, rotate)).reply_markup.inline_keyboard[0][0].callback_data!;
    expect((await request(first, '/balance')).status).toBe(200);
    const next = key(await tap(id, confirm));
    expect(next).not.toBe(first);
    expect(key(await tap(id, confirm))).toBe(next);
    expect((await request(first, '/balance')).status).toBe(401);
    expect((await fetch(base + '/balance', { headers: { 'X-Api-Key': next } })).status).toBe(200);
    await db.botUser.update({ where: { id: user.id }, data: { adminBlocked: true } });
    expect((await request(next, '/balance')).status).toBe(401);
    expect((await tap(id)).text).not.toContain('botp_');
    vi.stubEnv('PARTNER_API_ENDPOINT', '');
    vi.stubEnv('SUPPORT_WEB_ORIGIN', '');
    vi.stubEnv('CORS_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('PORT', new URL(base).port);
    const refreshed = await tap(id + 1, 'partner:docs');
    expect(refreshed.text).not.toContain('GET /balance');
    expect(refreshed.reply_markup.inline_keyboard[1][0].url).toBe(base + '/docs');
    expect(key(refreshed)).toBe(key(await tap(id + 1)));
  });

  it('serializes first use, orders and rotations and never exposes a different wallet’s order', async () => {
    const user = await db.botUser.create({ data: { botId, telegramUserId: 82731677, pointsBalance: 30000 } });
    const results = await Promise.all([1, 2, 3].map(() => partners.telegramCredentials(botId, user.id)));
    const { partnerId, token, tokenId } = results[0]!;
    expect(results.every(row => row?.token === token)).toBe(true);
    const product = await db.product.create({ data: { botId, name: 'Test', priceVnd: 10000 } });
    const content = randomUUID();
    await db.productAccount.create({ data: { botId, productId: product.id, credentialEncrypted: crypto.encrypt(content),
      credentialHash: crypto.hashCredential(content), searchHint: '' } });
    expect(results[0]?.balanceVnd).toBe(30000n);
    // Even a non-zero legacy balance must never be included in a linked wallet.
    await db.partnerAccount.update({ where: { id: partnerId }, data: { walletBalanceVnd: 50000 } });
    vi.stubEnv('PARTNER_API_ENDPOINT', base);
    const api = new SupplierApi(crypto);
    const conn = { endpoint: base, isActive: true, walletId: String(partnerId), apiKeyEncrypted: crypto.encrypt(token) };
    expect(await api.balance(conn)).toBe(30000n);
    expect((await api.catalog(conn))[0]).toMatchObject({ sku: String(product.id), stock: 1 });
    const body = { sku: String(product.id), quantity: 1, walletId: String(partnerId), maxTotalCostVnd: 10000, idempotencyKey: 'one' };
    const destination = await db.notificationRecipient.create({ data: {
      botId, chatId: '-10000113', title: 'API', chatType: 'supergroup', newOrders: true, orders: false,
    } });
    const responses = await Promise.all([request(token, '/orders', body), request(token, '/orders', body)]);
    expect(responses.map(r => r.status)).toEqual([201, 201]);
    const [a, b] = await Promise.all(responses.map(r => r.json()));
    expect(a).toEqual(b);
    expect(a.items[0].content).toBe(content);
    const lookup = await request(token, '/orders/by-key/one');
    expect(lookup.status).toBe(200);
    expect(lookup.headers.get('cache-control')).toContain('no-store');
    expect(await lookup.json()).toEqual({ ...a, idempotencyKey: 'one', sku: String(product.id), quantity: 1 });
    expect((await request(token, '/orders/by-key/missing')).status).toBe(404);
    expect((await request(key(await tap(82731678)), '/orders/by-key/one')).status).toBe(404);
    const recovered = await api.buy(conn, {
      sku: String(product.id), quantity: 1, requestKey: 'one', orderCode: 'local', minMinutes: 0, maxCostVnd: 10000n,
    }, true);
    expect(recovered).toMatchObject({ upstreamOrderId: a.orderId, costVnd: 10000n, canSaveItems: true, issue: null });
    const notices = await db.jobOutbox.findMany({ where: { botId, jobType: 'SHOP_NOTICE' } });
    expect(notices.map(job => job.payloadJson)).toEqual([
      expect.objectContaining({ topic: 'newOrders', text: expect.stringContaining('#' + a.orderId) }),
    ]);
    expect(JSON.stringify(notices[0].payloadJson)).not.toContain(content);
    await db.notificationRecipient.delete({ where: { id: destination.id } });
    expect((await request(token, '/orders', { ...body, quantity: 2 })).status).toBe(409);
    expect((await request(token, '/orders', { ...body, idempotencyKey: 'two' })).status).toBe(409);
    expect(await api.balance(conn)).toBe(20000n);
    expect((await db.botUser.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(20000n);
    expect((await db.partnerAccount.findUniqueOrThrow({ where: { id: partnerId } })).walletBalanceVnd).toBe(50000n);
    expect((await tap(82731677)).text).toContain('20,000 VND');
    expect((await partners.listPartners(botId)).find(row => row.id === partnerId))
      .toMatchObject({ sharedWallet: true, walletBalanceVnd: 20000n, legacyBalanceVnd: 50000n });
    expect(await db.partnerWalletEntry.count({ where: { partnerId, kind: 'DEBIT' } })).toBe(1);
    const report = await partnerDashboard(db, botId, { page: 1, search: '82731677', wallet: 'all', status: 'all' });
    expect(report.summary).toMatchObject({ ordersToday: 1, revenueTodayVnd: 10000n });
    expect(report.partners).toMatchObject([{ orderCount: 1, walletBalanceVnd: 20000n }]);
    expect(await partners.partnerDetail(botId, partnerId)).toMatchObject({ spentVnd: 10000n });
    expect(await partnerHistory(db, botId, partnerId, 'orders', 1)).toMatchObject({ orders: [{ orderCode: a.orderId, totalVnd: 10000n }] });
    expect(await partnerHistory(db, botId, partnerId, 'transactions', 1)).toMatchObject({
      entries: [{ source: 'api', orderCode: a.orderId, amountVnd: -10000n, balanceAfterVnd: 20000n }] });
    expect((await request(key(await tap(82731678)), '/orders/' + a.orderId)).status).toBe(404);
    const rotated = await Promise.all([1, 2].map(() => partners.telegramCredentials(botId, user.id, tokenId)));
    expect(rotated[0]?.token).toBe(rotated[1]?.token);
    expect(await db.partnerApiToken.count({ where: { partnerId, isActive: true } })).toBe(1);
    expect(await (await request(rotated[0]!.token, '/orders/' + a.orderId)).json()).toEqual(a);
    const issued = await db.productAccount.findFirstOrThrow({ where: { botId, productId: product.id, status: 'SOLD' } });
    await db.productAccount.update({ where: { id: issued.id }, data: { status: 'DEFECTIVE' } });
    for (const response of [
      await request(rotated[0]!.token, '/orders/' + a.orderId),
      await request(rotated[0]!.token, '/orders/by-key/one'),
      await request(rotated[0]!.token, '/orders', body),
    ]) {
      expect(response.status).toBe(409);
      expect(await response.text()).not.toContain(content);
    }
    expect(await db.partnerWalletEntry.count({ where: { partnerId, kind: 'DEBIT' } })).toBe(1);
    expect((await db.botUser.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(20000n);
    await db.partnerAccount.update({ where: { id: partnerId }, data: { isActive: false } });
    expect(await partners.telegramCredentials(botId, user.id)).toBeNull();
  }, 15000);

  it('credits the shared wallet on admin top-up and keeps manual partners independent', async () => {
    const admin = await db.adminUser.create({ data: { username: randomUUID(), passwordHash: 'unused',
      permissions: { create: { botId, role: 'OWNER' } } } });
    try {
      const user = await db.botUser.create({ data: { botId, telegramUserId: 82731679, pointsBalance: 4000 } });
      const linked = (await partners.telegramCredentials(botId, user.id))!;
      const manual = await partners.createPartner(botId, 'Manual', admin.id, 12000n);
      await expect(partners.topUp(linked.partnerId, admin.id, 6000n, undefined, '')).rejects.toMatchObject({ status: 400 });
      expect(await partners.topUp(linked.partnerId, admin.id, 6000n, 'Test credit', randomUUID(), 4000n, 'QA-01')).toMatchObject({ walletBalanceVnd: 10000n, sharedWallet: true });
      expect(await partners.topUp(manual.partner.id, admin.id, 3000n, 'Test credit', randomUUID(), 12000n, 'QA-02')).toMatchObject({ walletBalanceVnd: 15000n, sharedWallet: false });
      expect((await request(linked.token, '/balance').then(r => r.json())).balanceVnd).toBe(10000);
      expect((await request(manual.token, '/balance').then(r => r.json())).balanceVnd).toBe(15000);
      expect((await db.botUser.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(10000n);
      expect((await db.partnerAccount.findUniqueOrThrow({ where: { id: linked.partnerId } })).walletBalanceVnd).toBe(0n);
      const requestId = randomUUID();
      const credit = (amount = 2000n) => partners.topUp(linked.partnerId, admin.id, amount, 'Retry', requestId, 10000n, 'QA-03');
      const credits = await Promise.all([credit(), credit()]);
      expect(credits.map(row => row.walletBalanceVnd)).toEqual([12000n, 12000n]);
      await expect(credit(3000n)).rejects.toMatchObject({ status: 409 });
      const debit = { direction: 'DEBIT' as const, amountVnd: 2000n, note: 'Adjustment', requestId: randomUUID(), expectedBalanceVnd: 12000n, evidence: 'QA-04' };
      await Promise.all([partners.adjustWallet(linked.partnerId, admin.id, debit), partners.adjustWallet(linked.partnerId, admin.id, debit)]);
      expect((await credit()).walletBalanceVnd).toBe(10000n);
      expect(await db.partnerWalletEntry.count({ where: { partnerId: linked.partnerId } })).toBe(3);
    } finally {
      await db.adminUser.delete({ where: { id: admin.id } });
    }
  });

  it('prevents Telegram and API orders from spending the same funds twice', async () => {
    const user = await db.botUser.create({ data: { botId, telegramUserId: 82731680, pointsBalance: 10000 } });
    const { partnerId, token } = (await partners.telegramCredentials(botId, user.id))!;
    const item = await db.product.create({ data: { botId, name: 'Shared balance', priceVnd: 10000 } });
    await db.productAccount.createMany({ data: [randomUUID(), randomUUID()].map(value => ({
      botId, productId: item.id, credentialEncrypted: crypto.encrypt(value), credentialHash: crypto.hashCredential(value), searchHint: '',
    })) });
    const body = { sku: String(item.id), quantity: 1, walletId: String(partnerId), maxTotalCostVnd: 10000, idempotencyKey: 'race' };
    await db.bot.update({ where: { id: botId }, data: { paymentSettingsJson: { walletEnabled: false } } });
    expect((await request(token, '/orders', body)).status).toBe(409);
    await db.bot.update({ where: { id: botId }, data: { paymentSettingsJson: { walletEnabled: true } } });
    const statuses = await Promise.all([
      orders.createAndPayWithBalance({ botId, botUserId: user.id, productId: item.id, quantity: 1, quotedUnitPriceVnd: 10000n })
        .then(() => 201, err => err.getStatus()),
      request(token, '/orders', body).then(r => r.status),
    ]);
    expect(statuses.sort()).toEqual([201, 409]);
    expect((await request(token, '/balance').then(r => r.json())).balanceVnd).toBe(0);
    expect((await db.botUser.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(0n);
    expect(await db.productAccount.count({ where: { productId: item.id, status: 'SOLD' } })).toBe(1);
    expect((await request(token, '/orders', { ...body, idempotencyKey: 'again' })).status).toBe(409);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app?.close();
    if (botId) {
      await db.auditLog.deleteMany({ where: { botId } });
      await db.jobOutbox.deleteMany({ where: { botId } });
      await db.order.deleteMany({ where: { botId } });
      await db.partnerOrder.deleteMany({ where: { partner: { botId } } });
      await db.partnerAccount.deleteMany({ where: { botId } });
      await db.bot.delete({ where: { id: botId } });
    }
    await db.$disconnect();
  });
});
