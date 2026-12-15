import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { config } from 'dotenv';
import type { Update } from 'grammy/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

config({ path: resolve(__dirname, '../../../../.env') });
const loadApi = createRequire(resolve(__dirname, '../../dist/src/app.module.js'));

describe('VietQR web checkout with SePay', () => {
  const prisma = new PrismaClient();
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
  let sendMessageErrorForChat: { chatId: number; error: { ok: false; error_code: number; description: string } } | null = null;
  let bot: import('grammy').Bot;
  let orders: import('../modules/orders/orders.service').OrdersService;
  let deliver: (id: bigint) => Promise<void>;

  async function request(path: string, method = 'GET', body?: unknown, token?: string) {
    const response = await fetch(`${baseUrl}/api/${path}`, {
      method, headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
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
    bot = createShopBot(botId, '123:fake', { prisma: app.get(PrismaService), crypto, ordersService: orders, ticketsService: app.get(TicketsService) });
    bot.botInfo = { id: 123, username: 'payment_test_bot', first_name: 'Shop test', is_bot: true } as typeof bot.botInfo;
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === 'answerCallbackQuery' && expireCallback) {
        return { ok: false, error_code: 400, description: 'Bad Request: query is too old and response timeout expired or query ID is invalid' };
      }
      if (method === 'getChatMember') return { ok: true, result: { status: 'member' } as never };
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
      }
      if (method === 'editMessageText') edits.push(payload as typeof edits[number]);
      if (method === 'sendPhoto') photos.push(payload as typeof photos[number]);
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
      await prisma.productAccount.deleteMany({ where: { botId } });
      await prisma.order.deleteMany({ where: { botId } });
      await prisma.product.deleteMany({ where: { botId } });
      await prisma.auditLog.deleteMany({ where: { botId } });
      await prisma.bot.delete({ where: { id: botId } });
    }
    await prisma.adminUser.deleteMany({ where: { username } });
    await prisma.$disconnect();
  });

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

  async function purchase(id: number, qty: number, itemId = productId, transferNote = '') {
    const session = await request(`shop/${botId}/session`, 'POST');
    expect(session.status).toBe(201);
    const { token, telegramUrl } = session.body;
    const path = `shop/${botId}/checkout`;
    const selection = { productId: String(itemId), quantity: qty };
    expect((await request(path, 'POST', selection, token)).status).toBe(409);
    await telegramStart(id, telegramUrl);
    await telegramStart(id + 100, telegramUrl);
    expect((await request(path, 'GET', undefined, token)).body.buyer.name).toBe('@buyer_' + id);
    const responses = await Promise.all([request(path, 'POST', selection, token), request(path, 'POST', selection, token)]);
    for (const res of responses) expect(res.status).toBe(201);
    const data = responses[0].body;
    expect(data.orderCode).toBe(responses[1].body.orderCode);
    expect(new URL(data.qrUrl).searchParams.get('amount')).toBe(String(15000 * qty));
    expect(new URL(data.qrUrl).searchParams.get('des')).toBe([data.orderCode, transferNote].filter(Boolean).join(' '));
    const row = await prisma.order.findUniqueOrThrow({ where: { orderCode: data.orderCode } });
    return { row, token, path };
  }

  async function sepay(id: string, amount: number, content: string, options: {
    invalid?: boolean; wrongAccount?: boolean; oldSignature?: boolean; out?: boolean; referenceCode?: string | number;
  } = {}) {
    const transactionDate = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    const raw = JSON.stringify({
      id, gateway: 'Vietcombank', accountNumber: options.wrongAccount ? '000000' : accountNumber, transactionDate,
      content, transferType: options.out ? 'out' : 'in', transferAmount: amount,
      ...(options.referenceCode !== undefined ? { referenceCode: options.referenceCode } : {}),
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

  async function tap(id: number, data: string, photoMessageId?: number) {
    const from = { id, first_name: 'Guest', is_bot: false };
    const previous = edits.length;
    await bot.handleUpdate({
      update_id: ++seq,
      callback_query: {
        id: String(seq), from, data, chat_instance: 'test',
        message: {
          message_id: photoMessageId ?? seq, date: 1, chat: { ...from, type: 'private' },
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
    expect(methodBtns.map(b => b.callback_data)).toContain(`buy:${productId}:1:qr`);
    expect(methodBtns.map(b => b.callback_data)).toContain(`buy:${productId}:1:bal`);

    const invoice = await tap(buyer, `buy:${productId}:1:qr`);
    const order = await prisma.order.findFirstOrThrow({ where: { botId, botUser: { telegramUserId: buyer } } });
    expect(order).toMatchObject({ paymentChannelId: channelId, quantity: 1, totalVnd: 15000n, status: 'PENDING_PAYMENT' });
    expect(invoice?.text).toContain('15,000');
    expect(invoice?.text).toContain(order.orderCode);
    expect(invoice?.text).toContain('Thanh toán QR Code');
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
    expect(Date.parse(partial.reservedUntil) - row.reservedUntil!.getTime()).toBe(5 * 60_000);
    expect((await tap(80770001, `ord:qr:${row.id}`))?.text).toContain('10,000');
    for (const res of await Promise.all(Array.from({ length: 5 }, () => sepay(reference + '4', 12000, row.orderCode)))) {
      expect(res).toEqual({ status: 200, body: { success: true } });
    }
    expect((await sepay(reference + '5', 30000, row.orderCode)).status).toBe(200);
    expect((await request(path, 'GET', undefined, token)).body.order).toMatchObject({ status: 'PAID', paidVnd: 30000, qrUrl: null });
    expect(await prisma.productAccount.count({ where: { orderId: row.id, status: 'SOLD' } })).toBe(2);
    expect(await prisma.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER' } })).toBe(1);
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

  it('removes the Telegram QR once an order expires or is paid', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: { botId, name: 'Gói QR', priceVnd: 15000n } });
    await prisma.productAccount.createMany({ data: ['qr-1', 'qr-2'].map(name => ({
      botId, productId: item.id, searchHint: name, credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
    })) });
    const checkout = async (buyer: number) => {
      await tap(buyer, `buy:${item.id}:1`);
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
    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
  });

  it('supports manual quantity input, wallet balance payment, and Binance USDT checkout', async () => {
    const crypto = app.get(loadApi('./common/crypto/crypto.service').CryptoService);
    const item = await prisma.product.create({ data: { botId, name: 'Gói Đa Phương Thức', priceVnd: 25000n } });
    await prisma.productAccount.createMany({ data: ['multi-1', 'multi-2', 'multi-3'].map(name => ({
      botId, productId: item.id, searchHint: name, credentialEncrypted: crypto.encrypt(name), credentialHash: crypto.hashCredential(name),
    })) });

    // Enable Binance USDT in payment settings
    const settingsRes = await request(`admin/payments/settings?bot_id=${botId}`, 'PATCH', {
      walletEnabled: true,
      binanceEnabled: true,
      usdtRateVnd: 25000,
      binancePayId: '99887766',
      binanceAccountName: 'SHOP_USDT',
      binanceWalletAddress: 'TTestWallet123',
      binanceNetwork: 'TRC20',
    }, adminToken);
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body).toMatchObject({ walletEnabled: true, binanceEnabled: true, binancePayId: '99887766' });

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
    expect(pickerButtons.map(b => b.callback_data)).toContain(`buy:${item.id}:2:bal`);
    expect(pickerButtons.map(b => b.callback_data)).toContain(`buy:${item.id}:2:qr`);
    expect(pickerButtons.map(b => b.callback_data)).toContain(`buy:${item.id}:2:binance`);

    // Insufficient balance rejected
    await tap(buyer, `buy:${item.id}:1:bal`);
    expect(alerts.at(-1)?.text).toContain('Số dư tài khoản không đủ');

    // Top up balance and pay atomically
    await prisma.botUser.update({
      where: { botId_telegramUserId: { botId, telegramUserId: buyer } },
      data: { pointsBalance: 40000n },
    });
    const paidByBal = await tap(buyer, `buy:${item.id}:1:bal`);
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

    // Binance USDT checkout creates pending order with USDT amount & Binance Pay ID
    const binanceView = await tap(buyer, `buy:${item.id}:1:binance`);
    expect(binanceView?.text).toContain('Thanh toán Binance (USDT)');
    expect(binanceView?.text).toContain('1.00');
    expect(binanceView?.text).toContain('99887766');
    expect(binanceView?.text).toContain('TTestWallet123');
    const binanceOrder = await prisma.order.findFirstOrThrow({
      where: { botId, productId: item.id, paymentMethod: 'MANUAL_DEV' },
    });
    expect(binanceOrder.status).toBe('PENDING_PAYMENT');
    // Admin confirms Binance order manually and delivers
    const confirm = await request(`admin/orders/${binanceOrder.id}/confirm-manual`, 'POST', { note: 'Đã nhận 1 USDT' }, adminToken);
    expect(confirm.status).toBe(201);
    await deliver(binanceOrder.id);
    expect(receipts.at(-1)?.text).toContain('Thanh toán thành công!');

    await prisma.product.update({ where: { id: item.id }, data: { isActive: false } });
    await request(`admin/payments/settings?bot_id=${botId}`, 'PATCH', { binanceEnabled: false }, adminToken);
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
  });

  it('prevents double-counting the same bank transfer across BANK, THUEAPIBANK, and SEPAY channels', async () => {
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

    // 5. Cross-provider dedupe between SEPAY (referenceCode) and BANK on the same Vietcombank account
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

    // 6. Placeholder referenceCode ('-') on two distinct SePay transfers must NOT block the second valid transfer
    expect((await sepay(ref + '93', 15000, 'placeholder-1', { referenceCode: '-' })).status).toBe(200);
    expect((await sepay(ref + '94', 15000, 'placeholder-2', { referenceCode: '-' })).status).toBe(200);
    expect(await prisma.paymentTransaction.count({
      where: { provider: 'SEPAY', providerTxId: { in: [ref + '93', ref + '94'] } },
    })).toBe(2);

    // 7. Numeric JSON referenceCode still dedupes across BANK and SEPAY
    const numBankRef = Number(ref.slice(-9));
    expect((await request(`admin/payments/transactions/bank?bot_id=${botId}`, 'POST', {
      channelId: String(vcbBankId), reference: String(numBankRef), amountVnd: '15000',
      content: 'num-ref-bank', occurredAt: new Date().toISOString(),
    }, adminToken)).status).toBe(201);
    expect((await sepay(ref + '95', 15000, 'num-ref-bank', { referenceCode: numBankRef })).status).toBe(200);
    expect(await prisma.paymentTransaction.findUnique({
      where: { provider_providerTxId: { provider: 'SEPAY', providerTxId: ref + '95' } },
    })).toBeNull();

    // Restore primary SePay channel as active for any subsequent tests
    expect((await request(`admin/payments/channels/${channelId}?bot_id=${botId}`, 'PATCH', { status: 'active' }, adminToken)).status).toBe(200);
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
      await tap(webBuyer, `buy:${item.id}:1:qr`);
      const tgOrder = await prisma.order.findFirstOrThrow({
        where: { botId, productId: item.id, botUser: { telegramUserId: webBuyer } },
      });
      const sessionRes = await request(`shop/${botId}/session`, 'POST');
      expect(sessionRes.status).toBe(201);
      await telegramStart(webBuyer, sessionRes.body.telegramUrl);
      const beforePay = await request(`shop/${botId}/checkout`, 'GET', undefined, sessionRes.body.token);
      expect(beforePay.body.order).toMatchObject({ orderCode: tgOrder.orderCode, status: 'PENDING_PAYMENT' });

      expect((await sepay(ref + '63', 15000, tgOrder.orderCode)).status).toBe(200);
      const afterPay = await request(`shop/${botId}/checkout`, 'GET', undefined, sessionRes.body.token);
      expect(afterPay.body.order).toMatchObject({ orderCode: tgOrder.orderCode, status: 'PAID', paidVnd: 15000, qrUrl: null });
      await deliver(tgOrder.id);
      const afterDeliver = await request(`shop/${botId}/checkout`, 'GET', undefined, sessionRes.body.token);
      expect(afterDeliver.body.order).toMatchObject({ orderCode: tgOrder.orderCode, status: 'DELIVERED' });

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
});
