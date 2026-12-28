import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Prisma, PrismaClient } from '@prisma/client';
import { reserveMomoOffset } from '../modules/payments/momo-amount';
import * as bcrypt from 'bcryptjs';
import type { Update } from 'grammy/types';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

const loadApi = createRequire(resolve(__dirname, '../../dist/src/app.module.js'));

function mockBinanceWallet(url: string, addresses: Record<string, string>) {
  const { pathname, searchParams } = new URL(url);
  if (pathname === '/sapi/v1/capital/config/getall') {
    return Response.json([{ coin: 'USDT', depositAllEnable: true, networkList: Object.keys(addresses).map(network =>
      ({ network, coin: 'USDT', depositEnable: true, depositDust: '0.01' })) }]);
  }
  if (pathname === '/sapi/v1/capital/deposit/address/list') {
    const network = searchParams.get('network')!;
    return Response.json([{ coin: network === 'TRX' ? 'TRX' : 'ETH', address: addresses[network], tag: '', isDefault: 1 }]);
  }
}

describe('VietQR web checkout with SePay', () => {
  const prisma = new PrismaClient();
  // Existing wallet QR codes still need to reconcile and avoid collisions with product orders.
  async function seedLegacyMomoDeposit(channelId: bigint, botUserId: bigint) {
    return prisma.$transaction(async tx => {
      const channel = await tx.paymentChannel.findUniqueOrThrow({ where: { id: channelId } });
      const offset = await reserveMomoOffset(tx, channel.bankBin, channel.accountNumber, 50000n, botUserId);
      expect(offset).toBeGreaterThan(0);
      return tx.walletDeposit.create({ data: {
        channelId, botUserId, amountVnd: 50000n + BigInt(offset), expiresAt: new Date(Date.now() + 600000),
      } });
    });
  }
  const username = 'payments_' + randomUUID();
  const webhookSecret = randomBytes(32).toString('hex');
  const accountNumber = '708' + Date.now();
  const receipts: { chat_id: number; text: string }[] = [];
  const edits: { text: string; reply_markup: { inline_keyboard: { text: string; callback_data?: string }[][] } }[] = [];
  const photos: { chat_id: number; photo: import('grammy').InputFile; caption?: string; reply_markup?: { inline_keyboard: unknown[][] } }[] = [];
  const photoEdits: { message_id: number; media: { caption?: string }; reply_markup: { inline_keyboard: unknown[][] } }[] = [];
  type Keyboard = { inline_keyboard: { text: string; callback_data?: string }[][] };
  const alerts: { text?: string; show_alert?: boolean }[] = [];
  const captionEdits: { caption: string; reply_markup: Keyboard }[] = [];
  const deleted: { chat_id: number; message_id: number }[] = [];
  const markups = new Map<string, Keyboard | undefined>();
  let processJob: (job: unknown) => Promise<void>;
  let app: INestApplication;
  let baseUrl: string, adminToken: string;
  let botId: bigint, channelId: bigint, productId: bigint;
  let seq = 0;
  let expireCallback = false;
  let duringPhotoUpload: (() => Promise<void>) | undefined;
  let duringUidSend: (() => Promise<void>) | undefined;
  let membership: 'member' | 'left' = 'member';
  let sendMessageErrorForChat: { chatId: number; error: { ok: false; error_code: number; description: string } } | null = null;
  let bot: import('grammy').Bot;
  let orders: import('../modules/orders/orders.service').OrdersService;
  let deliver: (id: bigint) => Promise<void>;

  async function request(path: string, method = 'GET', body?: unknown, token?: string, idempotencyKey?: string) {
    const response = await fetch(`${baseUrl}/api/${path}`, {
      method, headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(idempotencyKey !== undefined ? { 'Idempotency-Key': idempotencyKey } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  }

  beforeAll(async () => {
    vi.stubEnv('INTERNAL_ADMIN_USERNAME', username);
    const { AppModule } = loadApi('./app.module');
    const { OrdersService } = loadApi('./modules/orders/orders.service');
    const { CryptoService } = loadApi('./common/crypto/crypto.service');
    const { PrismaService } = loadApi('./common/prisma/prisma.service');
    const { OutboxWorker } = loadApi('./modules/telegram/outbox.worker');
    const { SupplierFulfillment } = loadApi('./modules/suppliers/supplier-fulfillment');
    const { TelegramManagerService } = loadApi('./modules/telegram/telegram-manager.service');
    const { TicketsService } = loadApi('./modules/tickets/tickets.service');
    const { PartnerService } = loadApi('./modules/partners/partner.service');
    const { createShopBot } = loadApi('./modules/telegram/telegram.builder');
    const { SchedulerRegistry } = loadApi('@nestjs/schedule');
    const { BigIntSerializerInterceptor } = loadApi('./common/interceptors/bigint.interceptor');
    app = await NestFactory.create(AppModule, { logger: false, rawBody: true, abortOnError: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new BigIntSerializerInterceptor());
    const worker = app.get(OutboxWorker);
    processJob = job => worker.processOne(job);
    const manager = app.get(TelegramManagerService);
    orders = app.get(OrdersService);
    vi.spyOn(manager, 'startPolling').mockResolvedValue({ running: true });
    vi.spyOn(worker, 'pollOutbox').mockResolvedValue(undefined);
    vi.spyOn(app.get(SupplierFulfillment), 'poll').mockResolvedValue(undefined);
    await app.init();
    const scheduler = app.get(SchedulerRegistry);
    for (const name of scheduler.getCronJobs().keys()) scheduler.deleteCronJob(name);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    const admin = await prisma.adminUser.create({
      data: { username, passwordHash: await bcrypt.hash('test-password', 4) },
    });
    botId = (await prisma.bot.create({ data: {
      name: username, username: 'payment_test_bot', tokenEncrypted: 'unused', webhookSecret: 'unused',
      requireMembership: true, permissions: { create: { adminUserId: admin.id, role: 'OWNER' } },
    } })).id;
    productId = (await prisma.product.create({ data: { botId, name: 'Gói thử', priceVnd: 15000n } })).id;
    const crypto = app.get(CryptoService);
    await prisma.productAccount.createMany({ data: [1, 2, 3].map(index => ({
      botId, productId,
      searchHint: 'test-user-' + index,
      credentialEncrypted: crypto.encrypt('test-user-' + index + ':secret'),
      credentialHash: crypto.hashCredential('test-user-' + index + ':secret'),
    })) });
    bot = createShopBot(botId, '123:fake', { prisma: app.get(PrismaService), crypto, ordersService: orders, ticketsService: app.get(TicketsService), partnerService: app.get(PartnerService) });
    bot.botInfo = { id: 123, username: 'payment_test_bot', first_name: 'Shop test', is_bot: true } as typeof bot.botInfo;
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === 'answerCallbackQuery' && expireCallback) {
        return { ok: false, error_code: 400, description: 'Bad Request: query is too old and response timeout expired or query ID is invalid' };
      }
      if (method === 'getChatMember') return { ok: true, result: { status: membership } as never };
      if (method === 'getForumTopicIconStickers') return { ok: true, result: [] as never };
      if (method === 'answerCallbackQuery') alerts.push(payload as typeof alerts[number]);
      if (method === 'editMessageCaption') captionEdits.push(payload as typeof captionEdits[number]);
      if (method === 'deleteMessage') deleted.push(payload as typeof deleted[number]);
      if (method === 'sendMessage') {
        const msg = payload as { chat_id: number; text: string; reply_markup?: Keyboard };
        if (sendMessageErrorForChat && msg.chat_id === sendMessageErrorForChat.chatId) {
          return sendMessageErrorForChat.error as never;
        }
        receipts.push(payload as typeof receipts[number]);
        markups.set(msg.text, msg.reply_markup);
        if (msg.text.includes('🆔 Binance ID:')) await duringUidSend?.();
      }
      if (method === 'editMessageText') edits.push(payload as typeof edits[number]);
      if (method === 'sendPhoto') {
        photos.push(payload as typeof photos[number]);
        await duringPhotoUpload?.();
      }
      if (method === 'editMessageMedia') photoEdits.push(payload as typeof photoEdits[number]);
      return { ok: true, result: { message_id: 1, chat: { id: 1 } } as never };
    });
    vi.spyOn(manager, 'getOrCreateBot').mockResolvedValue(bot);
    deliver = async id => {
      const job = await prisma.jobOutbox.findFirstOrThrow({
        where: { botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(id) } },
      });
      await processJob(job);
    };

    const login = await request('auth/login', 'POST', { username, password: 'test-password' });
    expect(login.status).toBe(201);
    adminToken = login.body.accessToken;
    const created = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
      bankBin: '970436', bankCode: 'Vietcombank', accountHolder: 'SHOP TEST',
      accountNumber, memoPrefix: 'NT', webhookSecret,
    }, adminToken);
    expect(created.status).toBe(201);
    expect(JSON.stringify(created.body)).not.toContain(webhookSecret);
    channelId = BigInt(created.body.id);
    expect((await request('shop/' + botId)).status).toBe(404);
    expect((await request(`admin/payments/channels/${channelId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
  }, 30_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app?.close();
    if (botId) {
      await prisma.jobOutbox.deleteMany({ where: { botId } });
      await prisma.partnerAccount.deleteMany({ where: { botId } });
      await prisma.ticket.deleteMany({ where: { botId } });
      await prisma.productAccount.deleteMany({ where: { botId } });
      await prisma.order.deleteMany({ where: { botId } });
      await prisma.product.deleteMany({ where: { botId } });
      await prisma.auditLog.deleteMany({ where: { botId } });
      await prisma.bot.delete({ where: { id: botId } });
    }
    await prisma.adminUser.deleteMany({ where: { username } });
    await prisma.$disconnect();
  });

  it('adjusts partner wallets once, rejects stale amounts and prevents overdrafts', async () => {
    const user = await prisma.botUser.create({ data: {
      botId, telegramUserId: 82731821, pointsBalance: 50000n, username: 'partner_test', firstName: 'An', lastName: 'Lê',
    } });
    const service = app.get(loadApi('./modules/partners/partner.service').PartnerService);
    const linked = await service.telegramCredentials(botId, user.id);
    const detailPath = `admin/partner-api/${linked.partnerId}?bot_id=${botId}`;
    expect((await request(detailPath)).status).toBe(401);
    expect((await request(`admin/partner-api/${linked.partnerId}?bot_id=999999999`, 'GET', undefined, adminToken)).status).toBe(403);
    expect((await request(`admin/partner-api/999999999?bot_id=${botId}`, 'GET', undefined, adminToken)).status).toBe(404);
    const detail = await request(detailPath, 'GET', undefined, adminToken);
    expect(detail).toMatchObject({ status: 200, body: {
      telegram: { id: '82731821', username: 'partner_test', fullName: 'An Lê', adminBlocked: false },
      sharedWallet: true, walletBalanceVnd: 50000, orderCount: 0, entries: [],
      tokens: [{ tokenPrefix: linked.token.slice(0, 12) }],
    } });
    expect(JSON.stringify(detail.body)).not.toContain(linked.token);
    expect(detail.body.tokens[0]).not.toHaveProperty('tokenHash');
    expect(detail.body.tokens[0]).not.toHaveProperty('tokenEncrypted');
    const path = `admin/partner-api/${linked.partnerId}/wallet-adjustments`;
    const credit = { direction: 'CREDIT', amountVnd: 12000, expectedBalanceVnd: 50000, requestId: randomUUID(), note: 'Bổ sung', evidence: 'QA-01' };
    const post = (body: object) => request(path, 'POST', body, adminToken);
    expect((await request(path, 'POST', credit)).status).toBe(401);
    for (const change of [
      { amountVnd: -1 }, { amountVnd: 0 }, { amountVnd: 0.5 }, { amountVnd: true }, { amountVnd: '12000' },
      { expectedBalanceVnd: '50000' }, { direction: 'OTHER' }, { note: '   ' }, { note: false }, { requestId: 'bad' },
    ]) {
      expect((await post({ ...credit, ...change })).status).toBe(400);
    }
    const results = await Promise.all([post(credit), post({ ...credit, requestId: credit.requestId.toUpperCase() })]);
    for (const result of results) expect(result).toMatchObject({ status: 201, body: { walletBalanceVnd: 62000, sharedWallet: true } });
    expect((await post({ ...credit, requestId: randomUUID() })).status).toBe(409);
    expect((await post({ ...credit, amountVnd: 1000 })).status).toBe(409);
    const debit = { direction: 'DEBIT', amountVnd: 62000, expectedBalanceVnd: 62000, requestId: randomUUID(), note: 'Thu hồi', evidence: 'QA-02' };
    expect((await post({ ...debit, amountVnd: 62001 })).status).toBe(409);
    expect(await post(debit)).toMatchObject({ status: 201, body: { walletBalanceVnd: 0 } });
    expect((await request(detailPath, 'GET', undefined, adminToken)).body).toMatchObject({
      walletBalanceVnd: 0, entries: [{ amountVnd: -62000, note: debit.note }, { amountVnd: 12000, note: credit.note }],
    });
    expect((await request('v2/balance', 'GET', undefined, linked.token)).body.balanceVnd).toBe(0);
    expect((await prisma.botUser.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(0n);
    const ledger = await prisma.partnerWalletEntry.findMany({ where: { partnerId: linked.partnerId }, orderBy: { id: 'asc' } });
    expect(ledger).toMatchObject([
      { amountVnd: 12000n, balanceAfterVnd: 62000n, note: credit.note },
      { amountVnd: -62000n, balanceAfterVnd: 0n, note: debit.note },
    ]);
    expect(await prisma.auditLog.count({ where: { botId, targetId: String(linked.partnerId), action: { startsWith: 'PARTNER_WALLET_' } } })).toBe(2);
    const manual = await request('admin/partner-api?bot_id=' + botId, 'POST', { name: 'Manual', initialBalanceVnd: 62000 }, adminToken);
    expect(await request(`admin/partner-api/${manual.body.partner.id}/wallet-adjustments`, 'POST',
      { ...debit, requestId: randomUUID(), amountVnd: 2000 }, adminToken)).toMatchObject({ status: 201, body: { walletBalanceVnd: 60000, sharedWallet: false } });
    expect((await request(`admin/partner-api/${manual.body.partner.id}?bot_id=${botId}`, 'GET', undefined, adminToken)).body)
      .toMatchObject({ telegram: null, sharedWallet: false, walletBalanceVnd: 60000,
        entries: [{ amountVnd: -2000 }, { amountVnd: 62000 }] });
    const dashboard = 'admin/partner-api/dashboard?bot_id=' + botId;
    const history = `admin/partner-api/${linked.partnerId}/history?bot_id=${botId}`;
    const get = (path: string) => request(path, 'GET', undefined, adminToken);
    expect((await request(dashboard)).status).toBe(401);
    expect((await get(dashboard + '&page=0')).status).toBe(400);
    expect((await get(dashboard + '&wallet=other')).status).toBe(400);
    expect(await get(dashboard + '&search=%40PARTNER_test&wallet=telegram&status=active')).toMatchObject({
      status: 200, body: { matched: 1, summary: { total: 2, active: 2, ordersToday: 0, revenueTodayVnd: 0 },
        partners: [{ username: 'partner_test', telegramId: '82731821', fullName: 'An Lê', walletBalanceVnd: 0, status: 'active' }] },
    });
    expect((await get(dashboard + '&wallet=manual')).body.partners).toMatchObject([{ name: 'Manual', walletBalanceVnd: 60000 }]);
    expect((await get(dashboard + '&search=82731821')).body.matched).toBe(1);
    expect((await get(dashboard + '&page=2')).body).toMatchObject({ partners: [], matched: 2 });
    expect((await get(history + '&tab=transactions')).body).toMatchObject({ hasMore: false, entries: [
      { source: 'adjustment', amountVnd: -62000, balanceAfterVnd: 0 },
      { source: 'adjustment', amountVnd: 12000, balanceAfterVnd: 62000 },
    ] });
    expect((await get(history + '&tab=orders')).body.orders).toEqual([]);
    expect((await get(history + '&tab=other')).status).toBe(400);
  });

  it('requires stable admin top-up keys and credits only once across 100 mixed header and body submissions', async () => {
    const partner = await prisma.partnerAccount.create({ data: { botId, name: 'Retry ' + randomUUID() } });
    onTestFinished(async () => {
      await prisma.partnerAccount.delete({ where: { id: partner.id } });
    });
    const path = `admin/partner-api/${partner.id}/topup`;
    const post = (body: object, key?: string) => request(path, 'POST', body, adminToken, key);
    const requestId = randomUUID();
    const base = { amountVnd: 3000, note: 'Nạp ví', expectedBalanceVnd: 0, evidence: 'QA-03' };
    const keyed = { ...base, requestId };
    expect((await request(path, 'POST', keyed)).status).toBe(401);
    for (const change of [{}, { requestId: '' }, { requestId: null }, { requestId: true }, { requestId: 'bad' },
      { requestId, amountVnd: true }, { requestId, amountVnd: '3000' }, { requestId, note: false }]) {
      expect((await post({ ...base, ...change })).status).toBe(400);
    }
    expect((await post(base, 'invalid')).status).toBe(400);
    expect((await post(keyed, randomUUID())).status).toBe(400);
    const where = { partnerId: partner.id };
    expect(await prisma.partnerWalletEntry.count({ where })).toBe(0);
    for (let batch = 0; batch < 10; batch++) {
      const replies = await Promise.all(Array.from({ length: 10 }, (_, i) =>
        i % 2 ? post(base, requestId.toUpperCase()) : post(keyed)));
      for (const reply of replies) expect(reply).toMatchObject({ status: 201, body: { walletBalanceVnd: 3000 } });
    }
    expect((await post(keyed, requestId.toUpperCase())).status).toBe(201);
    expect((await post({ ...keyed, amountVnd: 4000 })).status).toBe(409);
    expect((await post({ ...keyed, note: 'Khác' })).status).toBe(409);
    expect(await prisma.partnerWalletEntry.findMany({ where })).toMatchObject([{ amountVnd: 3000n, balanceAfterVnd: 3000n }]);
    expect(await prisma.auditLog.count({ where: { botId, targetId: String(partner.id), action: 'PARTNER_WALLET_TOPUP' } })).toBe(1);
    expect((await prisma.partnerAccount.findUniqueOrThrow({ where: { id: partner.id } })).walletBalanceVnd).toBe(3000n);
    expect((await post({ ...base, requestId: randomUUID() })).status).toBe(409);
    expect(await post({ ...base, expectedBalanceVnd: 3000, requestId: randomUUID() })).toMatchObject({ status: 201, body: { walletBalanceVnd: 6000 } });
  }, 30000);

  async function telegramStart(id: number, url: string) {
    const payload = new URL(url).searchParams.get('start');
    await bot.handleUpdate({
      update_id: ++seq,
      message: {
        message_id: seq, date: Math.floor(Date.now() / 1000), text: '/start ' + payload,
        from: { id, first_name: 'Guest', username: 'buyer_' + id, is_bot: false },
        chat: { id, first_name: 'Guest', type: 'private' },
        entities: [{ type: 'bot_command', offset: 0, length: 6 }],
      },
    } as Update);
  }

  async function purchase(id: number, qty: number, itemId = productId, transferNote = '', qrMethod?: 'BANKING' | 'MOMO') {
    const session = await request(`shop/${botId}/session`, 'POST');
    expect(session.status).toBe(201);
    const { token, telegramUrl } = session.body;
    const path = `shop/${botId}/checkout`;
    const selection = { productId: String(itemId), quantity: qty, qrMethod };
    expect((await request(path, 'POST', selection, token)).status).toBe(409);
    await telegramStart(id, telegramUrl);
    await telegramStart(id + 100, telegramUrl);
    expect((await request(path, 'GET', undefined, token)).body.buyer.name).toBe('@buyer_' + id);
    const responses = await Promise.all([request(path, 'POST', selection, token), request(path, 'POST', selection, token)]);
    for (const res of responses) expect(res.status).toBe(201);
    const data = responses[0].body;
    expect(data.orderCode).toBe(responses[1].body.orderCode);
    expect(data.qrMethod).toBe(qrMethod ?? 'BANKING');
    const offset = data.momoOffsetVnd;
    if (qrMethod === 'MOMO') {
      expect(offset).toBeGreaterThanOrEqual(1);
      expect(offset).toBeLessThanOrEqual(99);
    } else expect(offset).toBe(0);
    expect(new URL(data.qrUrl).searchParams.get('amount')).toBe(String(15000 * qty + offset));
    expect(new URL(data.qrUrl).searchParams.get('des')).toBe([data.orderCode, transferNote].filter(Boolean).join(' '));
    const row = await prisma.order.findUniqueOrThrow({ where: { orderCode: data.orderCode } });
    return { row, token, path };
  }

  async function sepay(id: string, amount: number, content: string, options: {
    invalid?: boolean; wrongAccount?: boolean; oldSignature?: boolean; out?: boolean;
    referenceCode?: string | number; referenceNumber?: string | number;
  } = {}) {
    const transactionDate = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    const raw = JSON.stringify({
      id, gateway: 'Vietcombank', accountNumber: options.wrongAccount ? '000000' : accountNumber, transactionDate,
      content, transferType: options.out ? 'out' : 'in', transferAmount: amount,
      ...(options.referenceCode !== undefined ? { referenceCode: options.referenceCode } : {}),
      ...(options.referenceNumber !== undefined ? { referenceNumber: options.referenceNumber } : {}),
    }, null, 2);
    const timestamp = String(Math.floor(Date.now() / 1000) - (options.oldSignature ? 301 : 0));
    const signature = createHmac('sha256', options.invalid ? 'wrong-secret' : webhookSecret).update(timestamp + '.' + raw).digest('hex');
    const response = await fetch(`${baseUrl}/api/payments/sepay/${channelId}`, {
      method: 'POST', body: raw, headers: {
        'Content-Type': 'application/json', 'X-SePay-Signature': 'sha256=' + signature, 'X-SePay-Timestamp': timestamp,
      },
    });
    return { status: response.status, body: await response.json() };
  }

  async function tap(id: number, data: string, photoMessageId?: number, pickerId?: number) {
    const from = { id, first_name: 'Guest', is_bot: false };
    const previous = edits.length;
    await bot.handleUpdate({
      update_id: ++seq,
      callback_query: {
        id: String(seq), from, data, chat_instance: 'test',
        message: {
          message_id: photoMessageId ?? pickerId ?? seq, date: 1, chat: { ...from, type: 'private' },
          ...(photoMessageId === undefined
            ? { text: 'Gói thử' }
            : { photo: [{ file_id: 'qr-file', file_unique_id: 'qr', width: 640, height: 640 }] }),
        },
      },
    });
    return edits[previous];
  }

  async function sendText(id: number, text: string) {
    const from = { id, first_name: 'Guest', is_bot: false };
    const previous = receipts.length;
    await bot.handleUpdate({
      update_id: ++seq,
      message: {
        message_id: seq, date: Math.floor(Date.now() / 1000), text,
        from, chat: { ...from, type: 'private' },
      },
    } as Update);
    return receipts[previous];
  }

  it('quotes group and wholesale prices, enforces minimums, and cancels only the linked unpaid web order', async () => {
    const buyer = 80770987;
    const session = (await request(`shop/${botId}/session`, 'POST')).body;
    await telegramStart(buyer, session.telegramUrl);
    const user = await prisma.botUser.update({
      where: { botId_telegramUserId: { botId, telegramUserId: BigInt(buyer) } },
      data: { pointsBalance: 1000000n },
    });
    expect((await request('admin/users/' + user.id, 'PATCH', { groupName: 'VIP sale test' }, adminToken)).status).toBe(200);
    const group = await prisma.customerGroup.findFirstOrThrow({ where: { botId, name: 'VIP sale test' } });
    const { CryptoService } = loadApi('./common/crypto/crypto.service');
    const item = await prisma.product.create({ data: {
      botId, name: 'Sale test', priceVnd: 100000n, stockMode: 'INFINITE',
      infiniteContentEncrypted: app.get(CryptoService).encrypt('sale-secret'),
      settingsJson: { minQuantity: 3, groupPrices: [{ groupId: Number(group.id), price: { vnd: 75000 } }],
        wholesale: [{ quantity: 5, price: { vnd: 70000 } }],
        flash: { start: new Date(Date.now() - 60000).toISOString(), end: new Date(Date.now() + 60000).toISOString(), price: { vnd: 80000 } },
        deliveryPrompt: 'Email?', customerNote: 'Hạn sử dụng <30> ngày' },
    } });
    const path = 'shop/' + botId;
    const catalogPrice = async (token?: string) => (await request(path, 'GET', undefined, token)).body.products
      .find((p: { id: number }) => String(p.id) === String(item.id)).priceVnd;
    expect(await catalogPrice()).toBe(80000);
    expect(await catalogPrice(session.token)).toBe(75000);
    await bot.handleUpdate({ update_id: ++seq, message: {
      message_id: seq, date: Math.floor(Date.now() / 1000), text: '/tim Sale test',
      entities: [{ type: 'bot_command', offset: 0, length: 4 }],
      chat: { id: buyer, first_name: 'Guest', type: 'private' }, from: { id: buyer, first_name: 'Guest', is_bot: false },
    } } as Update);
    expect(markups.get(receipts.at(-1)!.text)?.inline_keyboard[0][0].callback_data).toBe('prod:' + item.id);
    const order = (quantity: number, quoted = '70000') => request(path + '/checkout', 'POST',
      { productId: String(item.id), quantity, quotedUnitPriceVnd: quoted }, session.token);
    const orderRecipient = await prisma.notificationRecipient.create({ data: {
      botId, chatId: '-10000114', chatType: 'supergroup', title: 'Orders', orders: false, newOrders: true,
    } });
    expect((await order(1)).status).toBe(400);
    expect((await order(5, '80000')).status).toBe(409);
    const created = await order(5);
    expect(created.body.totalVnd).toBe(350000);
    expect((await order(5)).body.orderCode).toBe(created.body.orderCode);
    expect((await order(6)).status).toBe(409);
    expect((await order(5, '80000')).status).toBe(409);
    expect((await request(path + '/checkout', 'POST', {
      productId: String(productId), quantity: 5,
    }, session.token)).status).toBe(409);
    const cancel = (orderCode: string) => request(path + '/checkout/cancel', 'POST', { orderCode }, session.token);
    expect((await cancel('WRONG123')).status).toBe(409);
    expect((await cancel(created.body.orderCode)).status).toBe(201);
    expect((await request(path + '/checkout', 'GET', undefined, session.token)).body.order.status).toBe('CANCELLED');
    const params = { botId, botUserId: user.id, productId: item.id, quantity: 3, quotedUnitPriceVnd: 75000n, idempotencyKey: 'sale-wallet' };
    await expect(orders.createAndPayWithBalance({ ...params, quantity: 1 })).rejects.toThrow('tối thiểu');
    const { order: paid, remainingBalance } = await orders.createAndPayWithBalance(params);
    expect(remainingBalance).toBe(775000n);
    expect((await orders.createAndPayWithBalance(params)).order.id).toBe(paid.id);
    const orderNotices = await prisma.jobOutbox.findMany({ where: {
      botId, jobType: 'SHOP_NOTICE', payloadJson: { path: ['recipientId'], equals: String(orderRecipient.id) },
    }, orderBy: { id: 'asc' } });
    expect(orderNotices.map(job => job.payloadJson)).toEqual([
      expect.objectContaining({ topic: 'newOrders', text: expect.stringContaining('#' + created.body.orderCode) }),
      expect.objectContaining({ topic: 'newOrders', text: expect.stringContaining('#' + paid.orderCode) }),
    ]);
    expect((orderNotices[1].payloadJson as { text: string }).text).toContain('💰 Tổng tiền: <b>225,000 VNĐ</b>');
    await prisma.notificationRecipient.delete({ where: { id: orderRecipient.id } });
    const deliveries = () => prisma.jobOutbox.count({ where: {
      botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(paid.id) },
    } });
    expect(await deliveries()).toBe(0);
    const answer = (text: string) => orders.submitDeliveryAnswer(botId, user.id, paid.orderCode, text);
    expect(await answer('  ')).toBe(false);
    expect((await Promise.all([answer('a@example.org'), answer('b@example.org')])).filter(Boolean)).toHaveLength(1);
    expect(await deliveries()).toBe(1);
    await deliver(paid.id);
    expect(receipts.at(-1)?.text).toContain('Hạn sử dụng &lt;30&gt; ngày');
    const date = new Date(+paid.createdAt + 7 * 3600000).toISOString().slice(0, 10);
    const query = `bot_id=${botId}&from=${date}&to=${date}&method=POINTS&search=Sale%20test`;
    const filtered = await request('admin/orders?' + query, 'GET', undefined, adminToken);
    expect(filtered.body.items.map((o: { orderCode: string }) => o.orderCode)).toEqual([paid.orderCode]);
    const csv = await fetch(baseUrl + '/api/admin/exports/orders.csv?' + query, { headers: { Authorization: 'Bearer ' + adminToken } });
    const exported = await csv.text();
    expect(exported).toContain(paid.orderCode);
    expect(exported).not.toContain(created.body.orderCode);
    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
  });

  it('waits for enough stock before inviting a preorder buyer and caps concurrent reservations', async () => {
    const buyer = 80770988;
    const item = await prisma.product.create({ data: { botId, name: 'Preorder test', priceVnd: 15000n,
      settingsJson: { preorder: true, minQuantity: 2 } } });
    await tap(buyer, 'pre:' + item.id);
    expect((await sendText(buyer, '1'))?.text).toContain('từ 2');
    expect((await sendText(buyer, '2'))?.text).toContain('Đã ghi nhận đặt trước');
    const user = await prisma.botUser.findFirstOrThrow({ where: { botId, telegramUserId: buyer } });
    const where = { botId, botUserId: user.id, productId: item.id };
    expect(await prisma.order.count({ where })).toBe(0);
    const add = (n: number) => prisma.productAccount.createMany({ data: Array.from({ length: n }, () => ({
      botId, productId: item.id, credentialEncrypted: 'mock', credentialHash: randomUUID(), searchHint: 'preorder',
    })) });
    await add(1);
    await orders.notifyPreorders();
    expect((await prisma.restockSubscription.findFirstOrThrow({ where })).status).toBe('WAITING');
    await add(11);
    await Promise.all([orders.notifyPreorders(), orders.notifyPreorders()]);
    const notices = await prisma.jobOutbox.findMany({ where: { botId, jobType: 'PREORDER_READY' } });
    expect(notices).toHaveLength(1);
    await processJob(notices[0]);
    expect(receipts.at(-1)?.text).toContain('Preorder test × 2');
    const attempts = await Promise.allSettled(Array.from({ length: 6 }, () =>
      orders.createAndReserve({ ...where, quantity: 2, paymentChannelId: channelId })));
    expect(attempts.filter(r => r.status === 'fulfilled')).toHaveLength(5);
    expect(attempts.find(r => r.status === 'rejected')?.reason.message).toContain('5 đơn');
    for (const r of attempts) if (r.status === 'fulfilled') await orders.cancelOrder(r.value.id);
    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
  });

  it('only links the browser to an allowed channel member and leaves rejected links unused', async () => {
    const buyer = 80770999;
    const session = await request(`shop/${botId}/session`, 'POST');
    const { token, telegramUrl } = session.body;
    const linkedBuyer = async () => (await request(`shop/${botId}/checkout`, 'GET', undefined, token)).body.buyer;
    membership = 'left';
    try {
      await telegramStart(buyer, telegramUrl);
      expect(await linkedBuyer()).toBeNull();
    } finally {
      membership = 'member';
    }
    const blocked = await prisma.botUser.create({ data: { botId, telegramUserId: BigInt(buyer), adminBlocked: true } });
    await telegramStart(buyer, telegramUrl);
    expect(await linkedBuyer()).toBeNull();
    await prisma.botUser.update({ where: { id: blocked.id }, data: { adminBlocked: false } });
    await telegramStart(buyer, telegramUrl);
    expect(await linkedBuyer()).toEqual({ name: '@buyer_' + buyer });
  });

  it('creates a VietQR invoice and sends its PNG in the Telegram chat', async () => {
    const buyer = 80770000;
    const item = await tap(buyer, `prod:${productId}`);
    expect(item?.reply_markup.inline_keyboard[0]).toEqual([{ text: '💳 Mua ngay', callback_data: `qty:${productId}` }]);
    const qty = await tap(buyer, `qty:${productId}`);
    expect(qty?.text).toContain('Nhập số lượng bạn muốn mua');
    expect(qty?.reply_markup.inline_keyboard).toEqual([[{ text: '❌ Huỷ', callback_data: `prod:${productId}` }]]);
    const methods = await sendText(buyer, '1');
    expect(methods?.text).toContain('Chọn phương thức thanh toán');
    const methodBtns = markups.get(methods!.text)?.inline_keyboard.flat() ?? [];
    expect(methodBtns.map(b => b.callback_data)).toContain(`buy:${productId}:1:qr:15000`);
    expect(methodBtns.map(b => b.callback_data)).not.toContain(`buy:${productId}:1:momo:15000`);
    expect(methodBtns.map(b => b.callback_data)).toContain(`buy:${productId}:1:bal:15000`);

    const invoice = await tap(buyer, `buy:${productId}:1:qr`);
    const order = await prisma.order.findFirstOrThrow({ where: { botId, botUser: { telegramUserId: buyer } } });
    // Do not strand a shared stock unit if an earlier image assertion fails.
    onTestFinished(async () => {
      const latest = await prisma.order.findUnique({ where: { id: order.id } });
      if (latest?.status === 'PENDING_PAYMENT') await orders.cancelOrder(order.id);
    });
    expect(order).toMatchObject({ paymentChannelId: channelId, quantity: 1, totalVnd: 15000n, status: 'PENDING_PAYMENT' });
    expect(invoice?.text).toContain('15,000');
    expect(invoice?.text).toContain(order.orderCode);
    expect(invoice?.text).toContain('Chuyển khoản ngân hàng (VietQR)');
    expect(invoice?.text).toContain('Thông tin chuyển khoản');
    expect(invoice?.text).toContain('Quét mã QR bên dưới');
    const sent = photos.at(-1);
    expect(sent).toMatchObject({ chat_id: buyer });
    expect(sent?.caption).toContain(order.orderCode);
    const buttons = sent?.reply_markup?.inline_keyboard as Keyboard['inline_keyboard'];
    expect(buttons[0]).toEqual([
      { text: '🔄 Kiểm tra thanh toán', callback_data: `ord:chk:${order.id}` },
      { text: '❌ Huỷ đơn', callback_data: `ord:cancel:${order.id}` },
    ]);
    expect(buttons[1]).toEqual([{ text: '💬 Liên hệ hỗ trợ', callback_data: `ord:help:${order.id}` }]);
    expect(buttons.flat().map(b => b.text)).not.toContain('Hiện mã VietQR');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentMessageId).toBe(1);
    expect(sent?.photo.filename).toBe('vietqr.png');
    const image = await sent!.photo.toRaw();
    expect(Buffer.isBuffer(image)).toBe(true);
    expect((image as Buffer).readUInt32BE(16)).toBe(640);
    expect((image as Buffer).readUInt32BE(20)).toBe(640);
    expect(await tap(buyer + 10, `ord:qr:${order.id}`)).toBeUndefined();
    expect(photos).toHaveLength(1);
    for (const action of ['qr', 'view']) {
      expect(await tap(buyer, `ord:${action}:${order.id}`, 1001)).toBeUndefined();
      expect(photoEdits.at(-1)?.message_id).toBe(1001);
      expect(photoEdits.at(-1)?.media.caption).toContain(order.orderCode);
    }
    expect(photoEdits).toHaveLength(2);
    expect(photos).toHaveLength(1);

    expect(await tap(buyer, `ord:chk:${order.id}`, 1001)).toBeUndefined();
    expect(alerts.at(-1)).toMatchObject({ show_alert: true });
    expect(alerts.at(-1)?.text).toContain('Chưa nhận được tiền');
    expect(photoEdits).toHaveLength(2);

    await tap(buyer, `ord:help:${order.id}`, 1001);
    const help = receipts.at(-1)!;
    expect(help.text).toContain(order.orderCode);
    expect(markups.get(help.text)?.inline_keyboard.flat()).toContainEqual(
      { text: '📝 Gửi yêu cầu hỗ trợ', callback_data: `ticket:open:${order.id}` },
    );

    await tap(buyer, `ord:cancel:${order.id}`, 1001);
    expect(captionEdits.at(-1)?.caption).toContain('chắc chắn muốn huỷ');
    expect(captionEdits.at(-1)?.reply_markup.inline_keyboard[0]).toEqual([
      { text: '✅ Xác nhận huỷ', callback_data: `ord:cancelok:${order.id}` },
      { text: '↩️ Không huỷ', callback_data: `ord:view:${order.id}` },
    ]);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('PENDING_PAYMENT');
    const cancelled = await tap(buyer, `ord:cancelok:${order.id}`, 1001);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('CANCELLED');
    expect(cancelled?.text).toContain('đã được huỷ');
    expect(cancelled?.reply_markup.inline_keyboard[0]).toEqual([{ text: '🔁 Mua lại', callback_data: `buy:${productId}:1` }]);
    expect(deleted).toContainEqual({ chat_id: buyer, message_id: 1001 });
  });

  it('verifies Telegram ownership and signed payment, matches installments, records surplus and delivers once', async () => {
    expect((await request('shop/' + botId)).body.products).toHaveLength(1);
    const { row, token, path } = await purchase(80770001, 2);
    const reference = String(Date.now());
    expect((await request(path)).status).toBe(404);
    expect((await sepay(reference + '1', 30000, row.orderCode, { invalid: true })).status).toBe(401);
    expect((await sepay(reference + '1', 30000, row.orderCode, { oldSignature: true })).status).toBe(401);
    expect((await sepay(reference + '1', 30000, row.orderCode, { wrongAccount: true })).status).toBe(400);
    expect((await sepay(reference + '2', 30000, row.orderCode, { out: true })).body).toEqual({ success: true });
    expect((await sepay(reference + '3', 20000, row.orderCode + ' chuyển tiền')).status).toBe(200);
    const partial = (await request(path, 'GET', undefined, token)).body.order;
    expect(partial).toMatchObject({ status: 'PENDING_PAYMENT', paidVnd: 20000, dueVnd: 10000 });
    expect(new URL(partial.qrUrl).searchParams.get('amount')).toBe('10000');
    expect((await request(path + '/cancel', 'POST', { orderCode: row.orderCode }, token)).status).toBe(409);
    expect(Date.parse(partial.reservedUntil) - row.reservedUntil!.getTime()).toBe(5 * 60_000);
    expect((await tap(80770001, `ord:qr:${row.id}`))?.text).toContain('10,000');
    for (const res of await Promise.all(Array.from({ length: 5 }, () => sepay(reference + '4', 12000, row.orderCode)))) {
      expect(res).toEqual({ status: 200, body: { success: true } });
    }
    expect((await sepay(reference + '5', 30000, row.orderCode)).status).toBe(200);
    expect((await request(path, 'GET', undefined, token)).body.order).toMatchObject({ status: 'PAID', paidVnd: 30000, qrUrl: null });
    expect(await prisma.productAccount.count({ where: { orderId: row.id, status: 'SOLD' } })).toBe(2);
    expect(await prisma.jobOutbox.count({ where: {
      botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(row.id) },
    } })).toBe(1);
    const admin = await request(`admin/payments?bot_id=${botId}`, 'GET', undefined, adminToken);
    expect(admin.body.transactions).toHaveLength(4);
    expect(admin.body.transactions.find((tx: { providerTxId: string }) => tx.providerTxId === reference + '4')).toMatchObject({
      matchStatus: 'OVERPAID', allocations: [{ allocatedVnd: 10000 }],
    });
    expect(admin.body.transactions.find((tx: { providerTxId: string }) => tx.providerTxId === reference + '5')).toMatchObject({
      matchStatus: 'DUPLICATE', allocations: [],
    });
    await deliver(row.id);
    expect(receipts.filter(r => r.chat_id === 80770001 && r.text.includes('test-user-'))).toHaveLength(1);
    expect((await request(path, 'GET', undefined, token)).body.order.status).toBe('DELIVERED');
  });

  it('routes explicit ticket replies, avoids guessing, and reports Telegram delivery failures', async () => {
    const buyer = 80773911;
    const user = await prisma.botUser.create({ data: { botId, telegramUserId: buyer } });
    const tickets = await Promise.all([1, 2].map(async i => {
      const order = await prisma.order.create({ data: { botId, botUserId: user.id, productId,
        orderCode: randomUUID(), productSnapshotJson: {}, quantity: 1, totalVnd: 15000, unitPriceVnd: 15000 } });
      return prisma.ticket.create({ data: { botId, botUserId: user.id, orderId: order.id, subject: 'case ' + i } });
    }));
    const [a, b] = tickets.sort((x, y) => Number(x.id - y.id));
    await sendText(buyer, 'Ambiguous');
    const from = { id: buyer, first_name: 'Guest', is_bot: false };
    const chat = { ...from, type: 'private' };
    await bot.handleUpdate({ update_id: ++seq, message: {
      message_id: seq, date: 1, text: 'reply A', from, chat,
      reply_to_message: { message_id: 1, date: 1, from: bot.botInfo, chat, text: 'Phản hồi ticket #' + a.id + ':\nhello' },
    } } as unknown as Update);
    expect(await prisma.ticketMessage.findMany({ where: { ticketId: { in: [a.id, b.id] } } }))
      .toMatchObject([{ ticketId: a.id, content: 'reply A' }]);
    const send = async () => {
      expect((await request('admin/tickets/' + a.id + '/reply', 'POST', { content: 'A < B & C' }, adminToken)).status).toBe(201);
      const job = await prisma.jobOutbox.findFirstOrThrow({ where: { botId, jobType: 'TICKET_ADMIN_REPLY' }, orderBy: { id: 'desc' } });
      await processJob(job);
      return prisma.jobOutbox.findUniqueOrThrow({ where: { id: job.id } });
    };
    sendMessageErrorForChat = { chatId: buyer, error: { ok: false, error_code: 403, description: 'Blocked' } };
    try {
      expect((await send()).status).toBe('FAILED');
      expect(await prisma.ticket.findUnique({ where: { id: a.id } })).toMatchObject({ status: 'NEED_REPLY' });
    } finally { sendMessageErrorForChat = null; }
    await prisma.botUser.update({ where: { id: user.id }, data: { isBlocked: false } });
    expect((await send()).status).toBe('DONE');
    expect(receipts.at(-1)?.text).toContain('A &lt; B &amp; C');
    await prisma.ticket.deleteMany({ where: { botId, botUserId: user.id } });
    await prisma.order.deleteMany({ where: { botId, botUserId: user.id } });
  });

  it('keeps previous invoices open while placing a new Telegram or web order', async () => {
    const buyer = 80770981;
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: {
      botId, name: 'Mua tiếp', priceVnd: 15000n, stockMode: 'INFINITE',
      infiniteContentEncrypted: crypto.encrypt('test-content'),
    } });
    const action = `buy:${item.id}:1:qr`;
    const where = { botId, productId: item.id, botUser: { telegramUserId: buyer } };
    await tap(buyer, action, undefined, 901);
    const first = await prisma.order.findFirstOrThrow({ where });
    await prisma.botUser.update({ where: { id: first.botUserId }, data: { pointsBalance: 30000n } });
    await tap(buyer, `buy:${item.id}:1:bal:15000`, undefined, 901);
    expect(await prisma.order.count({ where })).toBe(1);
    expect((await prisma.botUser.findUniqueOrThrow({ where: { id: first.botUserId } })).pointsBalance).toBe(30000n);
    const buttons = photos.at(-1)!.reply_markup!.inline_keyboard as Keyboard['inline_keyboard'];
    expect(buttons.flat()).toContainEqual({ text: '🛒 Mua đơn mới', callback_data: 'ord:new' });
    const deletes = deleted.length;
    await tap(buyer, 'ord:new', 902);
    expect(deleted).toHaveLength(deletes);
    expect(markups.get(receipts.at(-1)!.text)?.inline_keyboard.flat().some(b => b.callback_data === `prod:${item.id}`)).toBe(true);
    await tap(buyer, action, undefined, 903);
    await tap(buyer, action, undefined, 903);
    expect(await prisma.order.count({ where: { ...where, status: 'PENDING_PAYMENT' } })).toBe(2);
    const session = await request(`shop/${botId}/session`, 'POST');
    const { token, telegramUrl } = session.body;
    await telegramStart(buyer, telegramUrl);
    const path = `shop/${botId}/checkout`;
    expect((await request(path + '?currentOnly=1', 'GET', undefined, token)).body.order).toBeNull();
    const body = { productId: String(item.id), quantity: 1 };
    const next = await request(path, 'POST', body, token);
    expect(next.status).toBe(201);
    expect((await request(path, 'POST', body, token)).body.orderCode).toBe(next.body.orderCode);
    expect(await prisma.order.count({ where: { ...where, status: 'PENDING_PAYMENT' } })).toBe(3);
    expect((await sepay(String(Date.now()) + '91', 15000, first.orderCode)).status).toBe(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('PAID');
    expect(await prisma.order.count({ where: { ...where, status: 'PENDING_PAYMENT' } })).toBe(2);
    expect((await request(path + '?currentOnly=1', 'GET', undefined, token)).body.order.orderCode).toBe(next.body.orderCode);
    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
  });

  it('removes the Telegram QR once an order expires or is paid', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: { botId, name: 'Gói QR', priceVnd: 15000n } });
    await prisma.productAccount.createMany({ data: ['qr-1', 'qr-2'].map(name => ({
      botId, productId: item.id, searchHint: name, credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
    })) });
    const checkout = async (buyer: number) => {
      await tap(buyer, `buy:${item.id}:1:qr`);
      const order = await prisma.order.findFirstOrThrow({ where: { botId, productId: item.id, botUser: { telegramUserId: buyer } } });
      expect(order.paymentMessageId).toBe(1);
      return order;
    };
    const cleanupJob = (orderId: bigint) => prisma.jobOutbox.findFirstOrThrow({
      where: { botId, jobType: 'ORDER_PAYMENT_UI', payloadJson: { path: ['orderId'], equals: String(orderId) } },
    });

    const late = await checkout(80770010);
    await prisma.order.update({ where: { id: late.id }, data: { reservedUntil: new Date(0) } });
    await orders.releaseExpiredReservations();
    expect(await prisma.order.findUniqueOrThrow({ where: { id: late.id } })).toMatchObject({ status: 'EXPIRED', paymentMessageId: null });
    await processJob(await cleanupJob(late.id));
    expect(deleted.at(-1)).toEqual({ chat_id: 80770010, message_id: 1 });
    const expired = receipts.at(-1)!;
    expect(expired).toMatchObject({ chat_id: 80770010 });
    expect(expired.text).toContain('hết hạn thanh toán');
    expect(markups.get(expired.text)?.inline_keyboard[0]).toEqual([{ text: '🔁 Mua lại', callback_data: `buy:${item.id}:1` }]);

    // Whether deletion runs before or after expiry, a partial payer who never
    // requests a second QR must receive exactly one expiry notice.
    for (const buyer of [80770012, 80770013]) {
      const partial = await checkout(buyer);
      expect((await sepay(String(Date.now()) + buyer, 6000, partial.orderCode)).status).toBe(200);
      const remove = await cleanupJob(partial.id);
      expect(remove.payloadJson).toMatchObject({ purpose: 'removeOnly', messageId: 1 });
      const before = receipts.length;
      if (buyer === 80770012) await processJob(remove);
      const updated = await prisma.order.update({ where: { id: partial.id }, data: { reservedUntil: new Date(0) } });
      expect(updated.paymentMessageId).toBeNull();
      await orders.releaseExpiredReservations();
      if (buyer === 80770013) await processJob(remove);
      expect(deleted.at(-1)).toEqual({ chat_id: buyer, message_id: 1 });
      expect(receipts).toHaveLength(before);
      const notices = await prisma.jobOutbox.findMany({
        where: {
          botId, jobType: 'ORDER_PAYMENT_UI', id: { not: remove.id },
          payloadJson: { path: ['orderId'], equals: String(partial.id) },
        },
      });
      expect(notices).toHaveLength(1);
      await processJob(notices[0]);
      expect(receipts).toHaveLength(before + 1);
      const notice = receipts.at(-1)!;
      expect(notice.chat_id).toBe(buyer);
      expect(notice.text).toContain('hết hạn thanh toán');
      expect(notice.text).toContain('6,000đ');
      expect(notice.text).toContain('Không chuyển thêm tiền');
      const buttons = markups.get(notice.text)?.inline_keyboard.flat().map(button => button.callback_data);
      expect(buttons).toContain(`ord:help:${partial.id}`);
      expect(buttons).not.toContain(`buy:${item.id}:1`);
    }

    const paid = await checkout(80770011);
    expect((await sepay(String(Date.now()) + '8', 15000, paid.orderCode)).status).toBe(200);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: paid.id } })).toMatchObject({ status: 'PAID', paymentMessageId: null });
    const job = await cleanupJob(paid.id);
    const delivery = await prisma.jobOutbox.findFirstOrThrow({
      where: { botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(paid.id) } },
    });
    expect(job.id < delivery.id).toBe(true);
    const receiptsBefore = receipts.length;
    await processJob(job);
    expect(deleted.at(-1)).toEqual({ chat_id: 80770011, message_id: 1 });
    expect(receipts).toHaveLength(receiptsBefore);
    await deliver(paid.id);
    const deliveredMsg = receipts.at(-1)!;
    expect(deliveredMsg.text).toContain('Thanh toán thành công!');
    expect(deliveredMsg.text).toContain('<pre><code class="language-chép">qr-');
    expect(markups.get(deliveredMsg.text)?.inline_keyboard[0]).toEqual([
      { text: '🛒 Mua tiếp', callback_data: 'menu:home' },
      { text: '🔁 Mua lại', callback_data: `buy:${item.id}:1` },
    ]);
    const orderCount = await prisma.order.count({ where: { botId } });
    const photoCount = photos.length;
    const editCount = edits.length;
    await tap(80770011, markups.get(deliveredMsg.text)!.inline_keyboard[0][1].callback_data!);
    const picker = receipts.at(-1)!;
    expect(picker.text).toContain('Chọn phương thức thanh toán');
    expect(markups.get(picker.text)?.inline_keyboard.flat().map(b => b.callback_data))
      .toEqual(expect.arrayContaining([`buy:${item.id}:1:qr:15000`, `buy:${item.id}:1:bal:15000`]));
    expect(edits).toHaveLength(editCount);
    expect(photos).toHaveLength(photoCount);
    expect(await prisma.order.count({ where: { botId } })).toBe(orderCount);
    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
  });

  it('routes English USD deposits to Binance only, with a locked rate and a verified wallet credit', async () => {
    const buyer = 80771941;
    const original = await prisma.bot.findUniqueOrThrow({ where: { id: botId } });
    const uid = '99887711';
    const reference = 'USD_' + randomUUID().toUpperCase();
    const localFetch = globalThis.fetch;
    vi.stubEnv('BINANCE_API_KEY_' + botId, 'test-read-only');
    vi.stubEnv('BINANCE_API_SECRET_' + botId, 'test-secret');
    vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
      if (!String(url).startsWith('https://api.binance.com/')) return localFetch(url, options);
      if (String(url).includes('/api/v3/account?')) return Response.json({ uid, canDeposit: true });
      if (String(url).includes('/pay/transactions?')) return Response.json({ code: '000000', data: [{
        orderType: 'PAY', currency: 'USDT', amount: '7.50', transactionId: reference, transactionTime: Date.now(),
        receiverInfo: { binanceId: uid },
      }] });
      throw new Error('Unexpected Binance request');
    });
    onTestFinished(async () => {
      vi.unstubAllGlobals();
      await prisma.bot.update({ where: { id: botId }, data: { paymentSettingsJson: original.paymentSettingsJson ?? Prisma.JsonNull } });
    });
    const configure = (rate: number | null) => prisma.bot.update({ where: { id: botId }, data: { paymentSettingsJson: {
      vietQrEnabled: true, binanceEnabled: !!rate, usdtRateVnd: rate,
      binanceRoutes: [{ method: 'UID', destination: uid, enabled: true },
        { method: 'BSC', destination: '0x' + 'c'.repeat(40), enabled: true }],
    } } });
    await configure(null);
    await tap(buyer, 'language:en');
    const unavailable = await tap(buyer, 'menu:deposit');
    expect(unavailable.text).toContain('USDT deposits are temporarily unavailable');
    expect(unavailable.text).not.toContain('VND');
    await configure(25000);
    const menu = await tap(buyer, 'menu:deposit');
    expect(menu.text).toContain('1 USDT = 25,000 VND');
    expect(menu.text).toContain('$0.04');
    const buttons = menu.reply_markup.inline_keyboard.flat();
    expect(buttons.map(b => b.text)).toEqual(['$1', '$5', '$10', '$20', '❌ Cancel']);
    const methods = await tap(buyer, buttons[1].callback_data!);
    expect(methods.text).toContain('5.00 USDT');
    expect(methods.reply_markup.inline_keyboard.flat().map(b => b.callback_data)).toEqual([
      'deposit:usd:UID:5.00:25000', 'deposit:usd:BSC:5.00:25000', 'menu:deposit', 'deposit:cancel',
    ]);
    const beforePhotos = photos.length;
    expect((await tap(buyer, 'deposit:pay:qr:50000')).text).toContain('Deposit via Binance');
    expect(photos).toHaveLength(beforePhotos);
    await configure(25123);
    expect((await sendText(buyer, '7.50'))?.text).toContain('exchange rate changed');
    expect((await tap(buyer, 'deposit:usd:UID:5.00:25000')).text).toContain('exchange rate changed');
    const buyerKey = { botId_telegramUserId: { botId, telegramUserId: BigInt(buyer) } };
    const botUserId = (await prisma.botUser.findUniqueOrThrow({ where: buyerKey })).id;
    expect(await prisma.walletDeposit.count({ where: { botUserId } })).toBe(0);
    await prisma.botUser.update({ where: buyerKey, data: { adminBlocked: true } });
    await tap(buyer, 'deposit:usd:UID:5.00:25123');
    expect(alerts.at(-1)?.text).toContain('Deposits unavailable');
    expect(await prisma.walletDeposit.count({ where: { botUserId } })).toBe(0);
    await prisma.botUser.update({ where: buyerKey, data: { adminBlocked: false } });
    expect((await sendText(buyer, '💳 Deposit'))?.text).toContain('Deposit via Binance');
    expect((await sendText(buyer, '1.000'))?.text).toContain('Invalid amount');
    const custom = await sendText(buyer, '7.50');
    expect(custom?.text).toContain('188,422 VND');
    const pay = markups.get(custom!.text)!.inline_keyboard[0][0].callback_data!;
    await tap(buyer, 'language:vi');
    expect((await tap(buyer, pay)).text).toContain('Nạp tiền vào tài khoản');
    await tap(buyer, 'language:en');
    await tap(buyer, pay);
    expect(receipts.at(-1)?.text).toContain('7.50</code> USDT');
    expect(receipts.at(-1)?.text).toContain(uid);
    const deposit = await prisma.walletDeposit.findFirstOrThrow({ where: { botUserId } });
    expect(deposit).toMatchObject({ amountVnd: 188422n, binanceJson: { usdtAmount: '7.50', usdtRateVnd: 25123 } });
    await tap(buyer, 'deposit:ref:' + deposit.id);
    expect((await sendText(buyer, reference))?.text).toContain('Reference received');
    await configure(27000);
    const confirmation = await request('admin/payments/binance/deposits/' + deposit.id + '/confirm?bot_id=' + botId,
      'POST', { telegramUserId: String(buyer), reference, senderEvidence: 'TEST-WALLET-' + randomUUID() }, adminToken);
    expect(confirmation.status).toBe(200);
    expect((await prisma.botUser.findUniqueOrThrow({ where: buyerKey })).pointsBalance).toBe(188422n);
    const notice = await prisma.jobOutbox.findFirstOrThrow({ where: { botId, jobType: 'PAYMENT_NOTICE',
      payloadJson: { path: ['botUserId'], equals: String(botUserId) } } });
    expect(notice.payloadJson).toMatchObject({ text: expect.stringContaining('Balance: ≈ $7.50 at the deposit rate') });
  }, 20000);

  it('offers VietQR or Binance wallet deposits and verifies a submitted receipt exactly once', async () => {
    const buyer = 80771234;
    const original = await prisma.bot.findUniqueOrThrow({ where: { id: botId } });
    const wallets = { BSC: '0x' + 'c'.repeat(40), TRX: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' };
    const uid = '99880077';
    const reference = 'TEST_' + randomUUID().toUpperCase();
    const localFetch = globalThis.fetch;
    let received = '1.99';
    vi.stubEnv('BINANCE_API_KEY_' + botId, 'test-read-only');
    vi.stubEnv('BINANCE_API_SECRET_' + botId, 'test-secret');
    vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
      if (!String(url).startsWith('https://api.binance.com/')) return localFetch(url, options);
      if (String(url).includes('/api/v3/account?')) return Response.json({ uid, canDeposit: true });
      if (String(url).includes('/pay/transactions?')) return Response.json({ code: '000000', data: [{
        orderType: 'PAY', currency: 'USDT', amount: received, transactionId: reference, transactionTime: Date.now(),
        receiverInfo: { binanceId: uid },
      }] });
      return mockBinanceWallet(String(url), wallets) ?? new Response(null, { status: 400 });
    });
    onTestFinished(async () => {
      vi.unstubAllGlobals();
      await prisma.bot.update({ where: { id: botId }, data: { paymentSettingsJson: original.paymentSettingsJson ?? Prisma.JsonNull } });
    });
    const routes = Object.entries({ UID: uid, ...wallets, ETH: wallets.BSC })
      .map(([method, destination]) => ({ method, destination, enabled: true }));
    const config = (patch = {}) => prisma.bot.update({ where: { id: botId }, data: { paymentSettingsJson: {
      vietQrEnabled: true, binanceEnabled: true, usdtRateVnd: 25000, binanceRoutes: routes, ...patch,
    } } });
    await config();
    const buttons = async (data: string) => (await tap(buyer, data))?.reply_markup.inline_keyboard.flat().map(b => b.callback_data);
    expect(await buttons('menu:deposit')).toEqual(['deposit:amount:10000', 'deposit:amount:50000', 'deposit:amount:100000', 'deposit:amount:500000', 'deposit:cancel']);
    const beforePhotos = photos.length;
    const buyerKey = { botId_telegramUserId: { botId, telegramUserId: BigInt(buyer) } };
    await prisma.botUser.update({ where: buyerKey, data: { adminBlocked: true } });
    try {
      await tap(buyer, 'deposit:pay:qr:50000');
      expect(photos).toHaveLength(beforePhotos);
    } finally {
      await prisma.botUser.update({ where: buyerKey, data: { adminBlocked: false } });
    }
    await tap(buyer, 'deposit:amount:50000');
    expect(edits.at(-1)?.text).toContain('Chọn phương thức nạp tiền');
    expect(edits.at(-1)?.reply_markup.inline_keyboard.flat().map(b => b.callback_data))
      .toEqual(['deposit:pay:qr:50000', 'deposit:pay:binance:50000', 'deposit:cancel']);
    for (const invalid of ['0', '-25', '10.50', '10000000000000000', 'abc']) {
      await tap(buyer, 'menu:deposit');
      expect((await sendText(buyer, invalid))?.text).toContain('số tiền hợp lệ');
    }
    expect(photos).toHaveLength(beforePhotos);
    await tap(buyer, 'menu:deposit');
    await sendText(buyer, '82.500');
    await tap(buyer, 'deposit:pay:qr:82500');
    expect(photos.at(-1)?.caption).toContain('NAP ' + buyer);
    expect(photos.at(-1)?.caption).toContain('82,500');
    expect(photos).toHaveLength(beforePhotos + 1);
    await tap(buyer, 'deposit:pay:binance:50000');
    expect(edits.at(-1)?.reply_markup.inline_keyboard.flat().map(b => b.callback_data))
      .toContain('deposit:usdt:UID:50000:25000');
    await config({ vietQrEnabled: false, binanceRoutes: routes.slice(0, 1) });
    await config({ usdtRateVnd: 24000 });
    await tap(buyer, 'deposit:usdt:UID:50000:25000');
    expect(receipts.at(-1)?.text).toContain('tỷ giá đã thay đổi');
    const user = () => prisma.botUser.findUniqueOrThrow({ where: { botId_telegramUserId: { botId, telegramUserId: BigInt(buyer) } } });
    const botUserId = (await user()).id;
    expect(await prisma.walletDeposit.count({ where: { botUserId } })).toBe(0);
    await config();
    for (const method of ['BSC', 'TRX'] as const) {
      await tap(buyer, 'deposit:amount:75250');
      await tap(buyer, 'deposit:pay:binance:75250');
      await tap(buyer, 'deposit:usdt:' + method + ':75250:25000');
      expect(photos.at(-1)?.caption).toContain('3.01');
      expect(photos.at(-1)?.caption).toContain(wallets[method]);
      expect(photos.at(-1)?.caption).toContain(method === 'BSC' ? 'BEP20' : 'TRC20');
    }
    await tap(buyer, 'deposit:amount:50000');
    await tap(buyer, 'deposit:pay:binance:50000');
    await tap(buyer, 'deposit:usdt:UID:50000:25000');
    expect(receipts.at(-1)?.text).toContain(uid);
    expect(await prisma.walletDeposit.count({ where: { botUserId } })).toBe(3);
    const deposit = await prisma.walletDeposit.findFirstOrThrow({ where: { botUserId }, orderBy: { id: 'desc' } });
    const destination = await prisma.notificationRecipient.create({ data: {
      botId, chatId: '-10000111', chatType: 'supergroup', title: 'Wallet', threadId: 87, orders: false, deposits: true,
    } });
    const depositJobs = () => prisma.jobOutbox.findMany({ where: {
      botId, jobType: 'SHOP_NOTICE', payloadJson: { path: ['recipientId'], equals: String(destination.id) },
    } });
    await tap(buyer + 1, 'deposit:ref:' + deposit.id);
    expect(alerts.at(-1)?.show_alert).toBe(true);
    await tap(buyer, 'deposit:ref:' + deposit.id);
    expect((await sendText(buyer, 'bad'))?.text).toContain('không hợp lệ');
    expect((await sendText(buyer, reference))?.text).toContain('Đã nhận mã');
    const path = 'admin/payments/binance/deposits';
    const list = await request(path + '?bot_id=' + botId, 'GET', undefined, adminToken);
    expect(list.body.items[0]).toMatchObject({ reference, amountVnd: 50000, user: { telegramUserId: buyer } });
    const senderEvidence = 'TEST-WALLET-' + randomUUID();
    const confirm = (telegramUserId = buyer, reviewedDepositId?: string) => request(path + '/' + deposit.id + '/confirm?bot_id=' + botId,
      'POST', { telegramUserId: String(telegramUserId), reference, senderEvidence, reviewedDepositId }, adminToken);
    expect((await confirm(buyer + 1)).status).toBe(409);
    expect((await confirm()).status).toBe(409);
    expect((await user()).pointsBalance).toBe(0n);
    const product = await prisma.product.create({ data: {
      botId, name: 'Same quote', stockMode: 'INFINITE', infiniteContentEncrypted: 'fixture', priceVnd: 50000n,
    } });
    await tap(buyer + 1, `buy:${product.id}:1:UID`);
    const order = await prisma.order.findFirstOrThrow({ where: { productId: product.id } });
    await config({ usdtRateVnd: 28000 });
    received = '2.00';
    const confirmOrder = (reviewedOrderCode?: string) => request(`admin/orders/${order.id}/confirm-binance`, 'POST',
      { reference, reviewedOrderCode, senderEvidence }, adminToken);
    expect((await confirmOrder()).body.code).toBe('BINANCE_AMBIGUOUS_RECEIPT');
    expect((await confirm()).body.code).toBe('BINANCE_AMBIGUOUS_RECEIPT');
    const checker = await prisma.adminUser.findFirstOrThrow({ where: { isActive: true, isSuperAdmin: true } });
    const service = app.get(loadApi('./modules/payments/payments.service').PaymentsService);
    await expect(service.confirmBinanceDeposit(botId, checker.id, deposit.id, String(buyer), reference,
      senderEvidence, String(deposit.id))).rejects.toMatchObject({ response: { code: 'BINANCE_SECOND_REVIEW' } });
    expect((await user()).pointsBalance).toBe(0n);
    expect(await depositJobs()).toHaveLength(0);
    const results = await Promise.all([confirm(buyer, String(deposit.id)), confirm(buyer, String(deposit.id))]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const jobs = await depositJobs();
    expect(jobs).toHaveLength(1);
    await processJob(jobs[0]);
    expect(receipts.at(-1)).toMatchObject({
      chat_id: destination.chatId, message_thread_id: 87, parse_mode: 'HTML',
      text: expect.stringContaining('USER NẠP TIỀN THÀNH CÔNG</b> #DEP' + deposit.id),
    });
    expect(receipts.at(-1)?.text).toContain('Số dư trước: 0 VNĐ\nSố dư sau: <b>50,000 VNĐ</b>');
    await prisma.notificationRecipient.delete({ where: { id: destination.id } });
    expect((await confirmOrder(order.orderCode)).status).toBe(409);
    expect(await prisma.paymentAllocation.count({ where: { orderId: order.id } })).toBe(0);
    expect((await user()).pointsBalance).toBe(50000n);
    expect((await request(path + '?bot_id=' + botId, 'GET', undefined, adminToken)).body.items).toHaveLength(0);
    expect(await prisma.order.count({ where: { botUserId } })).toBe(0);
  }, 20000);

  it('supports manual quantity input, wallet balance payment, and Binance USDT checkout', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: { botId, name: 'Gói Đa Phương Thức', priceVnd: 25000n } });
    await prisma.productAccount.createMany({ data: ['multi-1', 'multi-2', 'multi-3'].map(name => ({
      botId, productId: item.id, searchHint: name, credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
    })) });

    vi.stubEnv('BINANCE_API_KEY_' + botId, '');
    vi.stubEnv('BINANCE_API_SECRET_' + botId, '');
    const noKeys = await request(`admin/payments/settings?bot_id=${botId}`, 'PATCH', {
      binanceEnabled: true, usdtRateVnd: 25000, binanceVerify: false,
      binanceRoutes: [{ method: 'UID', enabled: true, destination: '99887766' }],
    }, adminToken);
    expect(noKeys.status).toBe(400);
    vi.stubEnv('BINANCE_API_KEY_' + botId, 'test-read-only');
    vi.stubEnv('BINANCE_API_SECRET_' + botId, 'not-a-real-secret');
    const settingsRes = await request(`admin/payments/settings?bot_id=${botId}`, 'PATCH', {
      walletEnabled: true,
      binanceEnabled: true,
      usdtRateVnd: 25000,
      binanceRoutes: [
        { method: 'UID', enabled: true, destination: '99887766' },
        { method: 'BSC', enabled: true, destination: '0x' + 'a'.repeat(40) },
        { method: 'TRX', enabled: true, destination: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' },
        { method: 'ETH', enabled: true, destination: '0x' + 'b'.repeat(40) },
      ],
      binanceAccountName: 'SHOP_USDT',
    }, adminToken);
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body).toMatchObject({ walletEnabled: true, binanceEnabled: true });
    expect(settingsRes.body.binanceRoutes).toHaveLength(4);

    const buyer = 80770020;
    await tap(buyer, `qty:${item.id}`);
    // Typing an out-of-range quantity prompts retry
    const invalid = await sendText(buyer, '99');
    expect(invalid?.text).toContain('hợp lệ từ 1 đến 3');
    // Typing valid quantity "2" opens the payment method picker
    const picker = await sendText(buyer, '2');
    expect(picker?.text).toContain('Chọn phương thức thanh toán');
    expect(picker?.text).toContain('50,000');
    const pickerButtons = markups.get(picker!.text)?.inline_keyboard.flat() ?? [];
    expect(pickerButtons.map(b => b.callback_data)).toContain(`buy:${item.id}:2:bal:25000`);
    expect(pickerButtons.map(b => b.callback_data)).toContain(`buy:${item.id}:2:qr:25000`);
    expect(pickerButtons.map(b => b.callback_data)).toContain(`buy:${item.id}:2:binance`);

    // Insufficient balance rejected
    await tap(buyer, `buy:${item.id}:1:bal:25000`);
    expect(alerts.at(-1)?.text).toContain('Số dư tài khoản không đủ');

    // Top up balance and pay atomically
    await prisma.botUser.update({
      where: { botId_telegramUserId: { botId, telegramUserId: buyer } },
      data: { pointsBalance: 40000n },
    });
    const legacyPicker = await tap(buyer, `buy:${item.id}:1:bal`);
    expect(legacyPicker?.text).toContain('Chọn phương thức thanh toán');
    await prisma.product.update({ where: { id: item.id }, data: { priceVnd: 30000n } });
    await tap(buyer, `buy:${item.id}:1:bal:25000`);
    expect(alerts.at(-1)?.text).toContain('Giá đã thay đổi');
    await prisma.product.update({ where: { id: item.id }, data: { priceVnd: 25000n } });
    const whereBuyer = { botId_telegramUserId: { botId, telegramUserId: buyer } };
    await prisma.botUser.update({ where: whereBuyer, data: { adminBlocked: true } });
    for (const method of ['bal:25000', 'qr', 'UID']) {
      await tap(buyer, `buy:${item.id}:1:${method}`);
      expect(alerts.at(-1)?.text).toContain('không thể đặt hàng');
    }
    expect(await prisma.order.count({ where: { productId: item.id } })).toBe(0);
    expect(await prisma.botUser.findUnique({ where: whereBuyer })).toMatchObject({ pointsBalance: 40000n, adminBlocked: true });
    await prisma.botUser.update({ where: whereBuyer, data: { adminBlocked: false } });
    const paidByBal = await tap(buyer, `buy:${item.id}:1:bal:25000`);
    expect(paidByBal?.text).toBe('⏳ Đang xử lý giao dịch...');
    expect(paidByBal?.reply_markup.inline_keyboard.flat()).toEqual([]);
    const balOrder = await prisma.order.findFirstOrThrow({
      where: { botId, productId: item.id, paymentMethod: 'POINTS' },
    });
    expect(balOrder).toMatchObject({ status: 'PAID', totalVnd: 25000n });
    const updatedBuyer = await prisma.botUser.findUniqueOrThrow({
      where: { botId_telegramUserId: { botId, telegramUserId: buyer } },
    });
    expect(updatedBuyer.pointsBalance).toBe(15000n);
    const deletedBefore = deleted.length;
    await deliver(balOrder.id);
    expect(deleted.length).toBeGreaterThan(deletedBefore);
    expect(receipts.at(-1)?.text).toContain('Thanh toán thành công!');

    const routes = await tap(buyer, `buy:${item.id}:1:binance`);
    expect(routes?.reply_markup.inline_keyboard.flat().map(b => b.callback_data)).toEqual([
      ...['UID', 'BSC', 'TRX', 'ETH'].map(m => `buy:${item.id}:1:${m}:25000`), `pay:${item.id}:1`,
    ]);
    expect(await prisma.order.count({ where: { productId: item.id, paymentMethod: 'BINANCE_USDT' } })).toBe(0);
    const localFetch = globalThis.fetch;
    const wallets = { BSC: '0x' + 'a'.repeat(40), ETH: '0x' + 'b'.repeat(40), TRX: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' };
    let accountUid = 99887765;
    vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
      if (!String(url).startsWith('https://api.binance.com/')) return localFetch(url, options);
      if (String(url).includes('/api/v3/account?')) return Response.json({ uid: accountUid, canDeposit: true });
      return mockBinanceWallet(String(url), wallets) ?? new Response(null, { status: 400 });
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    await tap(buyer, `buy:${item.id}:1:UID`);
    expect(await prisma.order.count({ where: { productId: item.id, paymentMethod: 'BINANCE_USDT' } })).toBe(0);
    accountUid = 99887766;
    const binanceView = await tap(buyer, `buy:${item.id}:1:UID`);
    expect(binanceView?.text).toContain('Thanh toán Binance (USDT)');
    expect(binanceView?.text).toContain('1.00');
    expect(binanceView?.text).not.toContain('99887766');
    expect(receipts.at(-1)?.text).toContain('Binance ID: <code>99887766</code>');
    expect(receipts.at(-1)?.text).toContain('Hạn thanh toán');
    expect(binanceView?.text).not.toContain('0x');
    const binanceOrder = await prisma.order.findFirstOrThrow({
      where: { botId, productId: item.id, paymentMethod: 'BINANCE_USDT' },
    });
    expect(binanceOrder.status).toBe('PENDING_PAYMENT');
    expect(binanceOrder.paymentMessageId).toBe(1);
    await tap(buyer, `ticket:open:${binanceOrder.id}`);
    expect(receipts.at(-1)?.text).toContain('mã giao dịch Binance');
    const ticketReply = await sendText(buyer, 'M_P_123456789');
    expect(ticketReply?.text).toContain('Đã tạo yêu cầu hỗ trợ');
    expect((await request(`admin/orders/${binanceOrder.id}/confirm-manual`, 'POST', {}, adminToken)).status).toBe(400);
    const reference = 'M_P_' + randomBytes(12).toString('hex');
    const realFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      if (!String(url).startsWith('https://api.binance.com/sapi/v1/pay/transactions?')) return realFetch(url, options);
      return Response.json({ code: '000000', data: [{ transactionId: reference, amount: '1.00', currency: 'USDT',
        orderType: 'C2C', receiverInfo: { binanceId: '99887766' }, transactionTime: Date.now() }] });
    });
    try {
      const confirm = await request(`admin/orders/${binanceOrder.id}/confirm-binance`, 'POST',
        { reference, senderEvidence: 'TEST-CHECKOUT-' + randomUUID() }, adminToken);
      expect(confirm.status).toBe(201);
      const cleanup = await prisma.jobOutbox.findFirstOrThrow({ where: {
        botId, jobType: 'ORDER_PAYMENT_UI', payloadJson: { path: ['orderId'], equals: String(binanceOrder.id) },
      } });
      const deletions = deleted.length;
      await processJob(cleanup);
      expect(deleted.slice(deletions)).toContainEqual({ chat_id: buyer, message_id: binanceOrder.paymentMessageId });
      const paidView = await tap(buyer, `ord:chk:${binanceOrder.id}`);
      expect(paidView?.text).toContain('Đã thanh toán');
      expect(paidView?.text).not.toContain('99887766');
      expect(paidView?.reply_markup.inline_keyboard.flat().map(b => b.callback_data)).toContain(`ord:help:${binanceOrder.id}`);
      await deliver(binanceOrder.id);
      expect(receipts.at(-1)?.text).toContain('Thanh toán thành công!');

      await tap(buyer, `buy:${item.id}:1:UID`);
      const second = await prisma.order.findFirstOrThrow({ where: { productId: item.id, status: 'PENDING_PAYMENT' } });
      expect((await request(`admin/orders/${second.id}/confirm-binance`, 'POST', { reference }, adminToken)).status).toBe(409);
      const cancelled = await tap(buyer, `ord:cancelok:${second.id}`);
      expect(cancelled?.text).toContain('Không chuyển USDT');
      expect(cancelled?.reply_markup.inline_keyboard.flat().map(b => b.callback_data)).toContain(`ord:help:${second.id}`);
      for (const status of ['PAID', 'DELIVERED']) {
        expect((await request(`admin/orders/${second.id}/admin-status`, 'POST', {
          previousStatus: 'CANCELLED', previousDisplay: 'CANCELLED', status,
        }, adminToken)).status).toBe(409);
      }
    } finally {
      spy.mockRestore();
    }
    // Cancellation can happen while Telegram sends the separate UID message.
    // The admin notice must still be queued even though no message ID was saved yet.
    const cancelledDuringSend = deleted.length;
    const previousOrders = await prisma.order.count({ where: { productId: item.id } });
    duringUidSend = async () => {
      const row = await prisma.order.findFirstOrThrow({ where: { productId: item.id, status: 'PENDING_PAYMENT' } });
      expect(row.paymentMessageId).toBeNull();
      expect((await request(`admin/orders/${row.id}/cancel`, 'POST', undefined, adminToken)).status).toBe(201);
    };
    try {
      await tap(buyer, `buy:${item.id}:1:UID`);
    } finally {
      duringUidSend = undefined;
    }
    const cancelledOrder = await prisma.order.findFirstOrThrow({ where: { productId: item.id }, orderBy: { id: 'desc' } });
    expect(await prisma.order.count({ where: { productId: item.id } })).toBe(previousOrders + 1);
    expect(cancelledOrder).toMatchObject({ status: 'CANCELLED', paymentMessageId: null });
    expect(deleted.slice(cancelledDuringSend)).toContainEqual({ chat_id: buyer, message_id: 1 });
    await processJob(await prisma.jobOutbox.findFirstOrThrow({ where: {
      botId, jobType: 'ORDER_PAYMENT_UI', payloadJson: { path: ['orderId'], equals: String(cancelledOrder.id) },
    } }));
    expect(receipts.at(-1)?.text).toContain('Không chuyển USDT theo thông tin cũ');
    for (const [method, label] of [['BSC', 'BEP20'], ['TRX', 'TRC20'], ['ETH', 'ERC20']]) {
      const view = await tap(buyer, `buy:${item.id}:1:${method}`);
      expect(view?.text).toContain(label);
      expect(view?.text).not.toContain('99887766');
      expect(photos.at(-1)?.caption).toContain(label);
      const row = await prisma.order.findFirstOrThrow({ where: { productId: item.id, status: 'PENDING_PAYMENT' } });
      expect(row.productSnapshotJson).toMatchObject({ checkout: { binance: { method, payId: '', usdtAmount: '1.00' } } });
      await tap(buyer, `ord:cancelok:${row.id}`);
    }

    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
    await request(`admin/payments/settings?bot_id=${botId}`, 'PATCH', { binanceEnabled: false }, adminToken);
  });

  it('checks the locked USDT quote with Binance before allocating once, including concurrent requests', async () => {
    const buyer = 80770997;
    const item = await prisma.product.create({ data: {
      botId, name: 'Binance verification', priceVnd: 27500n, stockMode: 'INFINITE', infiniteContentEncrypted: 'test',
    } });
    const path = `admin/payments/settings?bot_id=${botId}`;
    const reference = randomBytes(32).toString('hex');
    const destination = '0x' + 'a'.repeat(40);
    const realFetch = globalThis.fetch;
    let amount = '1.11';
    vi.stubEnv('BINANCE_API_KEY_' + botId, '');
    vi.stubEnv('BINANCE_API_SECRET_' + botId, '');
    const pair = { key: randomBytes(32).toString('hex'), secret: randomBytes(32).toString('hex') };
    const credentialsPath = `admin/payments/binance/credentials?bot_id=${botId}`;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      if (!String(url).startsWith('https://api.binance.com/')) return realFetch(url, options);
      const key = new Headers(options?.headers).get('X-MBX-APIKEY');
      if (String(url).includes('/account/apiRestrictions')) {
        return Response.json({ enableReading: true, enableInternalTransfer: key !== pair.key });
      }
      if (key !== pair.key) return new Response(null, { status: 403 });
      const wallet = mockBinanceWallet(String(url), { ETH: destination });
      if (wallet) return wallet;
      return Response.json([{ amount, address: destination, coin: 'USDT', network: 'ETH', txId: '0x' + reference,
        status: 1, travelRuleStatus: 0, insertTime: Date.now(), id: 'long-deposit-id' }]);
    });
    try {
      expect((await request(credentialsPath, 'POST', { key: pair.key }, adminToken)).status).toBe(400);
      const connected = await request(credentialsPath, 'POST', pair, adminToken);
      expect(connected.body).toEqual({ binanceApiReady: true });
      expect((await request(credentialsPath, 'POST', { ...pair, key: 'invalid-key-with-write-access' }, adminToken)).status).toBe(400);
      expect((await request(credentialsPath, 'POST', {}, adminToken)).status).toBe(200);
      const publicConfig = await request(path, 'GET', undefined, adminToken);
      expect(publicConfig.body).toMatchObject({ binanceApiReady: true, binanceCanConfigure: true, settings: { binanceVerify: true } });
      const stored = await prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: { paymentSettingsJson: true } });
      expect(stored.paymentSettingsJson).toHaveProperty('binanceCredentialsEncrypted');
      const logs = await prisma.auditLog.findMany({ where: { botId, action: 'BINANCE_CREDENTIALS_UPDATE' }, select: { metadataRedacted: true } });
      expect(logs).toHaveLength(1);
      for (const value of [pair.key, pair.secret]) expect(JSON.stringify([stored, publicConfig, logs])).not.toContain(value);
      expect(JSON.stringify(publicConfig)).not.toContain('binanceCredentialsEncrypted');
      const config = { binanceEnabled: true, binanceVerify: true, usdtRateVnd: 25000,
        binanceRoutes: [{ method: 'ETH', destination, enabled: true }] };
      expect((await request(path, 'PATCH', config, adminToken)).status).toBe(200);
      await tap(buyer, `buy:${item.id}:1:BSC`);
      expect(await prisma.order.count({ where: { productId: item.id } })).toBe(0);
      await tap(buyer, `buy:${item.id}:1:ETH`, undefined, 87170);
      await tap(buyer, `buy:${item.id}:1:ETH`, undefined, 87170);
      expect(await prisma.order.count({ where: { productId: item.id } })).toBe(1);
      const row = await prisma.order.findFirstOrThrow({ where: { productId: item.id } });
      // Another buyer can have the same amount and receiving address (mixed-case EVM).
      const sameWallet = [{ method: 'ETH', destination: '0x' + 'A'.repeat(40), enabled: true }];
      expect((await request(path, 'PATCH', { binanceRoutes: sameWallet }, adminToken)).status).toBe(200);
      await tap(80772997, `buy:${item.id}:1:ETH`, undefined, 87171);
      const other = await prisma.order.findFirstOrThrow({ where: { productId: item.id, id: { not: row.id } } });
      const saved = await request(path, 'PATCH', { ...config, usdtRateVnd: 30000, binanceVerify: false }, adminToken);
      expect(saved.body.binanceVerify).toBe(true);
      // Existing unpaid invoices that used to allow manual settlement must also call Binance.
      await prisma.$executeRaw`UPDATE orders SET product_snapshot_json = jsonb_set(product_snapshot_json, '{checkout,binance,verify}', 'false'::jsonb) WHERE id = ${row.id}`;
      const senderEvidence = 'TEST-CHAIN-' + randomUUID();
      const confirm = (reviewedOrderCode?: string) => request(`admin/orders/${row.id}/confirm-binance`, 'POST',
        { reference, reviewedOrderCode, senderEvidence }, adminToken);
      expect((await confirm()).status).toBe(409);
      expect(await prisma.paymentAllocation.count({ where: { orderId: row.id } })).toBe(0);
      amount = '1.10000000';
      const ambiguous = await confirm();
      expect(ambiguous.status).toBe(409);
      expect(ambiguous.body.code).toBe('BINANCE_AMBIGUOUS_RECEIPT');
      expect((await confirm(other.orderCode)).status).toBe(409);
      expect(await prisma.paymentAllocation.count({ where: { orderId: { in: [row.id, other.id] } } })).toBe(0);
      expect((await request(`admin/orders/${other.id}/cancel`, 'POST', {}, adminToken)).status).toBe(201);
      expect((await confirm()).body.code).toBe('BINANCE_AMBIGUOUS_RECEIPT');
      const checker = await prisma.adminUser.findFirstOrThrow({ where: { isActive: true, isSuperAdmin: true } });
      await expect(orders.confirmBinancePayment(row.id, checker.id, reference, row.orderCode, senderEvidence))
        .rejects.toMatchObject({ response: { code: 'BINANCE_SECOND_REVIEW' } });
      expect(await prisma.paymentAllocation.count({ where: { orderId: row.id } })).toBe(0);
      const responses = await Promise.all([confirm(row.orderCode), confirm(row.orderCode)]);
      expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
      expect((await request(`admin/orders/${other.id}/confirm-binance`, 'POST', { reference, reviewedOrderCode: other.orderCode }, adminToken)).status).toBe(409);
      expect(await prisma.paymentAllocation.count({ where: { orderId: other.id } })).toBe(0);
      expect(await prisma.paymentAllocation.count({ where: { orderId: row.id } })).toBe(1);
      expect(await prisma.jobOutbox.count({ where: { jobType: 'DELIVER_ORDER', botId,
        payloadJson: { path: ['orderId'], equals: String(row.id) } } })).toBe(1);
      expect((await request('admin/orders/' + row.id, 'GET', undefined, adminToken)).body.binanceReceipt).toBe('ETH:' + reference);
      await tap(buyer, `buy:${item.id}:1:ETH`);
      const late = await prisma.order.findFirstOrThrow({ where: { productId: item.id, status: 'PENDING_PAYMENT' } });
      await prisma.order.update({ where: { id: late.id }, data: { reservedUntil: new Date(0) } });
      expect((await request(`admin/orders/${late.id}/confirm-binance`, 'POST', { reference: 'c'.repeat(64) }, adminToken)).status).toBe(409);
      await orders.releaseExpiredReservations();
    } finally {
      spy.mockRestore();
      await request(path, 'PATCH', { binanceEnabled: false, binanceVerify: false }, adminToken);
      await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
    }
  });

  it.each(['sold-out', 'before-sweep', 'after-sweep', 'expired-supplier', 'refund-race'] as const)(
    'keeps a verified Binance credit for review and never auto-delivers (%s)', async scenario => {
      const supplierOrder = scenario === 'expired-supplier';
      const expired = scenario !== 'sold-out';
      const uid = {
        'sold-out': '75001001', 'before-sweep': '75001002', 'after-sweep': '75001003',
        'expired-supplier': '75001004', 'refund-race': '75001005',
      }[scenario];
      const user = await prisma.botUser.create({ data: { botId, telegramUserId: BigInt(uid) } });
      const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
      const supplier = supplierOrder ? await prisma.supplierConnection.create({ data: {
        botId, name: 'Review USDT', endpoint: 'https://supplier.example/api', walletId: 'review', apiKeyEncrypted: crypto.encrypt('test'),
      } }) : null;
      const item = await prisma.product.create({ data: {
        botId, name: 'Binance ' + scenario, priceVnd: 25000n,
        ...(supplier ? { stockMode: 'SUPPLIER_API' as const, supplierId: supplier.id, supplierSku: 'SKU-1', supplierMaxCostVnd: 10000n } : {}),
      } });
      const addStock = (name: string) => prisma.productAccount.create({ data: {
        botId, productId: item.id, searchHint: name, credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
      } });
      const stock = supplier ? null : await addStock('usdt-' + scenario);
      const settings = `admin/payments/settings?bot_id=${botId}`;
      const previous = (await request(settings, 'GET', undefined, adminToken)).body.settings;
      vi.stubEnv('BINANCE_API_KEY_' + botId, 'test-read-only');
      vi.stubEnv('BINANCE_API_SECRET_' + botId, 'not-a-real-secret');
      const reference = 'PAY_' + randomBytes(12).toString('hex');
      const realFetch = globalThis.fetch;
      let transactionTime = Date.now();
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
        if (!String(url).startsWith('https://api.binance.com/')) return realFetch(url, options);
        if (String(url).includes('/api/v3/account?')) return Response.json({ uid: Number(uid), canDeposit: true });
        return Response.json({ code: '000000', data: [{ transactionId: reference, amount: '1.00', currency: 'USDT',
          orderType: 'C2C', receiverInfo: { binanceId: uid }, transactionTime }] });
      });
      const availability = supplier ? vi.spyOn(orders, 'availableFromSupplier').mockResolvedValue(1) : null;
      try {
        expect((await request(settings, 'PATCH', {
          binanceEnabled: true, binanceRoutes: [{ method: 'UID', enabled: true, destination: uid }],
          usdtRateVnd: 25000, reserveStock: expired,
        }, adminToken)).status).toBe(200);
        const row = await orders.createAndReserve({ botId, botUserId: user.id, productId: item.id, quantity: 1, binance: 'UID' });
        const path = 'admin/orders/' + row.id;
        const confirm = () => request(path + '/confirm-binance', 'POST',
          { reference, senderEvidence: 'TEST-FULFILL-' + scenario }, adminToken);
        const retry = () => request(path + '/retry-payment-delivery', 'POST', undefined, adminToken);
        const jobs = () => prisma.jobOutbox.count({ where: {
          botId, jobType: { in: ['DELIVER_ORDER', 'SUPPLIER_PURCHASE', 'DELIVER_SUPPLIER_ORDER'] },
          payloadJson: { path: ['orderId'], equals: String(row.id) },
        } });
        if (expired) {
          const now = Date.now();
          await prisma.order.update({ where: { id: row.id }, data: {
            createdAt: new Date(now - 120000), reservedUntil: new Date(now - 60000),
          } });
          if (scenario !== 'before-sweep') await orders.releaseExpiredReservations();
          if (scenario === 'after-sweep') {
            const expiry = await prisma.jobOutbox.findFirstOrThrow({ where: {
              botId, jobType: 'ORDER_PAYMENT_UI', payloadJson: { path: ['orderId'], equals: String(row.id) },
            } });
            await processJob(expiry);
            expect(receipts.at(-1)?.text).toContain('Không chuyển USDT theo thông tin cũ');
            expect(markups.get(receipts.at(-1)!.text)?.inline_keyboard.flat().map(b => b.callback_data)).toContain(`ord:help:${row.id}`);
          }
          const current = scenario === 'before-sweep' ? 'PENDING_PAYMENT' : 'EXPIRED';
          for (const status of ['PAID', 'DELIVERED']) {
            expect((await request(path + '/admin-status', 'POST', {
              previousStatus: current, previousDisplay: current, status,
            }, adminToken)).status).toBe(409);
          }
          transactionTime = now - 59000;
          expect((await confirm()).status).toBe(409);
          expect(await prisma.paymentAllocation.count({ where: { orderId: row.id } })).toBe(0);
          transactionTime = now - 90000;
        } else {
          await prisma.productAccount.delete({ where: { id: stock!.id } });
          transactionTime = Date.now();
        }
        expect((await confirm()).body).toMatchObject({ needsReview: true, deliveredCount: 0 });
        expect((await confirm()).status).toBe(409);
        expect(await prisma.paymentAllocation.count({ where: { orderId: row.id, allocatedVnd: 25000n } })).toBe(1);
        expect(await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
          status: 'EXCEPTION', paidAt: new Date(transactionTime), reservedUntil: null,
        });
        expect(await prisma.productAccount.count({ where: { orderId: row.id } })).toBe(0);
        expect(await jobs()).toBe(0);
        expect((await request(path, 'GET', undefined, adminToken)).body.statusOptions).toContain('REFUNDED');
        const reviewView = await tap(Number(uid), `ord:view:${row.id}`);
        expect(reviewView?.text).toContain('Đã thanh toán · Shop đang kiểm tra');
        expect(reviewView?.text).not.toContain('EXCEPTION');
        expect(reviewView?.text).not.toContain(uid);
        expect(reviewView?.reply_markup.inline_keyboard.flat().map(b => b.callback_data)).toContain(`ord:help:${row.id}`);
        const recordRefund = () => request(path + '/status', 'POST', { previousStatus: 'EXCEPTION', status: 'REFUNDED' }, adminToken);
        if (scenario === 'refund-race') {
          const [refund, fulfill] = await Promise.all([recordRefund(), retry()]);
          expect([refund.status, fulfill.status].sort()).toEqual([201, 409]);
          const refunded = refund.status === 201;
          expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(refunded ? 'REFUNDED' : 'PAID');
          expect(await prisma.productAccount.count({ where: { orderId: row.id, status: 'SOLD' } })).toBe(refunded ? 0 : 1);
          expect(await jobs()).toBe(refunded ? 0 : 1);
          expect((await retry()).status).toBe(409);
        } else if (supplier) {
          expect((await recordRefund()).status).toBe(201);
          expect((await retry()).status).toBe(409);
          expect(await jobs()).toBe(0);
          const oldNotice = await prisma.jobOutbox.findFirstOrThrow({ where: {
            botId, jobType: 'PAYMENT_NOTICE', payloadJson: { path: ['helpOrderId'], equals: String(row.id) },
          } });
          const count = receipts.length;
          await processJob(oldNotice);
          expect(receipts).toHaveLength(count);
        } else {
          if (!expired) {
            expect((await retry()).status).toBe(409);
            await addStock('usdt-restocked');
          }
          expect((await Promise.all([retry(), retry()])).map(r => r.status).sort()).toEqual([201, 409]);
          expect(await jobs()).toBe(1);
          expect(await prisma.productAccount.count({ where: { orderId: row.id, status: 'SOLD' } })).toBe(1);
          await deliver(row.id);
          expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('DELIVERED');
        }
      } finally {
        availability?.mockRestore();
        spy.mockRestore();
        await request(settings, 'PATCH', {
          reserveStock: previous.reserveStock, binanceEnabled: previous.binanceEnabled,
          binanceRoutes: previous.binanceRoutes, usdtRateVnd: previous.usdtRateVnd,
        }, adminToken);
        await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
      }
    });

  it('manually matches an unmatched transfer and reclaims stock for an expired order', async () => {
    const { row } = await purchase(80770002, 1);
    await prisma.order.update({ where: { id: row.id }, data: { reservedUntil: new Date(0) } });
    await orders.releaseExpiredReservations();
    expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('EXPIRED');
    expireCallback = true;
    try {
      expect((await tap(80770002, `ord:cancel:${row.id}`))?.text).toContain('Hết hạn thanh toán');
    } finally {
      expireCallback = false;
    }
    const ref = String(Date.now()) + '6';
    expect((await sepay(ref, 15000, 'không có mã đơn')).status).toBe(200);
    const incoming = await prisma.paymentTransaction.findUniqueOrThrow({ where: {
      provider_providerTxId: { provider: 'SEPAY', providerTxId: ref },
    } });
    expect(incoming.matchStatus).toBe('UNMATCHED');
    const route = `admin/payments/transactions/${incoming.id}/match?bot_id=${botId}`;
    expect((await request(route, 'POST', { orderCode: row.orderCode, reason: 'Khớp sao kê' })).status).toBe(401);
    expect((await request(route, 'POST', { orderCode: row.orderCode, reason: 'Khớp sao kê' }, adminToken)).body.matchStatus).toBe('MATCHED');
    expect((await request(route, 'POST', { orderCode: row.orderCode, reason: 'Lần hai' }, adminToken)).status).toBe(409);
    expect(await prisma.productAccount.count({ where: { orderId: row.id, status: 'SOLD' } })).toBe(1);
  });

  it('records money when an expired order has no stock and can fulfill once after restock', async () => {
    const item = await prisma.product.create({ data: { botId, name: 'Gói bổ sung', priceVnd: 15000n } });
    const addStock = (name: string) => {
      const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
      return prisma.productAccount.create({ data: {
        botId, productId: item.id, searchHint: name, credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
      } });
    };
    const stock = await addStock('before-restock');
    const { row, token, path } = await purchase(80770003, 1, item.id);
    await prisma.order.update({ where: { id: row.id }, data: { reservedUntil: new Date(0) } });
    await orders.releaseExpiredReservations();
    await prisma.productAccount.delete({ where: { id: stock.id } });
    expect((await sepay(String(Date.now()) + '7', 15000, row.orderCode)).status).toBe(200);
    expect((await request(path, 'GET', undefined, token)).body.order).toMatchObject({ status: 'EXCEPTION', paidVnd: 15000, qrUrl: null });
    const retry = () => request(`admin/orders/${row.id}/retry-payment-delivery`, 'POST', undefined, adminToken);
    expect((await retry()).status).toBe(409);
    await addStock('after-restock');
    expect((await retry()).body).toEqual({ queued: true });
    expect((await retry()).status).toBe(409);
    expect(await prisma.productAccount.count({ where: { orderId: row.id, status: 'SOLD' } })).toBe(1);
    expect(await prisma.jobOutbox.count({
      where: { botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(row.id) } },
    })).toBe(1);
  });

  it('applies checkout settings to new orders and reconciles existing invoices while VietQR is paused', async () => {
    const settingsPath = `admin/payments/settings?bot_id=${botId}`;
    const save = (patch: object) => request(settingsPath, 'PATCH', patch, adminToken);
    expect((await request(settingsPath)).status).toBe(401);
    expect((await save({ vietQrEnabled: 'false' })).status).toBe(400);
    expect((await save({ invoiceMinutes: 61 })).status).toBe(400);
    const { id } = await prisma.product.create({ data: { botId, name: 'Cài đặt thử', priceVnd: 15000n } });
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    await prisma.productAccount.createMany({ data: ['old-invoice', 'new-invoice'].map(name => ({
      botId, productId: id, searchHint: name, credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
    })) });
    const old = await purchase(80770004, 1, id);
    expect(await prisma.productAccount.count({ where: { orderId: old.row.id, status: 'RESERVED' } })).toBe(1);
    expect((await save({ invoiceMinutes: 5, reserveStock: false, transferNote: 'DON WEB', usdtRateVnd: 25500 })).status).toBe(200);
    expect((await save({ qrTemplate: 'compact' })).body).toMatchObject({
      invoiceMinutes: 5, reserveStock: false, transferNote: 'DON WEB', usdtRateVnd: 25500, qrTemplate: 'compact',
    });
    const upcoming = await purchase(80770005, 1, id, 'DON WEB');
    expect(upcoming.row.reservedUntil!.getTime() - upcoming.row.createdAt.getTime()).toBeCloseTo(300_000, -3);
    expect(await prisma.productAccount.count({ where: { orderId: upcoming.row.id } })).toBe(0);
    const nextOrder = (await request(upcoming.path, 'GET', undefined, upcoming.token)).body.order;
    expect(new URL(nextOrder.qrUrl).searchParams.get('template')).toBe('compact');
    const oldOrder = (await request(old.path, 'GET', undefined, old.token)).body.order;
    expect(new URL(oldOrder.qrUrl).searchParams.get('template')).toBe('qronly');
    expect(oldOrder.transferContent).toBe(old.row.orderCode);
    expect(oldOrder.reservedUntil).toBe(old.row.reservedUntil!.toISOString());
    expect((await save({ vietQrEnabled: false })).body.vietQrEnabled).toBe(false);
    expect((await request(`shop/${botId}`)).body.vietQrEnabled).toBe(false);
    expect((await request(`shop/${botId}/session`, 'POST')).status).toBe(409);
    expect((await sepay(String(Date.now()) + '8', 15000, nextOrder.transferContent)).status).toBe(200);
    expect(await prisma.productAccount.count({ where: { orderId: upcoming.row.id, status: 'SOLD' } })).toBe(1);
  });

  it('switches the active domestic method and reconciles bank, Pay2s, and ThueApiBank payments', async () => {
    const settings = await request(`admin/payments/settings?bot_id=${botId}`, 'PATCH', { vietQrEnabled: true, transferNote: '' }, adminToken);
    expect(settings.status).toBe(200);
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: {
      botId, name: 'Thanh toán nội địa', priceVnd: 15000n,
      stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('test-content'),
    } });
    const ref = String(Date.now());
    const activateChannel = async (id: number) => {
      expect((await request(`admin/payments/channels/${id}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
    };
    const createChannel = async (provider: string, account: string, bankBin = '970436', bankCode = 'Vietcombank') => {
      const result = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
        provider, bankBin, bankCode, accountHolder: 'SHOP TEST',
        accountNumber: account, memoPrefix: 'NT', ...(provider === 'PAY2S' ? { webhookSecret } : {}),
      }, adminToken);
      expect(result.status).toBe(201);
      expect(result.body.isActive).toBe(false);
      return result.body.id as number;
    };
    const thueId = await createChannel('THUEAPIBANK', accountNumber + '3', '970416', 'ACB');
    expect((await request(`admin/payments/channels/${thueId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(400);
    vi.stubEnv('THUEAPIBANK_CHANNEL_ID', String(thueId));
    vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', webhookSecret);
    const thueWebhook = async (transaction: { type: string; transactionID: string; amount: string; description: string }, signature = webhookSecret) => {
      const res = await fetch(`${baseUrl}/api/payments/thueapibank/${thueId}`, {
        method: 'POST',
        headers: { signature, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'success', transactions: [transaction] }),
      });
      return { status: res.status, body: await res.json() };
    };
    const existing = await purchase(80770100, 1, item.id);
    expect(existing.row.paymentChannelId).toBe(channelId);
    const probe = { type: 'IN', transactionID: 'PROBE-' + ref, amount: '15000', description: existing.row.orderCode };
    expect((await thueWebhook(probe, 'incorrect')).status).toBe(401);
    expect(await thueWebhook(probe)).toEqual({ status: 200, body: { status: true, msg: 'OK' } });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: existing.row.id } })).status).toBe('PENDING_PAYMENT');
    expect((await sepay(ref + '0', 15000, existing.row.orderCode)).status).toBe(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: existing.row.id } })).status).toBe('PAID');

    const bankId = await createChannel('BANK', accountNumber + '3', '970416', 'ACB');
    await activateChannel(bankId);
    const bankOrder = await purchase(80770101, 1, item.id);
    expect(bankOrder.row.paymentChannelId).toBe(BigInt(bankId));
    const oldAcb = await purchase(80770104, 1, item.id);
    const oldAcbTransfer = { ...probe, transactionID: 'OLD-' + ref, description: oldAcb.row.orderCode };
    expect((await thueWebhook(oldAcbTransfer)).status).toBe(200);
    const matchedAcb = await prisma.paymentTransaction.findFirstOrThrow({
      where: { botId, provider: 'THUEAPIBANK', transferContent: oldAcb.row.orderCode },
    });
    expect(matchedAcb.matchStatus).toBe('MATCHED');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: oldAcb.row.id } })).status).toBe('PAID');

    // Transfer without order code on THUEAPIBANK can still be manually matched to a BANK order on the same ACB account
    const missingCodeAcb = await purchase(80770105, 1, item.id);
    expect((await thueWebhook({ ...probe, transactionID: 'NOCODE-' + ref, description: 'chuyen khoan quen ma' })).status).toBe(200);
    const unmatchedAcb = await prisma.paymentTransaction.findFirstOrThrow({
      where: { botId, provider: 'THUEAPIBANK', providerTxId: { endsWith: 'NOCODE-' + ref } },
    });
    expect(unmatchedAcb.matchStatus).toBe('UNMATCHED');
    expect((await request(`admin/payments/transactions/${unmatchedAcb.id}/match?bot_id=${botId}`, 'POST', {
      orderCode: missingCodeAcb.row.orderCode, reason: 'Cùng tài khoản ACB quên mã đơn',
    }, adminToken)).body.matchStatus).toBe('MATCHED');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: missingCodeAcb.row.id } })).status).toBe('PAID');
    const pay2sId = await createChannel('PAY2S', accountNumber + '2');
    await activateChannel(pay2sId);
    const pay2s = await purchase(80770102, 1, item.id);
    vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', '');
    vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'local-test-token-for-acb');
    await activateChannel(thueId);
    const thueBuyer = 80770103;
    const thue = await purchase(thueBuyer, 1, item.id);
    expect([pay2s.row.paymentChannelId, thue.row.paymentChannelId]).toEqual([BigInt(pay2sId), BigInt(thueId)]);
    expect(await prisma.paymentChannel.count({ where: { botId, isActive: true } })).toBe(1);

    const bankTransfer = {
      channelId: String(bankId), reference: 'FT-' + ref, amountVnd: '15000',
      content: bankOrder.row.orderCode, occurredAt: new Date().toISOString(),
    };
    const record = () => request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', bankTransfer, adminToken);
    expect((await record()).status).toBe(201);
    expect((await record()).status).toBe(409);
    expect((await request(`admin/payments/channels/${bankId}?bot_id=${botId}`, 'DELETE', undefined, adminToken)).status).toBe(409);

    async function webhook(path: string, headers: Record<string, string>, transactions: unknown[]) {
      const response = await fetch(`${baseUrl}/api/payments/${path}`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ transactions }),
      });
      return { status: response.status, body: await response.json() };
    }
    const pay2sTransfer = {
      id: Number(ref + '9'), gateway: 'Vietcombank', accountNumber: accountNumber + '2',
      transactionDate: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' '),
      transferType: 'IN', transferAmount: 15000, content: pay2s.row.orderCode,
    };
    expect((await webhook(`pay2s/${pay2sId}`, { Authorization: 'Bearer incorrect' }, [pay2sTransfer])).status).toBe(401);
    // Invalid rows must not suppress valid siblings or authorize a different bank account.
    const mixedPay2s = [
      { ...pay2sTransfer, id: ref + '70', accountNumber: '000000' },
      pay2sTransfer,
      { ...pay2sTransfer, id: ref + '71', transferAmount: -15000 },
    ];
    expect((await webhook(`pay2s/${pay2sId}`, { Authorization: 'Bearer ' + webhookSecret }, mixedPay2s)).status).toBe(400);
    expect(await prisma.paymentAllocation.count({ where: { orderId: pay2s.row.id } })).toBe(1);
    expect(await prisma.paymentTransaction.count({ where: {
      provider: 'PAY2S', providerTxId: { in: [ref + '70', ref + '71'] },
    } })).toBe(0);
    expect((await webhook(`pay2s/${pay2sId}`, { Authorization: 'Bearer ' + webhookSecret }, [pay2sTransfer])).body).toEqual({ success: true });
    const thueTransfer = { type: 'IN', transactionID: 'T-' + ref, amount: '15000', description: thue.row.orderCode };
    const [year, month, day] = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10).split('-');
    const transactionDate = `${day}/${month}/${year}`;
    const history = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
      status: 'success',
      transactions: [{ ...thueTransfer, amount: 15000, transactionDate }],
    }));
    try {
      const { PaymentsService } = loadApi('./modules/payments/payments.service');
      const payments = app.get(PaymentsService);
      await payments.pollThueApiBankAcb();
      await payments.pollThueApiBankAcb();
      expect(history).toHaveBeenCalledWith('https://thueapibank.vn/historyapiacbv2/local-test-token-for-acb', expect.objectContaining({ redirect: 'error' }));
    } finally {
      history.mockRestore();
    }
    expect((await prisma.order.findUniqueOrThrow({ where: { id: thue.row.id } })).status).toBe('PAID');
    vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', webhookSecret);
    for (const result of await Promise.all([thueWebhook(thueTransfer), thueWebhook(thueTransfer)])) {
      expect(result).toEqual({ status: 200, body: { status: true, msg: 'OK' } });
    }
    for (const { row } of [bankOrder, pay2s, thue]) {
      expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('PAID');
      expect(await prisma.paymentAllocation.count({ where: { orderId: row.id } })).toBe(1);
    }
    await deliver(thue.row.id);
    expect(receipts.filter(receipt => receipt.chat_id === thueBuyer && receipt.text.includes('test-content'))).toHaveLength(1);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: thue.row.id } })).status).toBe('DELIVERED');

    vi.stubEnv('THUEAPIBANK_MOMO_AMOUNTS', 'true');
    try {
      const buyMomo = (buyer: number, quantity = 1) => purchase(buyer, quantity, item.id, '', 'MOMO');
      const [a, b] = await Promise.all([buyMomo(80770106), buyMomo(80770107)]);
      expect([a.row.totalVnd, b.row.totalVnd].sort()).toEqual([15001n, 15002n]);
      const description = 'CONG TY CO PHAN DICH VU DI DONG TRUC TUYEN Transfer, 123456789012-1234567890';
      const momo = { type: 'IN', description, transactionID: 'MOMO-' + ref, amount: String(b.row.totalVnd), transactionDate };
      await thueWebhook({ ...momo, transactionID: 'OTHER-' + ref, description: 'Transfer' });
      await thueWebhook({ ...momo, transactionID: 'ROUND-' + ref, amount: '15000' });
      expect(await prisma.paymentAllocation.count({ where: { orderId: { in: [a.row.id, b.row.id] } } })).toBe(0);
      const history = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json({ status: 'success', transactions: [momo] }));
      try {
        const payments = app.get(loadApi('./modules/payments/payments.service').PaymentsService);
        await payments.pollThueApiBankAcb();
        await payments.pollThueApiBankAcb();
      } finally {
        history.mockRestore();
      }
      await thueWebhook(momo);
      expect(await prisma.paymentAllocation.count({ where: { orderId: b.row.id } })).toBe(1);
      await deliver(b.row.id);
      expect(receipts.filter(r => r.chat_id === 80770107 && r.text.includes('test-content'))).toHaveLength(1);
      await prisma.order.update({ where: { id: a.row.id }, data: { reservedUntil: new Date(Date.now() - 1000) } });
      await thueWebhook({ ...momo, transactionID: 'LATE-' + ref, amount: String(a.row.totalVnd) });
      expect(await prisma.paymentAllocation.count({ where: { orderId: a.row.id } })).toBe(0);
      expect((await buyMomo(80770108)).row.totalVnd).toBe(15003n);

      // A late payment for an abandoned QR must not go to a new buyer even days later.
      const abandoned = new Date(Date.now() - 48 * 3600_000);
      await prisma.order.update({ where: { id: a.row.id }, data: {
        createdAt: abandoned, reservedUntil: null, status: 'EXPIRED',
      } });
      const settled = new Date(Date.now() - 26 * 3600_000);
      await prisma.order.update({ where: { id: b.row.id }, data: { paidAt: settled } });
      await prisma.paymentAllocation.updateMany({ where: { orderId: b.row.id }, data: { createdAt: settled } });
      const reused = await buyMomo(80770109);
      expect(reused.row.totalVnd).toBe(b.row.totalVnd);
      await thueWebhook({ ...momo, transactionID: 'OLD-QR-' + ref, amount: String(a.row.totalVnd) });
      await thueWebhook(momo);
      expect(await prisma.paymentAllocation.count({ where: { orderId: reused.row.id } })).toBe(0);
      await thueWebhook({ ...momo, transactionID: 'NEW-QR-' + ref });
      expect(await prisma.paymentAllocation.count({ where: { orderId: reused.row.id } })).toBe(1);

      const buyer = 80770107;
      const wallet = () => prisma.botUser.findUniqueOrThrow({
        where: { botId_telegramUserId: { botId, telegramUserId: BigInt(buyer) } },
      });
      const before = await wallet();
      const partnerService = app.get(loadApi('./modules/partners/partner.service').PartnerService);
      const credentials = await partnerService.telegramCredentials(botId, before.id);
      const apiBalance = async () => (await request('v2/balance', 'GET', undefined, credentials.token)).body.balanceVnd;
      expect(await apiBalance()).toBe(Number(before.pointsBalance));
      await tap(buyer, 'menu:deposit');
      const qrPrompt = await tap(buyer, 'deposit:qr');
      expect(qrPrompt?.reply_markup.inline_keyboard.flat().map(b => b.callback_data))
        .toEqual(['deposit:amount:10000', 'deposit:amount:50000', 'deposit:amount:100000', 'deposit:amount:500000', 'deposit:cancel']);
      await tap(buyer, 'deposit:amount:50000');
      await tap(buyer, 'deposit:pay:qr:50000');
      expect(photos.at(-1)?.caption).toContain('50,000đ');
      expect(photos.at(-1)?.caption).not.toContain('MoMo');
      const photoCount = photos.length;
      expect(photos).toHaveLength(photoCount);
      expect(await prisma.walletDeposit.count({ where: { botUserId: before.id } })).toBe(0);
      const legacyDeposit = async (telegramUserId: number) => {
        const user = await prisma.botUser.findUniqueOrThrow({
          where: { botId_telegramUserId: { botId, telegramUserId: BigInt(telegramUserId) } },
        });
        return seedLegacyMomoDeposit(BigInt(thueId), user.id);
      };
      const pending = await legacyDeposit(buyer);
      expect(pending.amountVnd).toBe(50001n);
      const other = await legacyDeposit(80770106);
      expect(other.amountVnd).toBe(50002n);
      await prisma.walletDeposit.update({ where: { id: other.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await thueWebhook({ ...momo, transactionID: 'EXPIRED-' + ref, amount: '50002' });
      expect((await prisma.walletDeposit.findUniqueOrThrow({ where: { id: other.id } })).transactionId).toBeNull();
      const topup = { ...momo, transactionID: 'TOPUP-' + ref, amount: '50001' };
      const walletRecipient = await prisma.notificationRecipient.create({ data: {
        botId, chatId: '-10000112', chatType: 'supergroup', title: 'Wallet', orders: false, deposits: true,
      } });
      await Promise.all([thueWebhook(topup), thueWebhook(topup)]);
      const replay = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json({ status: 'success', transactions: [topup] }));
      try {
        await app.get(loadApi('./modules/payments/payments.service').PaymentsService).pollThueApiBankAcb();
      } finally { replay.mockRestore(); }
      await thueWebhook({ ...topup, transactionID: 'SECOND-' + ref });
      expect((await wallet()).pointsBalance).toBe(before.pointsBalance + 50001n);
      expect(await apiBalance()).toBe(Number(before.pointsBalance + 50001n));
      const credited = await prisma.walletDeposit.findUniqueOrThrow({ where: { id: pending.id } });
      expect(credited.transactionId).toBeTruthy();
      const shopDeposits = () => prisma.jobOutbox.findMany({ where: {
        botId, jobType: 'SHOP_NOTICE', payloadJson: { path: ['recipientId'], equals: String(walletRecipient.id) },
      }, orderBy: { id: 'asc' } });
      expect((await shopDeposits()).map(job => job.payloadJson)).toEqual([
        expect.objectContaining({ topic: 'deposits', text: expect.stringContaining('#DEP' + pending.id) }),
      ]);
      await prisma.walletDeposit.update({ where: { id: other.id }, data: { createdAt: abandoned } });
      await legacyDeposit(80770108);
      const latestDeposit = () => prisma.walletDeposit.findFirstOrThrow({
        where: { channelId: BigInt(thueId) }, orderBy: { id: 'desc' },
      });
      expect((await latestDeposit()).amountVnd).toBe(50003n);
      await prisma.paymentTransaction.update({ where: { id: credited.transactionId! }, data: { createdAt: settled } });
      await legacyDeposit(80770109);
      const nextDeposit = await latestDeposit();
      expect(nextDeposit.amountVnd).toBe(50001n);
      await thueWebhook(topup);
      await thueWebhook({ ...topup, transactionID: 'OLD-WALLET-' + ref, amount: '50002' });
      expect((await latestDeposit()).transactionId).toBeNull();
      await thueWebhook({ ...topup, transactionID: 'NEW-WALLET-' + ref });
      expect((await latestDeposit()).transactionId).toBeTruthy();
      expect((await request(`admin/payments/transactions/${credited.transactionId}/match?bot_id=${botId}`, 'POST', {
        orderCode: a.row.orderCode, reason: 'Already credited to wallet',
      }, adminToken)).status).toBe(409);
      const direct = { ...momo, transactionID: 'DIRECT-' + ref, amount: '10000', description: 'NAP ' + buyer };
      await Promise.all([thueWebhook(direct), thueWebhook(direct)]);
      await thueWebhook({ ...direct, transactionID: 'AMBIG-' + ref, description: 'NAP ' + buyer + ' NAP 80770106' });
      await thueWebhook({ ...direct, transactionID: 'OUT-' + ref, type: 'OUT' });
      expect((await wallet()).pointsBalance).toBe(before.pointsBalance + 60001n);
      expect(await apiBalance()).toBe(Number(before.pointsBalance + 60001n));
      const directDeposit = await prisma.walletDeposit.findFirstOrThrow({
        where: { botUserId: before.id, amountVnd: 10000n, transactionId: { not: null } }, orderBy: { id: 'desc' },
      });
      const directNotices = (await shopDeposits()).filter(job => (job.payloadJson as { text: string }).text.includes('#DEP' + directDeposit.id + '\n'));
      expect(directNotices).toHaveLength(1);
      await prisma.notificationRecipient.delete({ where: { id: walletRecipient.id } });

      // One buyer cannot monopolize all amounts by abandoning checkouts.
      for (let i = 0; i < 5; i++) {
        const pendingOrder = await buyMomo(80770115, 2);
        expect(pendingOrder.row.totalVnd).toBe(30001n + BigInt(i));
        await orders.cancelOrder(pendingOrder.row.id);
      }
      const bankingAfterRefusal = async (buyer: number, quantity: number) => {
        const { token, telegramUrl } = (await request(`shop/${botId}/session`, 'POST')).body;
        await telegramStart(buyer, telegramUrl);
        const path = `shop/${botId}/checkout`;
        const selection = { productId: String(item.id), quantity };
        expect((await request(path, 'POST', { ...selection, qrMethod: 'MOMO' }, token)).status).toBe(409);
        expect((await request(path + '?currentOnly=1', 'GET', undefined, token)).body.order).toBeNull();
        const fallback = await request(path, 'POST', { ...selection, qrMethod: 'BANKING' }, token);
        expect(fallback.status).toBe(201);
        expect(fallback.body).toMatchObject({ qrMethod: 'BANKING', momoOffsetVnd: 0 });
        return prisma.order.findUniqueOrThrow({ where: { orderCode: fallback.body.orderCode } });
      };
      expect((await bankingAfterRefusal(80770115, 2)).totalVnd).toBe(30000n);
      expect((await buyMomo(80770116, 2)).row.totalVnd).toBe(30006n);

      // Orders and wallet QR codes share the same 99 amounts. Never wrap around.
      await prisma.walletDeposit.createMany({ data: Array.from({ length: 96 }, (_, index) => ({
        channelId: BigInt(thueId), botUserId: before.id, amountVnd: BigInt(15004 + index),
        expiresAt: new Date(Date.now() + 60000),
      })) });
      const fallback = await bankingAfterRefusal(80770110, 1);
      expect(fallback.totalVnd).toBe(15000n);
      await thueWebhook({ ...momo, transactionID: 'FALLBACK-' + ref, amount: '15000' });
      expect(await prisma.paymentAllocation.count({ where: { orderId: fallback.id } })).toBe(0);
    } finally {
      vi.stubEnv('THUEAPIBANK_MOMO_AMOUNTS', 'false');
    }
  });

  it('separates Banking and MoMo on web, bot and admin and binds each QR to one choice', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: {
      botId, name: 'Tách phương thức QR', priceVnd: 15000n, stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('qr-method'),
    } });
    const channel = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
      provider: 'THUEAPIBANK', bankBin: '970416', bankCode: 'ACB', accountHolder: 'SHOP TEST',
      accountNumber: accountNumber + '5', memoPrefix: 'NT',
    }, adminToken);
    expect(channel.status).toBe(201);
    const id = BigInt(channel.body.id);
    vi.stubEnv('THUEAPIBANK_CHANNEL_ID', String(id));
    vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', webhookSecret);
    vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'local-test-token-method');
    const shop = `shop/${botId}`;
    const path = shop + '/checkout';
    const choice = (qrMethod: string) => ({ productId: String(item.id), quantity: 1, qrMethod });
    const buyer = 80770124;
    const scoped = { botId, productId: item.id, botUser: { telegramUserId: buyer } };
    try {
      expect((await request(`admin/payments/channels/${id}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
      const { token, telegramUrl } = (await request(shop + '/session', 'POST')).body;
      await telegramStart(buyer, telegramUrl);
      expect((await request(shop)).body.momoAmounts).toBe(false);
      expect((await request(path, 'POST', choice('MOMO'), token)).status).toBe(409);
      await tap(buyer, `buy:${item.id}:1:momo`, undefined, 970);
      vi.stubEnv('THUEAPIBANK_MOMO_AMOUNTS', 'true');
      expect((await request(shop)).body.momoAmounts).toBe(true);
      expect((await request(path, 'POST', choice('ZALOPAY'), token)).status).toBe(400);
      expect(await prisma.order.count({ where: scoped })).toBe(0);
      const race = await Promise.all(['MOMO', 'BANKING'].map(method => request(path, 'POST', choice(method), token)));
      expect(race.map(r => r.status).sort()).toEqual([201, 409]);
      const winning = race.find(r => r.status === 201)!.body;
      expect(await prisma.order.count({ where: scoped })).toBe(1);
      expect((await request(path, 'GET', undefined, token)).body.order).toMatchObject({
        orderCode: winning.orderCode, qrMethod: winning.qrMethod, qrUrl: winning.qrUrl,
      });

      // Omitted method is Banking for old clients, even with MoMo enabled.
      const banking = await purchase(80770125, 1, item.id);
      expect(banking.row.totalVnd).toBe(15000n);
      const admin = await request(`admin/orders/${banking.row.id}`, 'GET', undefined, adminToken);
      expect(admin.body.productSnapshotJson.checkout).toMatchObject({ qrMethod: 'BANKING' });
      const momo = await purchase(80770126, 1, item.id, '', 'MOMO');
      expect((await request(momo.path, 'POST', { productId: String(item.id), quantity: 1 }, momo.token)).status).toBe(409);
      const details = await request(`admin/orders/${momo.row.id}`, 'GET', undefined, adminToken);
      expect(details.body.productSnapshotJson.checkout).toMatchObject({
        qrMethod: 'MOMO', momoOffsetVnd: Number(momo.row.totalVnd - 15000n),
      });
      const payments = app.get(loadApi('./modules/payments/payments.service').PaymentsService);
      const send = (transactionID: string, amount: bigint, description: string) =>
        payments.receive('THUEAPIBANK', id, { token: webhookSecret }, Buffer.from(JSON.stringify({ transactions: [{
          type: 'IN', transactionID, amount: String(amount), description, transactionDate: new Date(Date.now() + 7 * 3600_000)
            .toISOString().slice(0, 10).split('-').reverse().join('/'),
        }] })));
      const noMemo = 'CONG TY CO PHAN DICH VU DI DONG TRUC TUYEN Transfer, 123456789012-1234567890';
      await send('NOCODE', 15000n, noMemo);
      expect(await prisma.paymentAllocation.count({ where: { orderId: banking.row.id } })).toBe(0);
      await send('BANK', 15000n, banking.row.orderCode);
      await send('WITHCODE', momo.row.totalVnd, momo.row.orderCode);
      expect(await prisma.order.count({ where: { id: { in: [banking.row.id, momo.row.id] }, status: 'PAID' } })).toBe(2);

      const tgBuyer = 80770127;
      const picker = await tap(tgBuyer, `pay:${item.id}:1`);
      const buttons = picker.reply_markup.inline_keyboard.flat().map(b => b.callback_data);
      expect(buttons).toEqual(expect.arrayContaining([`buy:${item.id}:1:qr:15000`, `buy:${item.id}:1:momo:15000`]));
      expect(buttons.join(' ')).not.toMatch(/zalo/i);
      const tgOrders = () => prisma.order.findMany({
        where: { ...scoped, botUser: { telegramUserId: tgBuyer } }, orderBy: { id: 'asc' },
      });
      await tap(tgBuyer, `buy:${item.id}:1:momo`, undefined, 971);
      expect(photos.at(-1)?.caption).toContain('MoMo');
      await tap(tgBuyer, `buy:${item.id}:1:qr`, undefined, 971);
      const [first, duplicate] = await tgOrders();
      expect(first.totalVnd).toBeGreaterThan(15000n);
      expect(duplicate).toBeUndefined();
      await tap(tgBuyer, `buy:${item.id}:1:qr`, undefined, 972);
      expect((await tgOrders())[1].totalVnd).toBe(15000n);

      // A bank QR for an outstanding balance can be scanned with the wrong app.
      // Never assign that transfer to somebody else's MoMo order, even on a delayed notification.
      const otherMomo = await purchase(80770128, 2, item.id, '', 'MOMO');
      const split = await purchase(80770129, 3, item.id, '', 'BANKING');
      await send('PART1', split.row.totalVnd - otherMomo.row.totalVnd, split.row.orderCode);
      const current = (await request(split.path, 'GET', undefined, split.token)).body.order;
      expect(new URL(current.qrUrl).searchParams.get('amount')).toBe(String(otherMomo.row.totalVnd));
      await send('AMBIGUOUS', otherMomo.row.totalVnd, noMemo);
      await send('PART2', otherMomo.row.totalVnd, split.row.orderCode);
      await send('AMBIGUOUS-LATE', otherMomo.row.totalVnd, noMemo);
      expect(await prisma.paymentAllocation.count({ where: { orderId: otherMomo.row.id } })).toBe(0);
      expect(await prisma.paymentAllocation.count({ where: { orderId: split.row.id } })).toBe(2);
      await send('VERIFIED', otherMomo.row.totalVnd, otherMomo.row.orderCode);
      expect(await prisma.paymentAllocation.count({ where: { orderId: otherMomo.row.id } })).toBe(1);

      // An old invoice with just an offset retains its price and can still settle.
      const snapshot = first.productSnapshotJson as { checkout: { qrMethod?: string } };
      delete snapshot.checkout.qrMethod;
      await prisma.order.update({ where: { id: first.id }, data: { productSnapshotJson: snapshot } });
      vi.stubEnv('THUEAPIBANK_MOMO_AMOUNTS', 'false');
      await send('LEGACY', first.totalVnd, noMemo);
      expect(await prisma.paymentAllocation.count({ where: { orderId: first.id } })).toBe(1);
    } finally {
      vi.stubEnv('THUEAPIBANK_MOMO_AMOUNTS', 'false');
    }
  }, 20_000);

  it('reuses settled MoMo totals across orders and wallets after 99 payments, without crediting stale records', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const payments = app.get(loadApi('./modules/payments/payments.service').PaymentsService);
    const item = await prisma.product.create({ data: {
      botId, name: 'MoMo', priceVnd: 50000n, stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('momo'),
    } });
    const channel = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
      provider: 'THUEAPIBANK', bankBin: '970416', bankCode: 'ACB', accountHolder: 'SHOP TEST',
      accountNumber: accountNumber + '6', memoPrefix: 'NT',
    }, adminToken);
    expect(channel.status).toBe(201);
    const id = BigInt(channel.body.id);
    vi.stubEnv('THUEAPIBANK_CHANNEL_ID', String(id));
    vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', webhookSecret);
    vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'local-test-token-rollover');
    vi.stubEnv('THUEAPIBANK_MOMO_AMOUNTS', 'true');
    try {
      expect((await request(`admin/payments/channels/${id}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
      const buyer = 80770120;
      await tap(buyer, 'menu:deposit');
      const wallet = () => prisma.botUser.findUniqueOrThrow({
        where: { botId_telegramUserId: { botId, telegramUserId: BigInt(buyer) } },
      });
      const before = await wallet();
      const checkout = (qrMethod: 'MOMO' | 'BANKING' = 'MOMO') => orders.createAndReserve({
        botId, botUserId: before.id, productId: item.id, quantity: 1, paymentChannelId: id, qrMethod,
      });
      const localTime = (date: Date) => {
        const local = new Date(date.getTime() + 7 * 3600_000).toISOString();
        const [y, m, d] = local.slice(0, 10).split('-');
        return `${d}/${m}/${y} ${local.slice(11, 19)}`;
      };
      const send = (ref: string, amount: bigint, transactionDate?: string) =>
        payments.receive('THUEAPIBANK', id, { token: webhookSecret }, Buffer.from(JSON.stringify({ transactions: [{
          type: 'IN', description: 'CONG TY CO PHAN DICH VU DI DONG TRUC TUYEN Transfer, 123456789012-1234567890',
          transactionID: 'REUSE-' + ref, amount: String(amount), transactionDate,
        }] })));
      for (let n = 1; n <= 99; n++) {
        const order = await checkout();
        expect(order.totalVnd).toBe(50000n + BigInt(n));
        await send(String(n), order.totalVnd, localTime(new Date()));
      }
      expect(await prisma.order.count({ where: { paymentChannelId: id, status: 'PAID' } })).toBe(99);
      await expect(checkout()).rejects.toThrow('MoMo');
      expect((await checkout('BANKING')).totalVnd).toBe(50000n);

      // Move a single settlement back beyond the cooldown, leaving 98 recent ones.
      const old = new Date(Date.now() - 11 * 60_000);
      const agePayment = (transactionId: bigint) => prisma.paymentTransaction.update({
        where: { id: transactionId }, data: { createdAt: old, occurredAt: old, rawPayloadJson: { transactionDate: localTime(old) } },
      });
      const first = await prisma.order.findFirstOrThrow({
        where: { paymentChannelId: id, totalVnd: 50001n }, include: { allocations: true },
      });
      await agePayment(first.allocations[0].transactionId);
      await prisma.order.update({ where: { id: first.id }, data: { paidAt: old, createdAt: old } });
      await prisma.paymentAllocation.updateMany({ where: { orderId: first.id }, data: { createdAt: old } });
      const deposit = await seedLegacyMomoDeposit(id, before.id);
      expect(deposit.amountVnd).toBe(50001n);
      // Allow a full second between QR issuance and the bank timestamp.
      await prisma.walletDeposit.update({ where: { id: deposit.id }, data: { createdAt: new Date(Date.now() - 2000) } });
      await send('1', 50001n, localTime(new Date()));
      await send('DAY', 50001n, localTime(old).slice(0, 10));
      await send('MISSING', 50001n);
      await send('DELAYED', 50001n, localTime(old));
      expect((await wallet()).pointsBalance).toBe(before.pointsBalance);
      expect(await prisma.paymentTransaction.count({ where: { channelId: id, matchStatus: 'UNMATCHED' } })).toBe(3);
      const paidAt = localTime(new Date());
      await Promise.all([send('100', 50001n, paidAt), send('100', 50001n, paidAt)]);
      expect((await wallet()).pointsBalance).toBe(before.pointsBalance + 50001n);
      const credited = await prisma.walletDeposit.findUniqueOrThrow({ where: { id: deposit.id } });
      await agePayment(credited.transactionId!);
      const next = await checkout();
      expect(next.totalVnd).toBe(50001n);
      await prisma.order.update({ where: { id: next.id }, data: { createdAt: new Date(Date.now() - 2000) } });
      await send('DAY2', 50001n, localTime(old).slice(0, 10));
      expect(await prisma.paymentAllocation.count({ where: { orderId: next.id } })).toBe(0);
      await send('101', 50001n, localTime(new Date()));
      expect(await prisma.paymentAllocation.count({ where: { orderId: next.id } })).toBe(1);
      expect(await prisma.paymentTransaction.count({ where: { channelId: id, matchStatus: 'MATCHED' } })).toBe(101);
    } finally {
      vi.stubEnv('THUEAPIBANK_MOMO_AMOUNTS', 'false');
    }
  }, 30_000);

  it('prevents double-counting across BANK and THUEAPIBANK, including legacy rows', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const { PaymentsService } = loadApi('./modules/payments/payments.service');
    const payments = app.get(PaymentsService);
    const item = await prisma.product.create({ data: {
      botId, name: 'Chống trùng kênh', priceVnd: 15000n,
      stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('dedupe-content'),
    } });

    const sharedAcbAccount = accountNumber + '9';
    const bankChRes = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
      provider: 'BANK', bankBin: '970416', bankCode: 'ACB', accountHolder: 'SHOP TEST',
      accountNumber: sharedAcbAccount, memoPrefix: 'NT',
    }, adminToken);
    expect(bankChRes.status).toBe(201);
    const acbBankId = Number(bankChRes.body.id);

    const thueChRes = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
      provider: 'THUEAPIBANK', bankBin: '970416', bankCode: 'ACB', accountHolder: 'SHOP TEST',
      accountNumber: sharedAcbAccount, memoPrefix: 'NT',
    }, adminToken);
    expect(thueChRes.status).toBe(201);
    const acbThueId = Number(thueChRes.body.id);

    vi.stubEnv('THUEAPIBANK_CHANNEL_ID', String(acbThueId));
    vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', webhookSecret);
    vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'local-test-token-dedupe-acb');

    expect((await request(`admin/payments/channels/${acbBankId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
    const order = await purchase(80770201, 1, item.id);
    expect(order.row.paymentChannelId).toBe(BigInt(acbBankId));

    const ref = String(Date.now());
    const dupRef1 = 'DUP1-' + ref;
    // 1. Admin records 7,500đ manually on BANK channel
    const firstRecord = await request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(acbBankId), reference: dupRef1, amountVnd: '7500',
      content: order.row.orderCode, occurredAt: new Date().toISOString(),
    }, adminToken);
    expect(firstRecord.status).toBe(201);

    // 2. Same transfer arrives via ThueApiBank webhook (different case) and ACB polling -> must NOT create a duplicate
    const thueWebhook = async (transaction: { type: string; transactionID: string; amount: string; description: string }) => {
      const res = await fetch(`${baseUrl}/api/payments/thueapibank/${acbThueId}`, {
        method: 'POST',
        headers: { signature: webhookSecret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'success', transactions: [transaction] }),
      });
      return { status: res.status, body: await res.json() };
    };
    expect(await thueWebhook({
      type: 'IN', transactionID: dupRef1.toLowerCase(), amount: '7500', description: order.row.orderCode,
    })).toEqual({ status: 200, body: { status: true, msg: 'OK' } });

    const [year, month, day] = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10).split('-');
    const history = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
      status: 'success',
      transactions: [{ type: 'IN', transactionID: dupRef1, amount: 7500, description: order.row.orderCode, transactionDate: `${day}/${month}/${year}` }],
    }));
    try {
      await payments.pollThueApiBankAcb();
    } finally {
      history.mockRestore();
    }

    const dup1Rows = await prisma.paymentTransaction.findMany({
      where: { botId, providerTxId: { endsWith: dupRef1 } },
    });
    expect(dup1Rows).toHaveLength(1);
    expect(dup1Rows[0].provider).toBe('BANK');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.row.id } })).status).toBe('PENDING_PAYMENT');

    // 3. Reverse direction: ThueApiBank receives second 7,500đ installment first -> auto-matches across same ACB account & manual BANK entry is rejected
    const dupRef2 = 'DUP2-' + ref;
    expect(await thueWebhook({
      type: 'IN', transactionID: dupRef2.toLowerCase(), amount: '7500', description: order.row.orderCode,
    })).toEqual({ status: 200, body: { status: true, msg: 'OK' } });
    const blockedBank = await request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(acbBankId), reference: dupRef2, amountVnd: '7500',
      content: order.row.orderCode, occurredAt: new Date().toISOString(),
    }, adminToken);
    expect(blockedBank.status).toBe(409);

    const thueRow2 = await prisma.paymentTransaction.findFirstOrThrow({
      where: { botId, provider: 'THUEAPIBANK', providerTxId: `970416:${sharedAcbAccount}:${dupRef2}` },
    });
    expect(thueRow2.matchStatus).toBe('MATCHED');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.row.id } })).status).toBe('PAID');

    // 4. Defense-in-depth in match(): legacy duplicate rows across BANK and THUEAPIBANK can only be matched once
    const legacyOrder = await purchase(80770202, 1, item.id);
    const legacyRef = 'LEGACY-' + ref;
    const legacyKey = `970416:${sharedAcbAccount}:${legacyRef}`;
    const legacyBank = await prisma.paymentTransaction.create({
      data: {
        botId, channelId: BigInt(acbBankId), provider: 'BANK', providerTxId: legacyKey,
        direction: 'IN', amountVnd: 7500n, occurredAt: new Date(), transferContent: legacyOrder.row.orderCode,
        rawPayloadJson: { reference: legacyRef }, matchStatus: 'UNMATCHED',
      },
    });
    const legacyDup = await prisma.paymentTransaction.create({
      data: {
        botId, channelId: BigInt(acbThueId), provider: 'THUEAPIBANK', providerTxId: legacyKey,
        direction: 'IN', amountVnd: 7500n, occurredAt: new Date(), transferContent: legacyOrder.row.orderCode,
        rawPayloadJson: { transactionID: legacyRef }, matchStatus: 'UNMATCHED',
      },
    });
    // Matching the first unallocated legacy row succeeds (7,500đ partial), then matching its cross-channel duplicate is blocked
    const firstLegacyMatch = await request(`admin/payments/transactions/${legacyBank.id}/match?bot_id=${botId}`, 'POST', {
      orderCode: legacyOrder.row.orderCode, reason: 'Khớp bản ghi gốc',
    }, adminToken);
    expect(firstLegacyMatch.status).toBe(201);
    expect(firstLegacyMatch.body.matchStatus).toBe('PARTIAL');
    const blockedMatch = await request(`admin/payments/transactions/${legacyDup.id}/match?bot_id=${botId}`, 'POST', {
      orderCode: legacyOrder.row.orderCode, reason: 'Thử ghép trùng',
    }, adminToken);
    expect(blockedMatch.status).toBe(409);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: legacyOrder.row.id } })).status).toBe('PENDING_PAYMENT');

    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
    expect((await request(`admin/payments/channels/${channelId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
  });

  it('deduplicates BANK and SEPAY references in both directions, including aliases', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: {
      botId, name: 'Đối chiếu SePay', priceVnd: 15000n,
      stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('dedupe-content'),
    } });
    const ref = String(Date.now());
    // Cross-provider dedupe between SEPAY (referenceCode) and BANK on the same Vietcombank account
    const vcbBankRes = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
      provider: 'BANK', bankBin: '970436', bankCode: 'Vietcombank', accountHolder: 'SHOP TEST',
      accountNumber, memoPrefix: 'NT',
    }, adminToken);
    expect(vcbBankRes.status).toBe(201);
    const vcbBankId = Number(vcbBankRes.body.id);
    const sepayRef = 'FT-SEPAY-' + ref;
    expect((await sepay(ref + '91', 15000, 'no-code-sepay', { referenceCode: sepayRef })).status).toBe(200);
    expect((await request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(vcbBankId), reference: sepayRef.toLowerCase(), amountVnd: '15000',
      content: 'no-code-sepay', occurredAt: new Date().toISOString(),
    }, adminToken)).status).toBe(409);

    const bankRefFirst = 'FT-BANK-' + ref;
    expect((await request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(vcbBankId), reference: bankRefFirst, amountVnd: '15000',
      content: 'no-code-bank', occurredAt: new Date().toISOString(),
    }, adminToken)).status).toBe(201);
    expect((await sepay(ref + '92', 15000, 'no-code-bank', { referenceCode: bankRefFirst })).status).toBe(200);
    expect(await prisma.paymentTransaction.findUnique({
      where: { provider_providerTxId: { provider: 'SEPAY', providerTxId: ref + '92' } },
    })).toBeNull();

    // Placeholder referenceCode ('-') on two distinct SePay transfers must NOT block the second valid transfer
    expect((await sepay(ref + '93', 15000, 'placeholder-1', { referenceCode: '-' })).status).toBe(200);
    expect((await sepay(ref + '94', 15000, 'placeholder-2', { referenceCode: '-' })).status).toBe(200);
    expect(await prisma.paymentTransaction.count({
      where: { provider: 'SEPAY', providerTxId: { in: [ref + '93', ref + '94'] } },
    })).toBe(2);

    // Numeric JSON referenceCode still dedupes across BANK and SEPAY
    const numBankRef = Number(ref.slice(-9));
    expect((await request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(vcbBankId), reference: String(numBankRef), amountVnd: '15000',
      content: 'num-ref-bank', occurredAt: new Date().toISOString(),
    }, adminToken)).status).toBe(201);
    expect((await sepay(ref + '95', 15000, 'num-ref-bank', { referenceCode: numBankRef })).status).toBe(200);
    expect(await prisma.paymentTransaction.findUnique({
      where: { provider_providerTxId: { provider: 'SEPAY', providerTxId: ref + '95' } },
    })).toBeNull();

    // Both aliases are checked even when the bank's reference is in the second field.
    expect((await sepay(ref + '96', 15000, 'second-reference', {
      referenceCode: 'ALIAS-' + ref, referenceNumber: bankRefFirst.toLowerCase(),
    })).status).toBe(200);
    expect(await prisma.paymentTransaction.findUnique({
      where: { provider_providerTxId: { provider: 'SEPAY', providerTxId: ref + '96' } },
    })).toBeNull();
    expect((await request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(vcbBankId), reference: 'UNKNOWN', amountVnd: '15000',
      content: 'placeholder', occurredAt: new Date().toISOString(),
    }, adminToken)).status).toBe(400);

    // Restore primary SePay channel as active for any subsequent tests
    expect((await request(`admin/payments/channels/${channelId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
    const sourceOrder = await purchase(80770204, 1, item.id);
    const newOrder = await purchase(80770205, 1, item.id);
    const bankRow = await prisma.paymentTransaction.findFirstOrThrow({
      where: { channelId: BigInt(vcbBankId), transferContent: 'no-code-bank' },
    });
    expect(bankRow.rawPayloadJson).toMatchObject({ reference: bankRefFirst });
    const manuallyAssign = (id: bigint, orderCode: string) =>
      request(`admin/payments/transactions/${id}/match?bot_id=${botId}`, 'POST', { orderCode, reason: 'Đối chiếu sao kê' }, adminToken);
    expect((await manuallyAssign(bankRow.id, sourceOrder.row.orderCode)).status).toBe(201);
    const bySePayId = (providerTxId: string) => prisma.paymentTransaction.findUnique({
      where: { provider_providerTxId: { provider: 'SEPAY', providerTxId } },
    });
    // BANK(A) -> SePay(B,A) -> SePay(B) must not release goods twice.
    expect((await sepay(ref + '97', 15000, newOrder.row.orderCode, { referenceCode: 'ALIAS-' + ref })).status).toBe(200);
    expect(await bySePayId(ref + '97')).toBeNull();
    // A different amount is held for accounting review, not silently lost or automatically allocated.
    expect((await sepay(ref + '98', 7000, newOrder.row.orderCode, { referenceCode: 'ALIAS-' + ref })).status).toBe(200);
    expect(await bySePayId(ref + '98')).toMatchObject({ amountVnd: 7000n, matchStatus: 'DUPLICATE' });
    expect(await prisma.paymentAllocation.count({ where: { orderId: newOrder.row.id } })).toBe(0);
    // Reverse delivery order: the same provider retries with another alias and whitespace.
    const invoice = await purchase(80770206, 1, item.id);
    const original = '\t\r\nFIRST-' + ref + '\t';
    const alternate = 'OTHER-' + ref;
    expect((await sepay(ref + '101', 15000, invoice.row.orderCode, { referenceNumber: original })).status).toBe(200);
    expect((await sepay(ref + '101', 15000, invoice.row.orderCode, {
      referenceCode: alternate, referenceNumber: original,
    })).status).toBe(200);
    expect((await bySePayId(ref + '101'))?.rawPayloadJson).toMatchObject({ referenceNumber: original });
    expect((await sepay(ref + '102', 15000, newOrder.row.orderCode, { referenceCode: alternate })).status).toBe(200);
    const duplicate = await bySePayId(ref + '102');
    expect(duplicate?.matchStatus).toBe('DUPLICATE');
    expect((await manuallyAssign(duplicate!.id, newOrder.row.orderCode)).status).toBe(409);
    expect((await request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(vcbBankId), reference: original.trim().toLowerCase(), amountVnd: '15000',
      content: newOrder.row.orderCode, occurredAt: new Date().toISOString(),
    }, adminToken)).status).toBe(409);
    expect(await prisma.paymentAllocation.count({ where: { orderId: invoice.row.id } })).toBe(1);
    expect(await prisma.paymentAllocation.count({ where: { orderId: newOrder.row.id } })).toBe(0);
    await orders.cancelOrder(newOrder.row.id);
    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
  });

  it('prevents double credit by bank reference and closes externally refunded partial orders', async () => {
    const item = await prisma.product.create({ data: { botId, name: 'Hoàn tiền đã nhận', priceVnd: 15000n } });
    const key = randomUUID();
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const stock = await prisma.productAccount.create({ data: {
      botId, productId: item.id, searchHint: 'refund', credentialEncrypted: crypto.encrypt(key), credentialHash: crypto.hashCredential(key),
    } });
    const { row } = await purchase(80770982, 1, item.id);
    const ref = String(Date.now());
    const responses = await Promise.all(['31', '32'].map(id =>
      sepay(ref + id, 8000, row.orderCode, { referenceCode: key })));
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    const duplicate = await prisma.paymentTransaction.findFirstOrThrow({ where: {
      botId, providerTxId: { in: [ref + '31', ref + '32'] }, matchStatus: 'DUPLICATE',
    } });
    expect((await request(`admin/payments/transactions/${duplicate.id}/match?bot_id=${botId}`, 'POST', {
      orderCode: row.orderCode, reason: 'Không được ghép hai lần',
    }, adminToken)).status).toBe(409);
    const path = `admin/orders/${row.id}`;
    expect((await request(path, 'GET', undefined, adminToken)).body).toMatchObject({
      statusOptions: ['REFUNDED'], partialRefundVnd: '8000',
    });
    const refund = (expectedRefundVnd: string) => request(path + '/status', 'POST', {
      previousStatus: 'PENDING_PAYMENT', status: 'REFUNDED', expectedRefundVnd,
    }, adminToken);
    duringPhotoUpload = async () => { await sepay(ref + '33', 1000, row.orderCode); };
    try {
      await tap(80770982, `ord:view:${row.id}`);
    } finally {
      duringPhotoUpload = undefined;
    }
    expect(deleted).toContainEqual({ chat_id: 80770982, message_id: 1 });
    expect(await prisma.order.findUnique({ where: { id: row.id } })).toMatchObject({ paymentMessageId: null });
    expect((await refund('8000')).status).toBe(409);
    expect((await Promise.all([refund('9000'), refund('9000')])).map(r => r.status).sort()).toEqual([201, 409]);
    await sepay(ref + '34', 6000, row.orderCode);
    expect(await prisma.order.findUnique({ where: { id: row.id } })).toMatchObject({ status: 'REFUNDED' });
    expect(await prisma.productAccount.findUnique({ where: { id: stock.id } })).toMatchObject({ status: 'AVAILABLE', orderId: null });
    expect(await prisma.paymentAllocation.count({ where: { orderId: row.id } })).toBe(2);
    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
  });

  it('handles transfers arriving after order cancellation and allows manual recovery with stock reclaim', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: { botId, name: 'Đơn huỷ trễ', priceVnd: 15000n } });
    const addStock = (name: string) => prisma.productAccount.create({ data: {
      botId, productId: item.id, searchHint: name,
      credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
    } });
    await addStock('cancel-stock-1');
    const recipient = await prisma.notificationRecipient.create({
      data: { botId, chatId: '990001', title: 'Shop Owner', chatType: 'private', orders: true },
    });

    try {
      // Case A: Full payment arrives after buyer cancels -> held as LATE_EXPIRED, buyer & shop notified, then manually recovered
      const { row } = await purchase(80770301, 1, item.id);
      await orders.cancelOrder(row.id);
      expect(await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
        status: 'CANCELLED', reservedUntil: null,
      });
      expect(await prisma.productAccount.count({ where: { productId: item.id, status: 'AVAILABLE' } })).toBe(1);

      const ref = String(Date.now());
      expect((await sepay(ref + '41', 15000, row.orderCode)).status).toBe(200);
      const lateTx = await prisma.paymentTransaction.findUniqueOrThrow({
        where: { provider_providerTxId: { provider: 'SEPAY', providerTxId: ref + '41' } },
      });
      expect(lateTx.matchStatus).toBe('LATE_EXPIRED');
      expect(await prisma.paymentAllocation.count({ where: { transactionId: lateTx.id } })).toBe(0);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('CANCELLED');

      const buyerNoticeJob = await prisma.jobOutbox.findFirstOrThrow({
        where: {
          botId, jobType: 'PAYMENT_NOTICE',
          payloadJson: { path: ['helpOrderId'], equals: String(row.id) },
        },
      });
      await processJob(buyerNoticeJob);
      const sentNotice = receipts.at(-1)!;
      expect(sentNotice.chat_id).toBe(80770301);
      expect(sentNotice.text).toContain(row.orderCode);
      expect(sentNotice.text).toContain('đã bị huỷ');
      expect(markups.get(sentNotice.text)?.inline_keyboard.flat()).toContainEqual(
        { text: '💬 Liên hệ hỗ trợ', callback_data: `ord:help:${row.id}` },
      );

      const shopNoticeJob = await prisma.jobOutbox.findFirstOrThrow({
        where: { botId, jobType: 'SHOP_NOTICE', payloadJson: { path: ['recipientId'], equals: String(recipient.id) } },
        orderBy: { id: 'desc' },
      });
      expect((shopNoticeJob.payloadJson as { text: string }).text).toContain(row.orderCode);
      expect((shopNoticeJob.payloadJson as { text: string }).text).toContain('đã bị huỷ');

      const cancelledView = await tap(80770301, `ord:view:${row.id}`);
      expect(cancelledView?.reply_markup.inline_keyboard.flat()).toContainEqual(
        { text: '💬 Liên hệ hỗ trợ', callback_data: `ord:help:${row.id}` },
      );

      // Admin manually matches the LATE_EXPIRED transfer to the CANCELLED order -> reclaims stock & delivers
      const recovered = await request(`admin/payments/transactions/${lateTx.id}/match?bot_id=${botId}`, 'POST', {
        orderCode: row.orderCode, reason: 'Khách đã chuyển khoản trước khi huỷ',
      }, adminToken);
      expect(recovered.status).toBe(201);
      expect(recovered.body.matchStatus).toBe('MATCHED');
      expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('PAID');
      expect(await prisma.productAccount.count({ where: { orderId: row.id, status: 'SOLD' } })).toBe(1);
      await deliver(row.id);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('DELIVERED');

      // Case B: Cancelled order with two partial transfers and temporary stockout -> EXCEPTION -> restock -> retry
      const stock2 = await addStock('cancel-stock-2');
      const second = await purchase(80770302, 1, item.id);
      await orders.cancelOrder(second.row.id);
      await prisma.productAccount.delete({ where: { id: stock2.id } });

      expect((await sepay(ref + '42', 6000, second.row.orderCode)).status).toBe(200);
      expect((await sepay(ref + '43', 9000, second.row.orderCode)).status).toBe(200);
      const part1 = await prisma.paymentTransaction.findUniqueOrThrow({
        where: { provider_providerTxId: { provider: 'SEPAY', providerTxId: ref + '42' } },
      });
      const part2 = await prisma.paymentTransaction.findUniqueOrThrow({
        where: { provider_providerTxId: { provider: 'SEPAY', providerTxId: ref + '43' } },
      });

      const matchPart1 = await request(`admin/payments/transactions/${part1.id}/match?bot_id=${botId}`, 'POST', {
        orderCode: second.row.orderCode, reason: 'Ghép phần 1 cho đơn huỷ',
      }, adminToken);
      expect(matchPart1.status).toBe(201);
      expect(matchPart1.body.matchStatus).toBe('LATE_EXPIRED');
      expect(await prisma.order.findUniqueOrThrow({ where: { id: second.row.id } })).toMatchObject({
        status: 'CANCELLED', reservedUntil: null,
      });

      const matchPart2 = await request(`admin/payments/transactions/${part2.id}/match?bot_id=${botId}`, 'POST', {
        orderCode: second.row.orderCode, reason: 'Ghép phần 2 cho đơn huỷ',
      }, adminToken);
      expect(matchPart2.status).toBe(201);
      expect(matchPart2.body.matchStatus).toBe('MATCHED');
      expect((await prisma.order.findUniqueOrThrow({ where: { id: second.row.id } })).status).toBe('EXCEPTION');

      await addStock('cancel-stock-restocked');
      const retry = await request(`admin/orders/${second.row.id}/retry-payment-delivery`, 'POST', undefined, adminToken);
      expect(retry.status).toBe(201);
      expect(retry.body).toEqual({ queued: true });
      expect((await prisma.order.findUniqueOrThrow({ where: { id: second.row.id } })).status).toBe('PAID');
      expect(await prisma.productAccount.count({ where: { orderId: second.row.id, status: 'SOLD' } })).toBe(1);

      // Matching another transfer to an already DELIVERED order is still blocked
      expect((await sepay(ref + '44', 15000, 'extra-unmatched')).status).toBe(200);
      const extraTx = await prisma.paymentTransaction.findUniqueOrThrow({
        where: { provider_providerTxId: { provider: 'SEPAY', providerTxId: ref + '44' } },
      });
      expect((await request(`admin/payments/transactions/${extraTx.id}/match?bot_id=${botId}`, 'POST', {
        orderCode: row.orderCode, reason: 'Thử ghép vào đơn đã giao',
      }, adminToken)).status).toBe(409);
    } finally {
      await prisma.notificationRecipient.deleteMany({ where: { id: recipient.id } });
      await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
    }
  });

  it('retries delivery of already-allocated goods without deducting stock or repurchasing from supplier', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const poolItem = await prisma.product.create({ data: { botId, name: 'Gửi lại kho nội bộ', priceVnd: 15000n } });
    await prisma.productAccount.createMany({ data: ['resend-1', 'resend-2'].map(name => ({
      botId, productId: poolItem.id, searchHint: name,
      credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
    })) });

    const buyerId = 80770401;
    const { row } = await purchase(buyerId, 1, poolItem.id);
    const ref = String(Date.now());
    expect((await sepay(ref + '51', 15000, row.orderCode)).status).toBe(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('PAID');
    expect(await prisma.productAccount.count({ where: { productId: poolItem.id, status: 'AVAILABLE' } })).toBe(1);

    // Fail Telegram delivery 5 consecutive times -> job becomes FAILED while order remains PAID
    sendMessageErrorForChat = {
      chatId: buyerId,
      error: { ok: false, error_code: 500, description: 'Internal Server Error: temporary Telegram outage' },
    };
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        const pending = await prisma.jobOutbox.findFirstOrThrow({
          where: { botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(row.id) } },
          orderBy: { id: 'desc' },
        });
        await prisma.jobOutbox.update({ where: { id: pending.id }, data: { nextRunAt: new Date(0) } });
        await processJob({ ...pending, nextRunAt: new Date(0) });
      }
    } finally {
      sendMessageErrorForChat = null;
    }

    const failedJob = await prisma.jobOutbox.findFirstOrThrow({
      where: { botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(row.id) } },
      orderBy: { id: 'desc' },
    });
    expect(failedJob.status).toBe('FAILED');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('PAID');

    const listRes = await request(`admin/orders?bot_id=${botId}&search=${row.orderCode}`, 'GET', undefined, adminToken);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items[0]).toMatchObject({ orderCode: row.orderCode, status: 'PAID', deliveryFailed: true });

    const detailBefore = await request(`admin/orders/${row.id}`, 'GET', undefined, adminToken);
    expect(detailBefore.status).toBe(200);
    expect(detailBefore.body).toMatchObject({ status: 'PAID', canRetryDelivery: true });
    expect(detailBefore.body.deliveryJob).toMatchObject({ status: 'FAILED' });
    expect(detailBefore.body.product).not.toHaveProperty('infiniteContentEncrypted');

    // Old exception endpoint refuses PAID orders; new retry-delivery endpoint queues resend without deducting extra stock
    expect((await request(`admin/orders/${row.id}/retry-payment-delivery`, 'POST', undefined, adminToken)).status).toBe(409);
    const retryRes = await request(`admin/orders/${row.id}/retry-delivery`, 'POST', undefined, adminToken);
    expect(retryRes.status).toBe(201);
    expect(retryRes.body).toEqual({ queued: true });
    // Duplicate retry while queued is blocked
    expect((await request(`admin/orders/${row.id}/retry-delivery`, 'POST', undefined, adminToken)).status).toBe(409);
    // Reserve account resend-2 was NOT touched
    expect(await prisma.productAccount.count({ where: { productId: poolItem.id, status: 'AVAILABLE' } })).toBe(1);
    expect(await prisma.productAccount.count({ where: { orderId: row.id, status: 'SOLD' } })).toBe(1);

    const resentJob = await prisma.jobOutbox.findFirstOrThrow({
      where: { botId, jobType: 'DELIVER_ORDER', status: 'PENDING', payloadJson: { path: ['orderId'], equals: String(row.id) } },
      orderBy: { id: 'desc' },
    });
    await processJob(resentJob);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('DELIVERED');
    expect(receipts.at(-1)?.text).toContain('resend-1');
    // Already delivered order cannot be retried again
    expect((await request(`admin/orders/${row.id}/retry-delivery`, 'POST', undefined, adminToken)).status).toBe(409);

    // Blocked user (403) -> unblocks -> retry-delivery resets isBlocked and delivers INFINITE item
    const infItem = await prisma.product.create({ data: {
      botId, name: 'Gửi lại vô hạn', priceVnd: 15000n,
      stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('infinite-resend-key'),
    } });
    const blockedBuyer = 80770402;
    const second = await purchase(blockedBuyer, 1, infItem.id);
    await prisma.product.update({ where: { id: infItem.id }, data: { infiniteContentEncrypted: crypto.encrypt('new-key') } });
    expect((await sepay(ref + '52', 15000, second.row.orderCode)).status).toBe(200);
    sendMessageErrorForChat = {
      chatId: blockedBuyer,
      error: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' },
    };
    try {
      await deliver(second.row.id);
    } finally {
      sendMessageErrorForChat = null;
    }
    expect((await prisma.botUser.findUniqueOrThrow({ where: { botId_telegramUserId: { botId, telegramUserId: blockedBuyer } } })).isBlocked).toBe(true);
    expect((await request(`admin/orders/${second.row.id}/retry-delivery`, 'POST', undefined, adminToken)).status).toBe(201);
    const infRetryJob = await prisma.jobOutbox.findFirstOrThrow({
      where: { botId, jobType: 'DELIVER_ORDER', status: 'PENDING', payloadJson: { path: ['orderId'], equals: String(second.row.id) } },
      orderBy: { id: 'desc' },
    });
    await processJob(infRetryJob);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: second.row.id } })).status).toBe('DELIVERED');
    expect(receipts.at(-1)?.text).toContain('infinite-resend-key');
    await prisma.product.update({ where: { id: infItem.id }, data: { infiniteContentEncrypted: null } });
    expect((await tap(blockedBuyer, `ord:qr:${second.row.id}`))?.text).toContain('infinite-resend-key');

    // Supplier order: refuses retry-delivery before upstream acquisition; allows resend-only (never SUPPLIER_PURCHASE) once acquired
    const supplier = await prisma.supplierConnection.create({ data: {
      botId, name: 'Mock Supplier', endpoint: 'https://supplier.example/api', walletId: 'w1', apiKeyEncrypted: crypto.encrypt('k1'),
    } });
    const supItem = await prisma.product.create({ data: {
      botId, name: 'Gửi lại nguồn API', priceVnd: 15000n, stockMode: 'SUPPLIER_API',
      supplierId: supplier.id, supplierSku: 'SKU-1', supplierMaxCostVnd: 10000n,
    } });
    const botUser = await prisma.botUser.findUniqueOrThrow({ where: { botId_telegramUserId: { botId, telegramUserId: blockedBuyer } } });
    const supOrder = await prisma.order.create({ data: {
      botId, botUserId: botUser.id, productId: supItem.id, orderCode: 'NTSUP' + ref.slice(-8),
      productSnapshotJson: { name: supItem.name, priceVnd: 15000, stockMode: 'SUPPLIER_API' },
      quantity: 1, unitPriceVnd: 15000n, totalVnd: 15000n, status: 'PAID', paidAt: new Date(),
      supplierPurchase: { create: {
        supplierId: supplier.id, sku: 'SKU-1', minMinutes: 0, maxCostVnd: 10000n, status: 'REVIEW', issue: 'Chưa mua',
      } },
    } });
    expect((await request(`admin/orders/${supOrder.id}/retry-delivery`, 'POST', undefined, adminToken)).status).toBe(409);

    await prisma.supplierPurchase.update({
      where: { orderId: supOrder.id },
      data: { upstreamOrderId: 'UP-' + ref, status: 'REVIEW', issue: 'Lỗi gửi Telegram' },
    });
    await prisma.productAccount.create({ data: {
      botId, productId: supItem.id, orderId: supOrder.id, status: 'SOLD', soldAt: new Date(),
      searchHint: 'Hàng API', credentialEncrypted: crypto.encrypt('sup-key-1'), credentialHash: crypto.hashCredential('sup-key-1'),
    } });
    expect((await request(`admin/orders/${supOrder.id}/retry-delivery`, 'POST', undefined, adminToken)).status).toBe(201);
    expect(await prisma.jobOutbox.count({
      where: { botId, jobType: 'SUPPLIER_PURCHASE', payloadJson: { path: ['orderId'], equals: String(supOrder.id) } },
    })).toBe(0);
    expect(await prisma.jobOutbox.count({
      where: { botId, jobType: 'DELIVER_SUPPLIER_ORDER', status: 'PENDING', payloadJson: { path: ['orderId'], equals: String(supOrder.id) } },
    })).toBe(1);

    await prisma.product.updateMany({ where: { id: { in: [poolItem.id, infItem.id, supItem.id] } }, data: { isActive: false } });
  });

  it('isolates each bank transfer in its own transaction during ACB polling and batch webhooks', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const { PaymentsService } = loadApi('./modules/payments/payments.service');
    const payments = app.get(PaymentsService);
    const item = await prisma.product.create({ data: {
      botId, name: 'Tách giao dịch độc lập', priceVnd: 15000n,
      stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('iso-content'),
    } });

    const isoAccount = accountNumber + '8';
    const thueRes = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
      provider: 'THUEAPIBANK', bankBin: '970416', bankCode: 'ACB', accountHolder: 'SHOP TEST',
      accountNumber: isoAccount, memoPrefix: 'NT',
    }, adminToken);
    expect(thueRes.status).toBe(201);
    const isoChannelId = Number(thueRes.body.id);

    vi.stubEnv('THUEAPIBANK_CHANNEL_ID', String(isoChannelId));
    vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', webhookSecret);
    vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'local-test-token-iso-acb');
    expect((await request(`admin/payments/channels/${isoChannelId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);

    // 1. ACB polling: 1 failing transfer in the middle must not roll back or skip the other 2 valid transfers
    const ord1 = await purchase(80770501, 1, item.id);
    const ord2 = await purchase(80770502, 1, item.id);
    const ord3 = await purchase(80770503, 1, item.id);
    const ref = String(Date.now());
    const [year, month, day] = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10).split('-');
    const txDate = `${day}/${month}/${year}`;
    const pollBatch = [
      { type: 'IN', transactionID: 'ISO1-' + ref, amount: 15000, description: ord1.row.orderCode, transactionDate: txDate },
      { type: 'IN', transactionID: 'ISO2-' + ref, amount: 15000, description: ord2.row.orderCode, transactionDate: txDate },
      { type: 'IN', transactionID: 'ISO3-' + ref, amount: 15000, description: ord3.row.orderCode, transactionDate: txDate },
    ];

    const originalLock = orders.lockOrderForPayment.bind(orders);
    let failOrd2Once = true;
    const lockSpy = vi.spyOn(orders, 'lockOrderForPayment').mockImplementation(async (tx, orderId) => {
      if (failOrd2Once && orderId === ord2.row.id) {
        failOrd2Once = false;
        throw new Error('Simulated DB failure on second transfer');
      }
      return originalLock(tx, orderId);
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
      status: 'success', transactions: pollBatch,
    }));
    try {
      await payments.pollThueApiBankAcb();
    } finally {
      lockSpy.mockRestore();
      fetchSpy.mockRestore();
    }

    expect((await prisma.order.findUniqueOrThrow({ where: { id: ord1.row.id } })).status).toBe('PAID');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: ord2.row.id } })).status).toBe('PENDING_PAYMENT');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: ord3.row.id } })).status).toBe('PAID');

    // Next poll retries only the failed transfer without duplicating ord1 or ord3
    const retryFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
      status: 'success', transactions: pollBatch,
    }));
    try {
      await payments.pollThueApiBankAcb();
    } finally {
      retryFetchSpy.mockRestore();
    }
    expect((await prisma.order.findUniqueOrThrow({ where: { id: ord2.row.id } })).status).toBe('PAID');
    for (const o of [ord1, ord2, ord3]) {
      expect(await prisma.paymentAllocation.count({ where: { orderId: o.row.id } })).toBe(1);
    }

    // 2. Batch webhook: 1 failing transfer still commits the other valid transfers and succeeds on retry
    const wOrd1 = await purchase(80770504, 1, item.id);
    const wOrd2 = await purchase(80770505, 1, item.id);
    const wOrd3 = await purchase(80770506, 1, item.id);
    const webhookBatch = [
      { type: 'IN', transactionID: 'WH1-' + ref, amount: '15000', description: wOrd1.row.orderCode },
      { type: 'IN', transactionID: 'WH2-' + ref, amount: '15000', description: wOrd2.row.orderCode },
      { type: 'IN', transactionID: 'WH3-' + ref, amount: '15000', description: wOrd3.row.orderCode },
    ];
    let failWOrd2Once = true;
    const whLockSpy = vi.spyOn(orders, 'lockOrderForPayment').mockImplementation(async (tx, orderId) => {
      if (failWOrd2Once && orderId === wOrd2.row.id) {
        failWOrd2Once = false;
        throw new Error('Simulated DB failure in webhook batch');
      }
      return originalLock(tx, orderId);
    });
    const sendBatch = () => fetch(`${baseUrl}/api/payments/thueapibank/${isoChannelId}`, {
      method: 'POST',
      headers: { signature: webhookSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'success', transactions: webhookBatch }),
    });
    try {
      const firstAttempt = await sendBatch();
      expect(firstAttempt.status).toBe(500);
    } finally {
      whLockSpy.mockRestore();
    }

    expect((await prisma.order.findUniqueOrThrow({ where: { id: wOrd1.row.id } })).status).toBe('PAID');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: wOrd2.row.id } })).status).toBe('PENDING_PAYMENT');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: wOrd3.row.id } })).status).toBe('PAID');

    const secondAttempt = await sendBatch();
    expect(secondAttempt.status).toBe(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: wOrd2.row.id } })).status).toBe('PAID');
    for (const o of [wOrd1, wOrd2, wOrd3]) {
      expect(await prisma.paymentAllocation.count({ where: { orderId: o.row.id } })).toBe(1);
    }

    // Parsing and record validation also run independently, including across retries.
    const validRows = await Promise.all([80770507, 80770508].map(buyer => purchase(buyer, 1, item.id)));
    const mixed = [
      { ...webhookBatch[0], transactionID: 'VALID1-' + ref, description: validRows[0].row.orderCode },
      null,
      { ...webhookBatch[1], transactionID: 'INVALID-' + ref, amount: '0' },
      { ...webhookBatch[2], transactionID: 'VALID2-' + ref, description: validRows[1].row.orderCode },
    ];
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(`${baseUrl}/api/payments/thueapibank/${isoChannelId}`, {
        method: 'POST', headers: { signature: webhookSecret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactions: mixed }),
      });
      expect(response.status).toBe(400);
    }
    for (const { row } of validRows) {
      expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('PAID');
      expect(await prisma.paymentAllocation.count({ where: { orderId: row.id } })).toBe(1);
    }
    expect(await prisma.paymentTransaction.count({
      where: { channelId: BigInt(isoChannelId), providerTxId: { endsWith: ':INVALID-' + ref } },
    })).toBe(0);

    expect((await request(`admin/payments/channels/${channelId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
  });

  it('alerts admin on ACB sync failures with cooldown, suppresses stale partial notices, blocks missing-token VietQR, saves over-cost supplier items, and keeps Telegram order visible on web after payment', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const { PaymentsService } = loadApi('./modules/payments/payments.service');
    const { SupplierFulfillment } = loadApi('./modules/suppliers/supplier-fulfillment');
    const payments = app.get(PaymentsService);
    const fulfillment = app.get(SupplierFulfillment);
    const item = await prisma.product.create({ data: {
      botId, name: 'Kiểm chứng nghiệp vụ', priceVnd: 15000n,
      stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('biz-content'),
    } });
    const recipient = await prisma.notificationRecipient.create({
      data: { botId, chatId: '990002', title: 'Alert Owner', chatType: 'private', orders: true },
    });

    try {
      // 1. Suppress stale partial payment notice when full amount arrives via two transfers (6,000đ + 9,000đ = 15,000đ)
      const splitBuyer = 80770601;
      const splitOrder = await purchase(splitBuyer, 1, item.id);
      const ref = String(Date.now());
      expect((await sepay(ref + '61', 6000, splitOrder.row.orderCode)).status).toBe(200);
      expect((await sepay(ref + '62', 9000, splitOrder.row.orderCode)).status).toBe(200);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: splitOrder.row.id } })).status).toBe('PAID');
      const pendingPartialNotices = await prisma.jobOutbox.findMany({
        where: {
          botId, jobType: 'PAYMENT_NOTICE', status: 'PENDING',
          payloadJson: { path: ['orderId'], equals: String(splitOrder.row.id) },
        },
      });
      expect(pendingPartialNotices).toHaveLength(0);
      // Even if a stale partial notice is manually processed by OutboxWorker after PAID, it must NOT send a Telegram message
      const staleJob = await prisma.jobOutbox.create({
        data: {
          botId, jobType: 'PAYMENT_NOTICE', nextRunAt: new Date(0),
          payloadJson: { botUserId: String(splitOrder.row.botUserId), kind: 'PARTIAL', orderId: String(splitOrder.row.id), text: 'thiếu 9,000đ' },
        },
      });
      const receiptsBeforeStale = receipts.length;
      await processJob(staleJob);
      expect(receipts).toHaveLength(receiptsBeforeStale);
      expect((await prisma.jobOutbox.findUniqueOrThrow({ where: { id: staleJob.id } })).status).toBe('DONE');

      // 2. Telegram-created order viewed on Web Shop remains visible with PAID/DELIVERED status after payment
      const webBuyer = 80770602;
      await prisma.product.update({
        where: { id: item.id }, data: { settingsJson: { deliveryPrompt: 'Email nhận hàng' } },
      });
      await tap(webBuyer, `buy:${item.id}:1:qr`);
      const tgOrder = await prisma.order.findFirstOrThrow({
        where: { botId, productId: item.id, botUser: { telegramUserId: webBuyer } },
      });
      const sessionRes = await request(`shop/${botId}/session`, 'POST');
      expect(sessionRes.status).toBe(201);
      await telegramStart(webBuyer, sessionRes.body.telegramUrl);
      const beforePay = await request(`shop/${botId}/checkout`, 'GET', undefined, sessionRes.body.token);
      expect(beforePay.body.order).toMatchObject({ orderCode: tgOrder.orderCode, status: 'PENDING_PAYMENT' });

      // Another QR must not replace the displayed invoice or consume its delivery form.
      await tap(webBuyer, `buy:${item.id}:1:qr`);
      const nextInvoice = await prisma.order.findFirstOrThrow({
        where: { botId, productId: item.id, botUserId: tgOrder.botUserId, id: { gt: tgOrder.id } },
      });
      const path = `shop/${botId}/checkout`;
      const token = sessionRes.body.token;
      expect((await request(path, 'GET', undefined, token)).body.order.orderCode).toBe(tgOrder.orderCode);
      expect((await request(path + '?currentOnly=1', 'GET', undefined, token)).body.order).toBeNull();
      const answer = 'buyer@example.org';
      await prisma.notificationRecipient.update({ where: { id: recipient.id }, data: { includeFormAnswer: true } });
      const sendAnswer = (orderCode?: string) => request(path + '/delivery-answer', 'POST', { orderCode, answer }, token);
      expect((await sendAnswer()).status).toBe(400);
      expect((await sendAnswer(nextInvoice.orderCode)).status).toBe(409);
      expect((await sendAnswer(splitOrder.row.orderCode)).status).toBe(409);
      expect((await sendAnswer(tgOrder.orderCode)).status).toBe(201);
      expect((await sendAnswer(tgOrder.orderCode)).status).toBe(409);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: tgOrder.id } })).deliveryAnswer).toBe(answer);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: nextInvoice.id } })).deliveryAnswer).toBeNull();
      const formJobs = await prisma.jobOutbox.findMany({ where: {
        botId, jobType: 'SHOP_NOTICE', payloadJson: { path: ['formOrderId'], equals: String(tgOrder.id) },
      } });
      expect(formJobs).toHaveLength(1);
      expect(formJobs[0].payloadJson).toMatchObject({ includeAnswer: true, topic: 'forms' });
      await prisma.notificationRecipient.update({ where: { id: recipient.id }, data: { includeFormAnswer: false } });
      await processJob(formJobs[0]);
      expect(receipts.at(-1)?.text).toContain('✅ <b>Khách đã gửi đủ thông tin</b>\nĐơn <b>#' + tgOrder.orderCode + '</b>');
      expect(receipts.at(-1)?.text).not.toContain(answer);

      expect((await sepay(ref + '63', 15000, tgOrder.orderCode)).status).toBe(200);
      const afterPay = await request(`shop/${botId}/checkout`, 'GET', undefined, sessionRes.body.token);
      expect(afterPay.body.order).toMatchObject({ orderCode: tgOrder.orderCode, status: 'PAID', paidVnd: 15000, qrUrl: null });
      await deliver(tgOrder.id);
      const afterDeliver = await request(`shop/${botId}/checkout`, 'GET', undefined, sessionRes.body.token);
      expect(afterDeliver.body.order).toMatchObject({ orderCode: tgOrder.orderCode, status: 'DELIVERED' });
      await orders.cancelOrder(nextInvoice.id);
      await prisma.product.update({ where: { id: item.id }, data: { settingsJson: {} } });

      // 3. ACB sync HTTP failure alerts admin once (cooldown prevents spam) and resets after recovery
      const alertAccount = accountNumber + '7';
      const thueRes = await request(`admin/payments/channels?bot_id=${botId}`, 'POST', {
        provider: 'THUEAPIBANK', bankBin: '970416', bankCode: 'ACB', accountHolder: 'SHOP TEST',
        accountNumber: alertAccount, memoPrefix: 'NT',
      }, adminToken);
      expect(thueRes.status).toBe(201);
      const alertChannelId = Number(thueRes.body.id);
      vi.stubEnv('THUEAPIBANK_CHANNEL_ID', String(alertChannelId));
      vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', '');
      vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'local-test-token-alert-acb');
      expect((await request(`admin/payments/channels/${alertChannelId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);

      const countSyncNotices = () => prisma.jobOutbox.count({
        where: {
          botId, jobType: 'SHOP_NOTICE',
          payloadJson: { path: ['recipientId'], equals: String(recipient.id) },
        },
      });
      const noticesBefore = await countSyncNotices();
      const httpFailSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('err', { status: 502 }));
      try {
        await payments.pollThueApiBankAcb();
        await payments.pollThueApiBankAcb();
      } finally {
        httpFailSpy.mockRestore();
      }
      expect(await countSyncNotices()).toBe(noticesBefore + 1);
      const latestAlert = await prisma.jobOutbox.findFirstOrThrow({
        where: { botId, jobType: 'SHOP_NOTICE', payloadJson: { path: ['recipientId'], equals: String(recipient.id) } },
        orderBy: { id: 'desc' },
      });
      expect((latestAlert.payloadJson as { text: string }).text).toContain('HTTP 502');
      expect((latestAlert.payloadJson as { text: string }).text).not.toContain('local-test-token-alert-acb');

      // Recovery resets cooldown, and invalid IN rows alert admin instead of silently clearing cooldown
      const recoverSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
        status: 'success', transactions: [],
      }));
      try {
        await payments.pollThueApiBankAcb();
      } finally {
        recoverSpy.mockRestore();
      }
      const badRowSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
        status: 'success',
        transactions: [{ type: 'IN', transactionID: 'BAD', amount: 'not-a-number', description: 'broken', transactionDate: 'invalid' }],
      }));
      try {
        await payments.pollThueApiBankAcb();
      } finally {
        badRowSpy.mockRestore();
      }
      expect(await countSyncNotices()).toBe(noticesBefore + 2);
      const parseAlert = await prisma.jobOutbox.findFirstOrThrow({
        where: { botId, jobType: 'SHOP_NOTICE', payloadJson: { path: ['recipientId'], equals: String(recipient.id) } },
        orderBy: { id: 'desc' },
      });
      expect((parseAlert.payloadJson as { text: string }).text).toContain('không hợp lệ');

      // 3b. VietQR order deliveryPrompt reply on Telegram is captured properly
      const formItem = await prisma.product.create({ data: {
        botId, name: 'Gói cần email', priceVnd: 15000n, stockMode: 'INFINITE',
        infiniteContentEncrypted: crypto.encrypt('form-key'),
        settingsJson: { deliveryPrompt: 'Nhập email nhận hàng' },
      } });
      await tap(80770604, `buy:${formItem.id}:1:qr`);
      const formOrder = await prisma.order.findFirstOrThrow({
        where: { botId, productId: formItem.id, botUser: { telegramUserId: 80770604 } },
      });
      await bot.handleUpdate({
        update_id: ++seq,
        message: {
          message_id: seq, date: Math.floor(Date.now() / 1000), text: 'buyer@example.com',
          from: { id: 80770604, first_name: 'Guest', is_bot: false },
          chat: { id: 80770604, first_name: 'Guest', type: 'private' },
          reply_to_message: {
            message_id: seq - 1, date: Math.floor(Date.now() / 1000),
            from: { id: 123, first_name: 'Shop test', is_bot: true },
            chat: { id: 80770604, first_name: 'Guest', type: 'private' },
            text: `Thông tin nhận hàng ${formOrder.orderCode}\nNhập email nhận hàng`,
          },
        },
      } as Update);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: formOrder.id } })).deliveryAnswer).toBe('buyer@example.com');
      await prisma.product.update({ where: { id: formItem.id }, data: { isActive: false } });

      // 4. Missing ThueApiBank token in .env blocks VietQR checkout in Telegram (no MANUAL_DEV fallback!)
      vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', '');
      vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', '');
      const missingTokenBuyer = 80770603;
      const alertsBefore = alerts.length;
      const ordersBefore = await prisma.order.count({ where: { botId, botUser: { telegramUserId: missingTokenBuyer } } });
      await tap(missingTokenBuyer, `buy:${item.id}:1:qr`);
      expect(await prisma.order.count({ where: { botId, botUser: { telegramUserId: missingTokenBuyer } } })).toBe(ordersBefore);
      expect(alerts.length).toBeGreaterThan(alertsBefore);
      expect(alerts.at(-1)?.text).toContain('tạm gián đoạn');

      // 5. Over-cost supplier purchase saves returned valid items so admin can approve & deliver without buying again
      const supplier = await prisma.supplierConnection.create({ data: {
        botId, name: 'OverCost Shop', endpoint: 'https://nastele.online/api/partner', walletId: 'nastele', apiKeyEncrypted: crypto.encrypt('fake-key'),
      } });
      const supProduct = await prisma.product.create({ data: {
        botId, name: 'Hàng nguồn vượt giá vốn', priceVnd: 15000n, stockMode: 'SUPPLIER_API',
        supplierId: supplier.id, supplierSku: '55', supplierMaxCostVnd: 2000n, supplierMinMinutes: 0,
      } });
      const tgUser = await prisma.botUser.findUniqueOrThrow({ where: { botId_telegramUserId: { botId, telegramUserId: splitBuyer } } });
      const overCostOrder = await prisma.order.create({ data: {
        botId, botUserId: tgUser.id, productId: supProduct.id, orderCode: 'NTOVC' + ref.slice(-8),
        paymentChannelId: channelId,
        allocations: { create: { allocatedVnd: 15000n, transaction: { create: {
          botId, channelId, provider: 'SEPAY', providerTxId: randomUUID(), matchStatus: 'MATCHED',
          amountVnd: 15000n, occurredAt: new Date(), transferContent: 'QA', rawPayloadJson: {},
        } } } },
        productSnapshotJson: { name: supProduct.name, priceVnd: 15000, stockMode: 'SUPPLIER_API' },
        quantity: 1, unitPriceVnd: 15000n, totalVnd: 15000n, status: 'PAID', paidAt: new Date(),
        supplierPurchase: { create: {
          supplierId: supplier.id, sku: '55', minMinutes: 0, maxCostVnd: 2000n, status: 'QUEUED',
        } },
      } });
      const supJob = await prisma.jobOutbox.create({
        data: { botId, jobType: 'SUPPLIER_PURCHASE', nextRunAt: new Date(0), payloadJson: { orderId: String(overCostOrder.id) } },
      });
      let nasteleOrderCalls = 0;
      const realFetch = globalThis.fetch;
      const nasteleSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        if (!url.startsWith('https://nastele.online/api/partner')) return realFetch(input, init);
        if (url.endsWith('/balance')) return Response.json({ success: true, data: { balance: 50000, currency: 'VND' } });
        if (url.endsWith('/products/55')) return Response.json({ success: true, data: { id: 55, price: 2000, stock: 5 } });
        if (url.endsWith('/orders')) {
          nasteleOrderCalls++;
          return Response.json({
            success: true,
            data: { orderId: 7788, totalAmount: 2500, items: [{ quantity: 1, accounts: ['overcost-item|secret'] }] },
          });
        }
        return new Response(null, { status: 404 });
      });
      try {
        await fulfillment['process'](supJob);
      } finally {
        nasteleSpy.mockRestore();
      }
      expect(nasteleOrderCalls).toBe(1);
      const savedPurchase = await prisma.supplierPurchase.findUniqueOrThrow({ where: { orderId: overCostOrder.id } });
      expect(savedPurchase).toMatchObject({ status: 'REVIEW', upstreamOrderId: '7788', costVnd: 2500n });
      expect(savedPurchase.issue).toContain('Giá vốn');
      // Items were preserved in DB instead of discarded!
      expect(await prisma.productAccount.count({ where: { orderId: overCostOrder.id, status: 'SOLD' } })).toBe(1);
      // Admin can approve & deliver without buying again from upstream
      const approveRes = await request(`admin/orders/${overCostOrder.id}/retry-supplier`, 'POST', undefined, adminToken);
      expect(approveRes.status).toBe(201);
      expect(await prisma.jobOutbox.count({
        where: { botId, jobType: 'DELIVER_SUPPLIER_ORDER', status: 'PENDING', payloadJson: { path: ['orderId'], equals: String(overCostOrder.id) } },
      })).toBe(1);
      expect(await prisma.jobOutbox.count({
        where: { botId, jobType: 'SUPPLIER_PURCHASE', status: 'PENDING', payloadJson: { path: ['orderId'], equals: String(overCostOrder.id) } },
      })).toBe(0);
      const deliverSupJob = await prisma.jobOutbox.findFirstOrThrow({
        where: { botId, jobType: 'DELIVER_SUPPLIER_ORDER', status: 'PENDING', payloadJson: { path: ['orderId'], equals: String(overCostOrder.id) } },
      });
      await processJob(deliverSupJob);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: overCostOrder.id } })).status).toBe('DELIVERED');
      expect(receipts.at(-1)?.text).toContain('overcost-item|secret');

      await prisma.product.update({ where: { id: supProduct.id }, data: { isActive: false } });
    } finally {
      expect((await request(`admin/payments/channels/${channelId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
      await prisma.notificationRecipient.deleteMany({ where: { id: recipient.id } });
      await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
    }
  });

  it.each(['BANK', 'SEPAY'])('P0-01 holds a second report without a comparable reference, %s first', async first => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: {
      botId, name: 'Đối soát P0', priceVnd: 15000n,
      stockMode: 'INFINITE', infiniteContentEncrypted: crypto.encrypt('test-content'),
    } });
    const bank = await prisma.paymentChannel.findFirst({ where: { botId, provider: 'BANK', accountNumber } })
      ?? await prisma.paymentChannel.create({ data: {
        botId, provider: 'BANK', accountNumber, bankBin: '970436', bankCode: 'Vietcombank', accountHolder: 'SHOP TEST',
      } });
    const { row } = await purchase(first === 'BANK' ? 80772101 : 80772102, 1, item.id);
    const bankReport = () => request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(bank.id), amountVnd: '7500', reference: 'FT-' + row.id,
      content: row.orderCode, occurredAt: new Date().toISOString(),
    }, adminToken);
    const id = String(Date.now()) + String(row.id);
    const sepayReport = () => sepay(id, 7500, 'VCB ' + row.orderCode + ' CK', {
      referenceCode: first === 'BANK' ? '-' : 'UNKNOWN',
    });
    const responses = first === 'BANK' ? [await bankReport(), await sepayReport()] : [await sepayReport(), await bankReport()];
    expect(responses.map(result => result.status).sort()).toEqual([200, 201]);
    await sepayReport();
    const allocated = () => prisma.paymentAllocation.findMany({ where: { orderId: row.id } });
    const jobs = () => prisma.jobOutbox.count({ where: {
      botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(row.id) },
    } });
    expect((await allocated()).map(a => a.allocatedVnd)).toEqual([7500n]);
    expect(await jobs()).toBe(0);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('PENDING_PAYMENT');
    const pending = await request(`admin/payments?bot_id=${botId}&review=true&search=${row.orderCode}`, 'GET', undefined, adminToken);
    expect(pending.body.transactions).toHaveLength(1);
    const [held] = pending.body.transactions;
    expect(held).toMatchObject({ matchStatus: 'REVIEW', allocations: [], amountVnd: 7500 });
    expect(held.review.candidates[0].provider).toBe(first);
    expect(held.rawPayloadJson).toBeUndefined();
    const base = `admin/payments/transactions/${held.id}`;
    expect((await request(`${base}/match?bot_id=${botId}`, 'POST', {
      orderCode: row.orderCode, reason: 'Không bỏ qua đối soát',
    }, adminToken)).status).toBe(409);
    const resolve = () => request(`${base}/review?bot_id=${botId}`, 'POST', {
      decision: first === 'BANK' ? 'INDEPENDENT' : 'DUPLICATE', reason: 'Đã đối chiếu chứng từ ngân hàng thử nghiệm',
    }, adminToken);
    expect((await Promise.all([resolve(), resolve()])).map(res => res.status).sort()).toEqual([201, 409]);
    await sepayReport();
    expect(await jobs()).toBe(first === 'BANK' ? 1 : 0);
    expect(await allocated()).toHaveLength(first === 'BANK' ? 2 : 1);
    expect(await prisma.auditLog.count({ where: { botId, action: 'BANK_TRANSFER_REVIEW', targetId: String(held.id) } })).toBe(1);
    expect((await request(`${base}/match?bot_id=${botId}`, 'POST', {
      orderCode: row.orderCode, reason: 'Không thể ghép lại',
    }, adminToken)).status).toBe(409);
  });
});
