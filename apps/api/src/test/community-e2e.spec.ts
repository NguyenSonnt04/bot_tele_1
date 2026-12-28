import { defaultProductSettings, readProductSettings } from '@bot/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../common/prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { AuditService } from '../common/audit/audit.service';
import { OrdersService } from '../modules/orders/orders.service';
import { TicketsService } from '../modules/tickets/tickets.service';
import { PartnerService } from '../modules/partners/partner.service';
import { ProductsService } from '../modules/products/products.service';
import { AccountsService } from '../modules/accounts/accounts.service';
import { createShopBot } from '../modules/telegram/telegram.builder';
import { TelegramManagerService } from '../modules/telegram/telegram-manager.service';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import { productNoticeJobs } from '../modules/telegram/community';
import { dueProductNoticeIds } from '../modules/telegram/product-notice-queue';
import { CommunityController } from '../modules/bots/community.controller';
import { RecipientsController } from '../modules/bots/recipients.controller';
import { BotsService } from '../modules/bots/bots.service';
import { queueShopNotice } from '../modules/telegram/shop-notices';

describe('Channel onboarding and referral rewards', () => {
  const prisma = new PrismaService();
  const crypto = new CryptoService(new ConfigService());
  const audit = new AuditService(prisma);
  const products = new ProductsService(prisma, crypto, audit);
  const imports = new AccountsService(prisma, crypto, audit, products);
  let failNextDeliveryTo: number | undefined;
  let legacyInviteCode: string;
  const members = new Set<number>();
  const calls: { chat_id?: string | number; message_thread_id?: number; text?: string; reply_markup?: unknown }[] = [];
  let botId: bigint, productId: bigint, adminId: bigint, inviterId: bigint;
  const orders = new OrdersService(prisma, crypto, audit, new ConfigService());
  const tickets = new TicketsService(prisma, crypto);
  const partnerService = new PartnerService(prisma, crypto, audit);
  let bots: BotsService;
  let recipients: RecipientsController;
  let bot: Bot, worker: OutboxWorker, controller: CommunityController, seq = 0;

  beforeAll(async () => {
    adminId = (await prisma.adminUser.findFirstOrThrow({ where: { isSuperAdmin: true, isActive: true } })).id;
    const row = await prisma.bot.create({ data: {
      name: 'Community test', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
      channelChat: '@shop_test', channelUrl: 'https://t.me/shop_test', requireMembership: true, postRestocks: true, postReferrals: true,
    } });
    botId = row.id;
    productId = (await prisma.product.create({ data: { botId, priceVnd: 1000, name: 'Muse test', warrantyHours: 24 } })).id;
    await prisma.bot.update({ where: { id: botId }, data: { enableReferrals: true, inviterProductId: productId, newcomerProductId: productId } });
    inviterId = (await prisma.botUser.create({ data: { botId, telegramUserId: 1234154 } })).id;
    bot = createShopBot(botId, '123:fake', { prisma, crypto, ordersService: orders, ticketsService: tickets, partnerService });
    bot.botInfo = { id: 123, username: 'test_bot', first_name: 'Test', is_bot: true } as Bot['botInfo'];
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === 'getChatMember') return { ok: true, result: { status: members.has(Number((payload as { user_id: number }).user_id)) ? 'member' : 'left' } as never };
      if (method === 'getChat') {
        const target = String((payload as { chat_id: string }).chat_id);
        if (target === '-1000000098765' || target === '@test_forum') return { ok: true, result: { type: 'supergroup', title: 'Forum', id: -1000000098765, is_forum: true } as never };
        if (['81601', '81602'].includes(target)) return { ok: true, result: { type: 'private', first_name: 'Shop owner', id: Number(target) } as never };
        return { ok: true, result: { type: 'channel', title: 'Shop Test', id: -10012345 } as never };
      }
      if (method === 'sendMessage' && failNextDeliveryTo === (payload as { chat_id: number }).chat_id) {
        failNextDeliveryTo = undefined;
        throw new Error('Simulated temporary delivery failure');
      }
      calls.push(payload as typeof calls[number]);
      if (method === 'sendMessage') return { ok: true, result: { message_id: 35, chat: { id: -10012345 } } as never };
      return { ok: true, result: true as never };
    });
    const manager = new TelegramManagerService(prisma, crypto, orders, tickets, partnerService);
    bots = new BotsService(prisma, crypto, audit, manager);
    manager.getOrCreateBot = async () => bot;
    worker = new OutboxWorker(prisma, crypto, manager);
    controller = new CommunityController(prisma, manager);
    recipients = new RecipientsController(prisma, manager);
  });

  async function send(id: number, text: string, groupId?: number) {
    const from = { id, first_name: 'Guest', is_bot: false };
    const chat = groupId === undefined ? { type: 'private', id } : { type: 'supergroup', id: groupId, title: 'Test group' };
    const message = { chat, from, message_id: ++seq, date: 1, text, entities: [{ type: 'bot_command', offset: 0, length: 6 }] };
    const update = text.startsWith('/start') ? { message } : { callback_query: { from, message, id: String(seq), chat_instance: 'test', data: text } };
    await bot.handleUpdate({ update_id: seq, ...update } as Update);
  }

  async function runJobs(type: string) {
    const where = { botId, jobType: type, status: 'PENDING' as const };
    // Simulate waiting for referral and delivery retries, never reschedule product notices.
    if (type === 'ALLOCATE_REFERRAL' || type === 'DELIVER_ORDER') {
      await prisma.jobOutbox.updateMany({ where, data: { nextRunAt: new Date(0) } });
    }
    // Allow for sub-tick differences between Prisma and the JS wall clock on Windows.
    await new Promise(resolve => setTimeout(resolve, 15));
    const now = new Date();
    const jobs = await prisma.jobOutbox.findMany({ where: {
      ...where, nextRunAt: { lte: now },
      ...(productNoticeJobs.includes(type) && { id: { in: await dueProductNoticeIds(prisma, now, 1000, botId) } }),
    } });
    for (const j of jobs) await worker['processOne'](j);
    return jobs.length;
  }

  it('requires membership, attributes only the first invitation, and announces only after both deliveries', async () => {
    const id = 5678880;
    members.add(1234154);
    legacyInviteCode = 'aB' + (botId % 10000n).toString().padStart(4, '0');
    await prisma.botUser.update({ where: { id: inviterId }, data: { shortInviteCode: legacyInviteCode } });
    await send(1234154, '/start invite');
    const { shortInviteCode: inviteCode } = await prisma.botUser.findUniqueOrThrow({ where: { id: inviterId } });
    expect(inviteCode).toMatch(/^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{6}$/);
    expect(inviteCode).toBe(legacyInviteCode.toUpperCase());
    for (let i = 0; i < 2; i++) {
      await send(1234154, '/start invite');
      expect(calls.at(-1)?.text).toContain('?start=ref_' + inviteCode);
    }
    await send(id, '/start ref_' + inviteCode);
    expect(JSON.stringify(calls.at(-1)?.reply_markup)).toContain('channel:check');
    await send(id, 'channel:begin');
    expect(await runJobs('ALLOCATE_REFERRAL')).toBe(0);
    members.add(id);
    await send(id, 'channel:check');
    expect(calls.some(c => c.chat_id === id && c.text?.includes('Bạn đã tham gia kênh'))).toBe(true);
    expect(await prisma.jobOutbox.count({ where: { botId, jobType: 'ALLOCATE_REFERRAL', status: 'PENDING' } })).toBe(1);
    await Promise.all([send(id, 'channel:begin'), send(id, '/start ref_' + inviterId)]);
    await imports.addBulk(productId, { rawText: 'test-A\ntest-B' }, adminId);
    expect(await runJobs('ALLOCATE_REFERRAL')).toBe(1);
    expect(await prisma.order.count({ where: { botId } })).toBe(0);
    expect(await prisma.productAccount.count({ where: { botId, status: 'AVAILABLE' } })).toBe(2);
    await imports.addSingle(productId, { credential: 'test-C' }, adminId);
    expect(await runJobs('ALLOCATE_REFERRAL')).toBe(1);
    expect(await runJobs('CHANNEL_REFERRAL')).toBe(0);
    const orders = () => prisma.order.findMany({ where: { botId }, orderBy: { orderCode: 'asc' } });
    const allocations = await orders();
    expect(allocations).toHaveLength(2);
    for (const order of allocations) expect(order).toMatchObject({ status: 'PAID', deliveredAt: null, warrantyExpiresAt: null });

    failNextDeliveryTo = id;
    expect(await runJobs('DELIVER_ORDER')).toBe(2);
    const [sent, waiting] = await orders();
    expect(sent).toMatchObject({ status: 'DELIVERED', deliveredAt: expect.any(Date), warrantyExpiresAt: expect.any(Date) });
    expect(waiting).toMatchObject({ status: 'PAID', deliveredAt: null, warrantyExpiresAt: null });
    expect(await prisma.referral.findUnique({ where: { newcomerId: waiting.botUserId } }))
      .toMatchObject({ inviterSent: true, newcomerSent: false, status: 'DELIVERING' });
    expect(await runJobs('CHANNEL_REFERRAL')).toBe(0);
    expect(await runJobs('DELIVER_ORDER')).toBe(1);
    expect(await orders()).toMatchObject(allocations.map(order => ({ id: order.id, status: 'DELIVERED', deliveredAt: expect.any(Date) })));
    expect(await prisma.productAccount.count({ where: { botId, status: 'SOLD' } })).toBe(3);
    expect(await runJobs('CHANNEL_REFERRAL')).toBe(1);
    const post = calls.find(c => c.chat_id === '@shop_test' && c.text?.includes('lượt mời'));
    expect(post?.text).toContain('***154***');
    expect(post?.text).toContain('***880***');
    expect(post?.text).not.toContain('test-A');

    await prisma.bot.update({ where: { id: botId }, data: { requireMembership: false } });
    try {
      const beforeGroup = calls.length;
      const actions = ['orders:list', 'ord:view:' + sent.id, 'ord:txt:' + sent.id,
        'deposit:pay:qr:50000', 'deposit:usdt:UID:50000:25000', 'deposit:amount:50000'];
      for (const action of actions) {
        await send(1234154, action, -1234567);
      }
      expect(calls.slice(beforeGroup)).toHaveLength(actions.length);
      for (const call of calls.slice(beforeGroup)) {
        expect(call).toMatchObject({ show_alert: true, text: expect.stringContaining('chat riêng') });
        expect(call.chat_id).toBeUndefined();
      }
      const beforePrivate = calls.length;
      await send(1234154, 'ord:view:' + sent.id);
      await send(1234154, 'ord:txt:' + sent.id);
      expect(calls.slice(beforePrivate)).toContainEqual(expect.objectContaining({
        chat_id: 1234154, text: expect.stringContaining(sent.orderCode),
      }));
      expect(calls.slice(beforePrivate)).toContainEqual(expect.objectContaining({
        chat_id: 1234154, caption: 'Tài khoản đơn ' + sent.orderCode,
      }));
    } finally {
      await prisma.bot.update({ where: { id: botId }, data: { requireMembership: true } });
    }
    expect(JSON.stringify(post?.reply_markup)).toContain('?start=invite');
    await send(id, '/start ref_' + inviterId);
    expect(await runJobs('ALLOCATE_REFERRAL')).toBe(0);
    expect(await runJobs('CHANNEL_RESTOCK')).toBe(1);
    expect(await runJobs('CHANNEL_RESTOCK')).toBe(1);
    expect(calls.some(c => c.chat_id === '@shop_test' && c.text?.includes('Vừa nhập: +2'))).toBe(true);
  });

  it('restores a product target after joining and honors disabled features', async () => {
    const direct = 997734;
    members.add(direct);
    await send(direct, '/start');
    expect(JSON.stringify(calls.at(-1)?.reply_markup)).toContain('orders:list');
    members.delete(direct);
    for (const action of ['/start', 'menu:home', 'channel:begin']) {
      await send(direct, action);
      expect(JSON.stringify(calls.at(-1)?.reply_markup)).toContain('channel:check');
    }
    members.add(direct);
    await send(direct, '/start');
    expect(JSON.stringify(calls.at(-1)?.reply_markup)).toContain('orders:list');
    members.delete(direct);
    await send(direct, 'menu:home');
    members.add(direct);
    await send(direct, 'channel:check');
    expect(calls.some(c => c.chat_id === direct && c.text?.includes('Bạn đã tham gia kênh'))).toBe(true);
    await send(direct, '/start ref_' + inviterId);
    expect(await runJobs('ALLOCATE_REFERRAL')).toBe(0);
    expect(await prisma.referral.count({ where: { newcomer: { botId, telegramUserId: direct } } })).toBe(0);
    const id = 997733;
    await send(id, '/start product_' + productId);
    members.add(id);
    await send(id, 'channel:check');
    await send(id, 'channel:begin');
    expect(calls.some(c => c.chat_id === id && c.text?.includes('Muse test'))).toBe(true);
    await send(id, '/start invite');
    expect(calls.some(c => c.chat_id === id && c.text?.includes('?start=ref_'))).toBe(true);
    await prisma.bot.update({ where: { id: botId }, data: { enableReferrals: false, requireMembership: false, postRestocks: false } });
    await send(888777, '/start ref_' + inviterId);
    expect(await runJobs('ALLOCATE_REFERRAL')).toBe(0);
    await imports.addSingle(productId, { credential: 'test-D' }, adminId);
    expect(await runJobs('CHANNEL_RESTOCK')).toBe(0);
  });

  it('saves the four switches independently and stores reward quantities per invitation', async () => {
    const owner = { id: adminId, isSuperAdmin: true };
    const id = String(botId);
    await expect(controller.read(id, { id: adminId + 9999n, isSuperAdmin: false })).rejects.toThrow();
    await controller.channel(id, { channelChat: '@shop_test', channelUrl: '', requireMembership: true, postRestocks: false }, owner);
    const rewardSettings = {
      enableReferrals: true, postReferrals: false, inviterQuantity: 3, newcomerQuantity: 2,
      inviterProductId: String(productId), newcomerProductId: String(productId),
    };
    await controller.referrals(id, rewardSettings, owner);
    await send(889911, '/start ref_' + legacyInviteCode);
    await controller.referrals(id, { ...rewardSettings, inviterQuantity: 1 }, owner);
    members.add(889911);
    await send(889911, 'channel:check');
    await send(889911, 'channel:begin');
    const { settings, history } = await controller.read(id, owner);
    expect(settings).toMatchObject({ requireMembership: true, channelUrl: 'https://t.me/shop_test', enableReferrals: true, postReferrals: false, postRestocks: false, inviterQuantity: 1 });
    expect(history[0]).toMatchObject({ inviterQuantity: 3, newcomerQuantity: 2, status: 'WAITING_STOCK' });
  });

  it('shows stock demand, reads channel permissions and retries only failed posts', async () => {
    const admin = { id: adminId, isSuperAdmin: true };
    const id = String(botId);
    expect((await controller.waiting(id, admin)).stock).toEqual([expect.objectContaining({ required: 5, available: 1, missing: 4 })]);
    expect(await controller.checkChannel(id, { channelChat: '@shop_test' }, admin)).toMatchObject({ title: 'Shop Test', isAdmin: false, canPost: false });
    const posts = await controller.posts(id, admin);
    expect(posts).toHaveLength(3);
    expect(posts[0]).toMatchObject({ status: 'POSTED', link: 'https://t.me/c/12345/35' });
    await expect(controller.retry(id, posts[0].id, admin)).rejects.toThrow();
    await prisma.jobOutbox.update({ where: { id: BigInt(posts[0].id) }, data: { status: 'FAILED' } });
    await controller.retry(id, posts[0].id, admin);
    await expect(controller.retry(id, posts[0].id, admin)).rejects.toThrow();
    expect(await runJobs('CHANNEL_REFERRAL')).toBe(1);
  });

  it('limits inventory actions by shop, active account and role', async () => {
    const clerk = await prisma.adminUser.create({ data: { username: 'test-inventory-' + botId, passwordHash: 'unused' } });
    try {
      const account = await prisma.productAccount.findFirstOrThrow({ where: { botId, status: 'AVAILABLE' } });
      const permission = await prisma.botPermission.create({ data: { adminUserId: clerk.id, botId, role: 'INVENTORY' } });
      expect((await products.restockOptions(productId, clerk.id)).canBroadcast).toBe(false);
      await expect(products.notifyRestock(productId, clerk.id, { noticeType: 'CUSTOM', message: 'Custom' })).rejects.toMatchObject({ status: 403 });
      await expect(products.notifyRestock(productId, clerk.id, { message: 'Free text' })).rejects.toMatchObject({ status: 403 });
      expect((await imports.listForProduct(clerk.id, { productId })).product.id).toBe(productId);
      expect((await imports.reveal(account.id, clerk.id)).credential).toBe('test-D');
      await prisma.adminUser.update({ where: { id: clerk.id }, data: { isActive: false } });
      await expect(imports.reveal(account.id, clerk.id)).rejects.toMatchObject({ status: 403 });
      await prisma.adminUser.update({ where: { id: clerk.id }, data: { isActive: true } });
      await prisma.botPermission.update({ where: { id: permission.id }, data: { role: 'SUPPORT' } });
      expect((await products.list(clerk.id, { botId })).length).toBeGreaterThan(0);
      await expect(imports.reveal(account.id, clerk.id)).rejects.toMatchObject({ status: 403 });
      await prisma.botPermission.delete({ where: { id: permission.id } });
      const other = await prisma.bot.create({ data: { name: 'Other shop', isActive: false, tokenEncrypted: 'unused', webhookSecret: 'unused',
        permissions: { create: { adminUserId: clerk.id, role: 'OWNER' } } } });
      try {
        const order = await prisma.order.findFirstOrThrow({ where: { botId, botUserId: inviterId } });
        const ticket = await tickets.createCustomerTicket({ botId, botUserId: inviterId, orderId: order.id, subject: 'Test', message: 'Test' });
        for (const operation of [
          () => imports.listForProduct(clerk.id, { productId }),
          () => imports.reveal(account.id, clerk.id),
          () => imports.addSingle(productId, { credential: 'unassigned' }, clerk.id),
          () => imports.addBulk(productId, { rawText: 'unassigned' }, clerk.id),
          () => imports.updateCredential(account.id, 'unassigned', clerk.id),
          () => imports.remove(account.id, clerk.id),
          () => products.getById(productId, clerk.id),
          () => products.restockOptions(productId, clerk.id),
          () => products.notifyRestock(productId, clerk.id, { notifyChannel: true }),
          () => bots.update(botId, { name: 'Unauthorized' }, clerk.id),
          () => orders.getById(order.id, clerk.id),
          () => orders.confirmManualPayment(order.id, clerk.id),
          () => tickets.getById(ticket.id, clerk.id),
          () => tickets.swapWarrantyAccount(ticket.id, account.id, 'Test', clerk.id),
        ]) await expect(operation()).rejects.toMatchObject({ status: 403 });
        await prisma.ticket.delete({ where: { id: ticket.id } });
      } finally {
        await prisma.bot.delete({ where: { id: other.id } });
      }
    } finally {
      await prisma.adminUser.delete({ where: { id: clerk.id } });
    }
  });

  it('enforces shop ownership, unique newcomers and valid rewards in PostgreSQL', async () => {
    const other = await prisma.bot.create({ data: { name: 'Other referral shop', isActive: false, tokenEncrypted: 'unused', webhookSecret: 'unused' } });
    try {
      const foreign = await prisma.botUser.create({ data: { botId: other.id, telegramUserId: 11223 } });
      const foreignProduct = await prisma.product.create({ data: { botId: other.id, name: 'Foreign reward', priceVnd: 1000 } });
      const user = await prisma.botUser.create({ data: { botId, telegramUserId: 11224 } });
      const data = { botId, inviterId, newcomerId: user.id, inviterProductId: productId, newcomerProductId: productId,
        inviterProductName: 'Muse', newcomerProductName: 'Muse', inviterQuantity: 2, newcomerQuantity: 1 };
      for (const changed of [
        { inviterId: foreign.id }, { newcomerId: foreign.id },
        { inviterProductId: foreignProduct.id }, { newcomerProductId: foreignProduct.id },
      ]) await expect(prisma.referral.create({ data: { ...data, ...changed } })).rejects.toMatchObject({ code: 'P2003' });
      for (const changed of [{ inviterId: user.id }, { inviterQuantity: 0 }, { newcomerQuantity: 101 }])
        await expect(prisma.referral.create({ data: { ...data, ...changed } })).rejects.toThrow(/referrals_valid_reward/);
      await expect(prisma.bot.update({ where: { id: botId }, data: { inviterProductId: foreignProduct.id } })).rejects.toMatchObject({ code: 'P2003' });
      await prisma.referral.create({ data });
      await expect(prisma.referral.create({ data })).rejects.toMatchObject({ code: 'P2002' });
    } finally {
      await prisma.bot.delete({ where: { id: other.id } });
    }
  });

  it('merges concurrent settings and uses the selected welcome language', async () => {
    await Promise.all([
      bots.update(botId, { uiConfigJson: { shopName: 'Test shop', welcomeMessageEn: 'Welcome!' } }, adminId),
      bots.update(botId, { uiConfigJson: { welcomeMessage: 'Xin chào', currencyLabel: 'VND' } }, adminId),
    ]);
    members.add(1234154);
    await send(1234154, 'language:en');
    expect(calls.some(c => c.text?.startsWith('<b>Test shop</b>\n\nWelcome!') && c.text.includes('Current balance:'))).toBe(true);
    await send(1234154, 'language:vi');
    expect(calls.some(c => c.text?.startsWith('<b>Test shop</b>\n\nXin chào') && c.text.includes('Số dư hiện tại:'))).toBe(true);
  });

  it('verifies recipients, records a form once and rechecks per-recipient topics before delivery', async () => {
    const id = String(botId), admin = { id: adminId };
    await expect(recipients.add(id, admin, { address: '@shop_test' })).rejects.toMatchObject({ status: 400 });
    const first = await recipients.add(id, admin, { address: '81601', restocks: true, newOrders: true, includeFormAnswer: true });
    const second = await recipients.add(id, admin, { address: '81602', restocks: true, orders: false, forms: true });
    expect(second.includeFormAnswer).toBe(false);
    await expect(recipients.add(id, admin, { address: '81601' })).rejects.toMatchObject({ status: 409 });
    await expect(recipients.list(id, { id: -1n })).rejects.toMatchObject({ status: 403 });
    expect((await recipients.check(id, String(first.id), admin)).chatId).toBe('81601');
    expect((await recipients.test(id, String(first.id), admin)).testedAt).toBeInstanceOf(Date);
    const p = await prisma.product.create({ data: { botId, name: 'Form product', priceVnd: 2500, settingsJson: { deliveryPrompt: 'Email nhận hàng?' } } });
    await imports.addSingle(p.id, { credential: 'test-recipient-routing' }, adminId);
    const purchase = { botId, botUserId: inviterId, productId: p.id, quantity: 1, idempotencyKey: 'form-order' };
    const order = await orders.createAndReserve(purchase);
    expect((await orders.createAndReserve(purchase)).id).toBe(order.id);
    await recipients.update(id, String(first.id), admin, { restocks: false });
    expect(await runJobs('SHOP_NOTICE')).toBe(3);
    const notices = calls.filter(c => c.text?.includes('🆕 <b>Đơn hàng mới #' + order.orderCode + '</b>'));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ chat_id: '81601', parse_mode: 'HTML' });
    expect(notices[0].text).toContain('\nSản phẩm: <b>Form product</b>\nSố lượng: <b>1</b>\n💰 Tổng tiền: <b>2,500 VNĐ</b>\nThời gian: ');
    expect(notices[0].text).toContain('\nSố trường cần nhập: <b>1</b>\nĐang chờ khách gửi đủ thông tin.');
    expect(calls.some(c => c.chat_id === '81601' && c.text?.includes('Đã nhập'))).toBe(false);
    await send(1234154, 'form:' + order.id);
    const prompt = calls.at(-1)?.text;
    expect(prompt).toBe('Thông tin nhận hàng ' + order.orderCode + '\nEmail nhận hàng?');
    const chat = { type: 'private' as const, id: 1234154, first_name: 'Buyer' };
    await bot.handleUpdate({ update_id: ++seq, message: {
      chat, from: { id: chat.id, first_name: 'Buyer', is_bot: false }, message_id: seq, date: 1, text: 'test@example.com',
      reply_to_message: { chat, from: bot.botInfo, date: 1, message_id: seq - 1, text: prompt, reply_to_message: undefined },
    } } as Update);
    expect((await orders.getById(order.id, adminId)).deliveryAnswer).toBe('test@example.com');
    expect(await orders.submitDeliveryAnswer(botId, inviterId, order.orderCode, 'duplicate')).toBe(false);
    const pending = await prisma.jobOutbox.findMany({ where: { botId, jobType: 'SHOP_NOTICE', status: 'PENDING' } });
    expect(pending).toHaveLength(2);
    expect(JSON.stringify(pending.map(job => job.payloadJson))).not.toContain('test@example.com');
    await recipients.update(id, String(second.id), admin, { includeFormAnswer: true });
    await orders.confirmManualPayment(order.id, adminId);
    const start = calls.length;
    expect(await runJobs('SHOP_NOTICE')).toBe(2);
    const submitted = calls.slice(start).filter(c => c.text?.startsWith('✅ <b>Khách đã gửi đủ thông tin</b>\nĐơn <b>#' + order.orderCode + '</b>'));
    expect(submitted).toHaveLength(2);
    expect(submitted.find(c => c.chat_id === '81601')?.text).toContain('📦 Sản phẩm: <b>Form product</b>\n🔢 Số lượng: <b>1</b>');
    expect(submitted.find(c => c.chat_id === '81601')?.text).toContain('📧 <b>Email nhận hàng</b>\n<code>test@example.com</code>');
    expect(submitted.find(c => c.chat_id === '81602')?.text).not.toContain('test@example.com');
    expect(calls.slice(start).some(c => c.chat_id === '81601' && c.text?.includes('hoàn tất đơn'))).toBe(false);
    expect(await runJobs('DELIVER_ORDER')).toBe(1);
    expect(await runJobs('SHOP_NOTICE')).toBe(1);
    expect(calls.slice(start).filter(c => c.chat_id === '81601').map(c => c.text)).toEqual([
      expect.stringContaining('Khách đã gửi đủ thông tin'), expect.stringContaining('hoàn tất đơn'),
    ]);
    expect(calls.filter(c => c.chat_id === '81602').map(c => c.text)).toEqual([
      expect.stringContaining('Đã nhập'), expect.stringContaining('Khách đã gửi đủ thông tin'),
    ]);
    await recipients.remove(id, String(second.id), admin);
    expect((await recipients.list(id, admin)).map(r => r.chatId)).toEqual(['81601']);
  });

  it('shares one bot instance during concurrent initialization and rejects missing webhook configuration', async () => {
    const manager = new TelegramManagerService(prisma, crypto, orders, tickets, partnerService);
    const fixture = await prisma.bot.create({ data: {
      name: 'Local bot', isActive: true, tokenEncrypted: crypto.encrypt('123:fake'), webhookSecret: '',
    } });
    try {
      const [one, two] = await Promise.all([manager.getOrCreateBot(fixture.id), manager.getOrCreateBot(fixture.id)]);
      expect(one === two).toBe(true);
      await expect(manager.handleWebhookUpdate(fixture.id, undefined, {})).resolves.toMatchObject({ ok: false });
      manager.invalidateCache(fixture.id);
      expect(await manager.getOrCreateBot(fixture.id) === one).toBe(false);
    } finally {
      await manager.onModuleDestroy();
      await prisma.bot.delete({ where: { id: fixture.id } });
    }
  });

  it('acknowledges an obsolete keyboard without executing an action', async () => {
    members.add(1234154);
    const before = calls.length;
    await send(1234154, 'obsolete:checkout');
    expect(calls.slice(before)).toContainEqual(expect.objectContaining({ text: expect.stringContaining('/start'), show_alert: true }));
  });

  it('requires fresh consent after disabling form notices', async () => {
    const id = String(botId), admin = { id: adminId };
    const row = await recipients.add(id, admin, { address: '81602', forms: false, includeFormAnswer: true });
    const edit = (topics: Parameters<typeof recipients.update>[3]) => recipients.update(id, String(row.id), admin, topics);
    try {
      expect(row.includeFormAnswer).toBe(false);
      await expect(edit({ includeFormAnswer: true })).resolves.toMatchObject({ includeFormAnswer: false });
      await expect(edit({ forms: true, includeFormAnswer: true })).resolves.toMatchObject({ includeFormAnswer: true });
      await edit({ forms: false });
      await expect(edit({ forms: true })).resolves.toMatchObject({ includeFormAnswer: false });
      await Promise.all([edit({ forms: false }), edit({ includeFormAnswer: true })]);
      await expect(edit({ forms: true })).resolves.toMatchObject({ includeFormAnswer: false });
    } finally {
      await recipients.remove(id, String(row.id), admin);
    }
  });

  it('skips queued marketing when an operator blocks the recipient before sending', async () => {
    const user = await prisma.botUser.create({ data: { botId, telegramUserId: 910003, adminBlocked: true } });
    const job = await prisma.jobOutbox.create({ data: {
      botId, jobType: 'BROADCAST_MESSAGE', lane: 'BROADCAST',
      payloadJson: { botUserId: String(user.id), text: 'pending campaign' },
    } });
    await new Promise(resolve => setTimeout(resolve, 15));
    await worker['processOne'](job);
    expect(calls.some(call => call.chat_id === 910003)).toBe(false);
    expect((await prisma.jobOutbox.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('DONE');
  });

  it('discovers forum topics and routes tests and queued notices to the selected thread only', async () => {
    const id = String(botId), admin = { id: adminId }, address = '-1000000098765';
    const chat = { id: Number(address), type: 'supergroup' as const, title: 'Forum', is_forum: true as const };
    members.add(bot.botInfo.id);
    for (const threadId of [12, 34]) {
      const command = { chat, from: { id: 81357, first_name: 'Member', is_bot: false },
        message_id: ++seq, date: 1, message_thread_id: threadId, is_topic_message: true as const,
        text: '/chat_id', entities: [{ type: 'bot_command' as const, offset: 0, length: 8 }],
      };
      await bot.handleUpdate({ update_id: seq, message: command });
      expect(calls.at(-1)?.text).toContain('Thread ID: ' + threadId);
    }
    await bot.handleUpdate({ update_id: ++seq, message: {
      chat, from: { id: 81357, first_name: 'Member', is_bot: false }, message_id: seq, date: 1,
      is_topic_message: true, message_thread_id: 12, forum_topic_edited: { name: 'Đơn hàng' },
    } });
    const from = { id: 81357, first_name: 'Member', is_bot: false };
    for (const threadId of [12, 56]) {
      await bot.handleUpdate({ update_id: ++seq, message: {
        chat, from, message_id: seq, date: 1, is_topic_message: true, message_thread_id: threadId, text: 'Hello',
        reply_to_message: { chat, from, date: 1, message_id: threadId, forum_topic_created: { name: 'Tên ban đầu', icon_color: 0 }, reply_to_message: undefined },
      } });
    }
    for (const link of ['https://t.me/c/98765/72', 'https://t.me/test_forum/72/84', 'https://t.me/c/98765/84?thread=72']) {
      expect(await recipients.importThread(id, admin, { address, link })).toEqual({ threadId: 72, name: null });
    }
    expect(await recipients.importThread(id, admin, { address, link: 'https://t.me/c/98765/1' })).toMatchObject({ threadId: 0 });
    await expect(recipients.importThread(id, admin, { address, link: 'https://t.me/c/98766/74' })).rejects.toMatchObject({ status: 400 });
    const options = await recipients.threads(id, admin, { address });
    expect(options.threads).toEqual([{ threadId: 12, name: 'Đơn hàng' }, { threadId: 34, name: null },
      { threadId: 56, name: 'Tên ban đầu' }, { threadId: 72, name: null }]);
    await expect(recipients.add(id, admin, { address, threadId: 99 })).rejects.toMatchObject({ status: 400 });
    await expect(recipients.add(id, admin, { address: '81601', threadId: 12 })).rejects.toMatchObject({ status: 400 });
    const general = await recipients.add(id, admin, { address, orders: false });
    const first = await recipients.add(id, admin, { address, threadId: 12, restocks: true, orders: false, includeFormAnswer: true });
    const second = await recipients.add(id, admin, { address, threadId: 34 });
    await expect(recipients.changeThread(id, String(first.id), admin, { threadId: 34 })).rejects.toMatchObject({ status: 409 });
    await recipients.test(id, String(general.id), admin);
    expect(calls.at(-1)?.message_thread_id).toBeUndefined();
    await recipients.test(id, String(first.id), admin);
    expect(calls.at(-1)?.message_thread_id).toBe(12);
    await prisma.$transaction(tx => queueShopNotice(tx, botId, 'orders', 'forum order'));
    await runJobs('SHOP_NOTICE');
    expect(calls.filter(c => c.chat_id === address && c.text === 'forum order').map(c => c.message_thread_id)).toEqual([34]);
    await prisma.$transaction(tx => queueShopNotice(tx, botId, 'restocks', 'previous destination'));
    await recipients.remove(id, String(second.id), admin);
    await expect(recipients.changeThread(id, String(first.id), admin, { threadId: 34 }))
      .resolves.toMatchObject({ includeFormAnswer: false });
    await runJobs('SHOP_NOTICE');
    expect(calls.some(c => c.chat_id === address && c.text === 'previous destination')).toBe(false);
    await recipients.test(id, String(first.id), admin);
    expect(calls.at(-1)?.message_thread_id).toBe(34);
  });

  it('blocks new referrals and pauses promised rewards until both customers are eligible again', async () => {
    const product = await prisma.product.create({ data: { botId, name: 'Referral eligibility', priceVnd: 1000 } });
    await imports.addBulk(product.id, { rawText: 'reward-first\nreward-second' }, adminId);
    await prisma.bot.update({ where: { id: botId }, data: {
      enableReferrals: true, requireMembership: true, inviterProductId: product.id, newcomerProductId: product.id,
      inviterQuantity: 1, newcomerQuantity: 1,
    } });
    const block = (id: bigint, adminBlocked: boolean) => prisma.botUser.update({ where: { id }, data: { adminBlocked } });
    await block(inviterId, true);
    await send(887721, '/start ref_' + inviterId);
    expect(await prisma.referral.count({ where: { botId, newcomer: { telegramUserId: 887721 } } })).toBe(0);
    await block(inviterId, false);
    const guest = 887722;
    await send(guest, '/start ref_' + inviterId);
    const newcomer = await prisma.botUser.findFirstOrThrow({ where: { botId, telegramUserId: guest } });
    const referral = () => prisma.referral.findUniqueOrThrow({ where: { newcomerId: newcomer.id } });
    members.add(guest);
    await block(newcomer.id, true);
    await send(guest, 'channel:check');
    expect((await referral()).status).toBe('JOINING');
    await block(newcomer.id, false);
    await send(guest, 'channel:check');
    expect((await referral()).status).toBe('WAITING_STOCK');
    const job = await prisma.jobOutbox.findFirstOrThrow({ where: {
      botId, jobType: 'ALLOCATE_REFERRAL', payloadJson: { path: ['newcomerId'], equals: String(newcomer.id) },
    } });
    const run = async () => worker['processOne'](await prisma.jobOutbox.update({
      where: { id: job.id }, data: { nextRunAt: new Date(0) },
    }));
    for (const id of [inviterId, newcomer.id]) {
      await block(id, true);
      await run();
      expect((await referral()).status).toBe('WAITING_STOCK');
      expect(await prisma.jobOutbox.findUnique({ where: { id: job.id } })).toMatchObject({ status: 'PENDING', attempts: 0 });
      expect(await prisma.productAccount.count({ where: { productId: product.id, status: 'AVAILABLE' } })).toBe(2);
      await block(id, false);
    }
    await run();
    expect((await referral()).status).toBe('DELIVERING');
    expect(await prisma.order.count({ where: { productId: product.id } })).toBe(2);
  });

  it('routes restocks to every eligible customer and independently to the channel', async () => {
    const product = await prisma.product.create({ data: { botId, name: 'Restock routing', priceVnd: 12000 } });
    const id = product.id;
    const settings = await prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: { postRestocks: true, channelChat: true } });
    await prisma.bot.update({ where: { id: botId }, data: { postRestocks: true, channelChat: '@shop_test' } });
    const other = await prisma.bot.create({ data: {
      name: 'Other shop', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
      botUsers: { create: { telegramUserId: 71999 } },
    } });
    try {
      await prisma.botUser.createMany({ data: [
        { botId, telegramUserId: 71001 }, { botId, telegramUserId: 71002, adminBlocked: true },
        { botId, telegramUserId: 71003, isBlocked: true }, { botId, telegramUserId: 71004 },
      ] });
      const eligible = await prisma.botUser.findMany({ where: { botId, isBlocked: false, adminBlocked: false } });
      const count = eligible.length;
      expect(await products.restockOptions(id, adminId)).toMatchObject({ customerCount: count, postRestocks: true });
      const start = calls.length;
      // No one has subscribed to this product.
      expect(await imports.addSingle(id, { credential: 'route-A', notifyRestock: true, notifyChannel: false }, adminId))
        .toMatchObject({ notifyQueuedCount: count, channelQueued: false });
      await prisma.botUser.updateMany({ where: { botId, telegramUserId: 71004 }, data: { adminBlocked: true } });
      expect(await runJobs('RESTOCK_ALERT')).toBe(count);
      expect(await runJobs('CHANNEL_RESTOCK')).toBe(0);
      const privateCalls = calls.slice(start);
      expect(privateCalls.map(c => c.chat_id).sort()).toEqual(
        eligible.map(u => Number(u.telegramUserId)).filter(user => user !== 71004).sort(),
      );
      expect(JSON.stringify(privateCalls[0].reply_markup)).toContain('prod:' + id);

      await prisma.bot.update({ where: { id: botId }, data: { postRestocks: false } });
      const both = { notifyRestock: true, notifyChannel: true };
      expect(await imports.addBulk(id, { rawText: 'route-B\nroute-C', ...both }, adminId))
        .toMatchObject({ added: 2, notifyQueuedCount: count - 1, channelQueued: true, warning: false });
      expect(await imports.addBulk(id, { rawText: 'route-B', ...both }, adminId))
        .toMatchObject({ added: 0, channelQueued: false });
      expect(await runJobs('RESTOCK_ALERT')).toBe(count - 1);
      expect(await runJobs('CHANNEL_RESTOCK')).toBe(1);
      expect(calls.at(-1)).toMatchObject({ chat_id: '@shop_test', text: expect.stringContaining('Vừa nhập: +2') });
      const manual = await prisma.product.create({ data: { botId, name: 'Manual routing', priceVnd: 9000 } });
      await imports.addSingle(manual.id, { credential: 'manual-A', notifyRestock: false, notifyChannel: false }, adminId);
      const sub = await prisma.restockSubscription.create({ data: { botId, productId: manual.id, botUserId: inviterId } });
      expect(await products.notifyRestock(manual.id, adminId, { notifyRestock: false, notifyChannel: true }))
        .toMatchObject({ queuedCount: 0, channelQueued: true });
      expect(await products.notifyRestock(manual.id, adminId, { notifyChannel: true }))
        .toMatchObject({ queuedCount: 0, channelQueued: true, warning: false, message: expect.stringContaining('đợt trước') });
      expect(await prisma.restockSubscription.findUnique({ where: { id: sub.id } })).toMatchObject({ status: 'WAITING' });
      expect(await runJobs('CHANNEL_RESTOCK')).toBe(1);
      expect(await runJobs('CHANNEL_RESTOCK')).toBe(1);
      expect(await runJobs('RESTOCK_ALERT')).toBe(0);
      const attempts = await Promise.all([products.notifyRestock(manual.id, adminId), products.notifyRestock(manual.id, adminId)]);
      expect(new Set(attempts.map(result => result.batchId)).size).toBe(2);
      expect(await runJobs('RESTOCK_ALERT')).toBe(count - 1);
      expect(await runJobs('RESTOCK_ALERT')).toBe(count - 1);
      expect(await prisma.restockSubscription.findUnique({ where: { id: sub.id } })).toMatchObject({ status: 'NOTIFIED' });
      expect(await runJobs('CHANNEL_RESTOCK')).toBe(0);
      const bulk = await prisma.product.create({ data: { botId, name: 'Bulk routing', priceVnd: 9000 } });
      expect(await imports.addBulk(bulk.id, { rawText: 'bulk-A\nbulk-B', ...both }, adminId))
        .toMatchObject({ notifyQueuedCount: count - 1, channelQueued: true });
      expect(await runJobs('CHANNEL_RESTOCK')).toBe(1);
      expect(await runJobs('RESTOCK_ALERT')).toBe(count - 1);
      await prisma.bot.update({ where: { id: botId }, data: { channelChat: '' } });
      const noChannel = await prisma.product.create({ data: { botId, name: 'Bot only', priceVnd: 9000 } });
      expect(await imports.addSingle(noChannel.id, { credential: 'no-channel', ...both }, adminId))
        .toMatchObject({ notifyQueuedCount: count - 1, channelQueued: false, warning: true });
      expect(await runJobs('CHANNEL_RESTOCK')).toBe(0);
      expect(await runJobs('RESTOCK_ALERT')).toBe(count - 1);
    } finally {
      await prisma.bot.update({ where: { id: botId }, data: settings });
      await prisma.bot.delete({ where: { id: other.id } });
    }
  });

  it('sends manual restock notices to customers and the channel even at zero stock', async () => {
    const product = await prisma.product.create({ data: { botId, name: 'Empty stock', priceVnd: 12000 } });
    expect(product.availableCount).toBe(0);
    const { customerCount, channelChat } = await products.restockOptions(product.id, adminId);
    expect(customerCount).toBeGreaterThan(0);
    const start = calls.length;
    const both = { notifyRestock: true, notifyChannel: true };
    expect(await products.notifyRestock(product.id, adminId, both))
      .toMatchObject({ queuedCount: customerCount, channelQueued: true, warning: false });
    await runJobs('RESTOCK_ALERT');
    await runJobs('CHANNEL_RESTOCK');
    const sent = calls.slice(start).filter(call => call.text?.includes(product.name));
    expect(sent.filter(call => call.chat_id !== channelChat)).toHaveLength(customerCount);
    expect(sent.filter(call => call.chat_id === channelChat)).toHaveLength(1);
    for (const call of sent) {
      expect(call.text).toContain('Thông báo hàng về');
      expect(call.text).toMatch(/Còn(?: lại:)? 0/);
      expect(JSON.stringify(call.reply_markup)).toContain('Xem sản phẩm');
    }
    await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });
    await expect(products.notifyRestock(product.id, adminId, both)).rejects.toThrow('ngừng bán');
  });

  it('previews and sends product notices without changing real prices, quantities or unrelated subscriptions', async () => {
    const { id } = await prisma.product.create({ data: { botId, name: 'Special edition', priceVnd: 120000 } });
    const sub = await prisma.restockSubscription.create({ data: { botId, productId: id, botUserId: inviterId } });
    const { customerCount, channelChat, canBroadcast } = await products.restockOptions(id, adminId);
    expect(canBroadcast).toBe(true);
    const sendNotice = (draft: Parameters<typeof products.notifyRestock>[2]) =>
      products.notifyRestock(id, adminId, { notifyRestock: true, notifyChannel: true, ...draft });
    await expect(sendNotice({ quantity: -1 })).rejects.toThrow('Số lượng');
    await expect(sendNotice({ noticeType: 'SALE', salePriceVnd: 130000 })).rejects.toThrow('Giá khuyến mãi');
    await expect(sendNotice({ noticeType: 'CUSTOM', message: '   ' })).rejects.toThrow('nội dung');
    for (const [draft, expected] of [
      [{ noticeType: 'SALE', salePriceVnd: 90000, message: 'Đến hết hôm nay', buttonLabel: 'Mua ngay' }, 'Giá ưu đãi: 90,000'],
      [{ noticeType: 'CUSTOM', title: 'Cập nhật', message: 'Bảo hành 7 ngày', buttonLabel: 'Xem sản phẩm' }, 'Cập nhật'],
      [{ noticeType: 'RESTOCK', quantity: 35, message: 'Đợt mới', buttonLabel: 'Mua ngay' }, 'Số lượng: 35'],
    ] as const) {
      const start = calls.length;
      expect(await sendNotice(draft)).toMatchObject({ queuedCount: customerCount, channelQueued: true });
      await runJobs('RESTOCK_ALERT');
      await runJobs('CHANNEL_' + draft.noticeType);
      const sent = calls.slice(start);
      expect(sent).toHaveLength(customerCount + 1);
      expect(new Set(sent.map(call => call.text)).size).toBe(1);
      expect(sent[0].text).toContain(expected);
      expect(sent[0].text).toContain(draft.message);
      expect(sent[0].text).not.toContain('Còn lại: 0');
      for (const call of sent) {
        const button = JSON.stringify(call.reply_markup);
        expect(button).toContain(draft.buttonLabel);
        expect(button).toContain(call.chat_id === channelChat ? '?start=product_' + id : 'prod:' + id);
      }
      expect(await prisma.restockSubscription.findUnique({ where: { id: sub.id } }))
        .toMatchObject({ status: draft.noticeType === 'RESTOCK' ? 'NOTIFIED' : 'WAITING' });
      expect(await prisma.product.findUnique({ where: { id } })).toMatchObject({ priceVnd: 120000n, availableCount: 0 });
    }
  });

  it('makes product alerts immediately deliverable with a UTC+7 database session', async () => {
    const product = await prisma.product.create({ data: { botId, name: 'Immediate notice', priceVnd: 25000 } });
    const before = Date.now();
    const result = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh'`;
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${product.id} FOR UPDATE`;
      return products.queueRestock(tx, product.id, adminId, { notifyRestock: true, quantity: 10 });
    });
    const after = Date.now();
    const jobs = await prisma.jobOutbox.findMany({ where: {
      botId, jobType: 'RESTOCK_ALERT', status: 'PENDING', attempts: 0,
      payloadJson: { path: ['productId'], equals: String(product.id) },
    } });
    expect(result.queuedCount).toBeGreaterThan(0);
    expect(jobs).toHaveLength(result.queuedCount);
    const start = calls.length;
    for (const job of jobs) {
      for (const time of [job.createdAt, job.updatedAt, job.nextRunAt]) {
        expect(time.getTime()).toBeGreaterThanOrEqual(before);
        expect(time.getTime()).toBeLessThanOrEqual(after);
      }
      await worker['processOne'](job);
    }
    expect(calls.slice(start).filter(call => call.text?.includes(product.name))).toHaveLength(jobs.length);
  });

  it('accepts paid order forms in sequence, resumes on Telegram and leaves delivery to the shop', async () => {
    const settingsJson = { ...defaultProductSettings, orderForm: { fields: ['Họ tên', 'Địa chỉ'], perItem: true, remaining: 2 } };
    const product = await products.create({
      botId: Number(botId), name: 'Đặt hàng', stockMode: 'INFINITE', settingsJson, priceVnd: 2500, maxQuantityPerOrder: 2,
    }, adminId);
    const input = { botId, botUserId: inviterId, productId: product.id, quantity: 2 };
    const order = await orders.createAndReserve(input);
    const answer = (value: string, step: number) => orders.submitDeliveryAnswer(botId, inviterId, order.orderCode, value, step);
    expect(await answer('Trước thanh toán', 0)).toBe(false);
    const competing = await orders.createAndReserve(input);
    await orders.confirmManualPayment(order.id, adminId);
    await expect(orders.confirmManualPayment(competing.id, adminId)).rejects.toMatchObject({ status: 409 });
    await expect(orders.createAndReserve(input)).rejects.toMatchObject({ status: 409 });
    const detail = await products.getById(product.id, adminId);
    expect(readProductSettings(detail.settingsJson).orderForm?.remaining).toBe(0);
    await expect(products.update(product.id, { settingsJson, previousFormRemaining: 2 }, adminId)).rejects.toMatchObject({ status: 400 });
    members.add(1234154);
    await runJobs('DELIVERY_FORM');
    const first = calls.find(c => c.text?.startsWith('Thông tin nhận hàng ' + order.orderCode + ' · #1'));
    expect(first?.text).toContain('Sản phẩm 1/2 · Bước 1/2 — Họ tên');
    const chat = { type: 'private' as const, id: 1234154, first_name: 'Buyer' };
    await bot.handleUpdate({ update_id: ++seq, message: {
      chat, from: { id: chat.id, first_name: 'Buyer', is_bot: false }, message_id: seq, date: 1, text: 'An',
      reply_to_message: { chat, from: bot.botInfo, date: 1, message_id: seq - 1, text: first?.text, reply_to_message: undefined },
    } } as Update);
    expect(calls.at(-1)?.text).toContain('Bước 2/2 — Địa chỉ');
    expect(await answer('Lặp lại', 0)).toBe(false);
    expect(await answer('Hà Nội', 1)).toMatchObject({ step: 2 });
    await send(1234154, 'form:' + order.id);
    expect(calls.at(-1)?.text).toContain('Sản phẩm 2/2 · Bước 1/2 — Họ tên');
    expect(await answer('Bình', 2)).toMatchObject({ step: 3 });
    expect(await answer('Đà Nẵng', 3)).toBe(true);
    expect(await answer('Lặp lại', 3)).toBe(false);
    const done = await orders.getById(order.id, adminId);
    expect(done.deliveryAnswer).toBe('Sản phẩm 1\nHọ tên: An\nĐịa chỉ: Hà Nội\nSản phẩm 2\nHọ tên: Bình\nĐịa chỉ: Đà Nẵng');
    expect(done.productSnapshotJson).not.toHaveProperty('formProgress');
    expect(done.canRetryDelivery).toBe(false);
    expect(done.statusOptions).toContain('DELIVERED');
  });

  it('asks once for the whole order when capacity is unlimited', async () => {
    const settingsJson = { ...defaultProductSettings, orderForm: { fields: ['Email'], perItem: false, remaining: null } };
    const product = await products.create({
      botId: Number(botId), name: 'Liên hệ', stockMode: 'INFINITE', settingsJson, priceVnd: 2500, maxQuantityPerOrder: 10000,
    }, adminId);
    const order = await orders.createAndReserve({ botId, botUserId: inviterId, productId: product.id, quantity: 3 });
    await orders.confirmManualPayment(order.id, adminId);
    expect(await orders.submitDeliveryAnswer(botId, inviterId, order.orderCode, 'buyer@example.com', 0)).toBe(true);
    expect((await orders.getById(order.id, adminId)).deliveryAnswer).toBe('Email: buyer@example.com');
    expect(readProductSettings((await products.getById(product.id, adminId)).settingsJson).orderForm?.remaining).toBeNull();
  });

  afterAll(async () => {
    if (botId) {
      await prisma.referral.deleteMany({ where: { botId } });
      await prisma.order.deleteMany({ where: { botId } });
      await prisma.bot.delete({ where: { id: botId } });
    }
    await prisma.$disconnect();
  });
});
