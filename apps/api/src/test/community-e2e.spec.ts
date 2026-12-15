import { config } from 'dotenv';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../common/prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { AuditService } from '../common/audit/audit.service';
import { OrdersService } from '../modules/orders/orders.service';
import { TicketsService } from '../modules/tickets/tickets.service';
import { ProductsService } from '../modules/products/products.service';
import { AccountsService } from '../modules/accounts/accounts.service';
import { createShopBot } from '../modules/telegram/telegram.builder';
import { TelegramManagerService } from '../modules/telegram/telegram-manager.service';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import { CommunityController } from '../modules/bots/community.controller';
import { RecipientsController } from '../modules/bots/recipients.controller';
import { BotsService } from '../modules/bots/bots.service';
import { queueShopNotice } from '../modules/telegram/shop-notices';

config({ path: resolve(__dirname, '../../../../.env') });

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
    bot = createShopBot(botId, '123:fake', { prisma, crypto, ordersService: orders, ticketsService: tickets });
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
    const manager = new TelegramManagerService(prisma, crypto, orders, tickets);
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
    await prisma.jobOutbox.updateMany({ where, data: { nextRunAt: new Date(0) } });
    const jobs = await prisma.jobOutbox.findMany({ where });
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
      for (const action of ['orders:list', 'ord:view:' + sent.id, 'ord:txt:' + sent.id]) {
        await send(1234154, action, -1234567);
      }
      expect(calls.slice(beforeGroup)).toHaveLength(3);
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
    expect(await runJobs('CHANNEL_RESTOCK')).toBe(2);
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
  });

  it('limits inventory actions by shop, active account and role', async () => {
    const clerk = await prisma.adminUser.create({ data: { username: 'test-inventory-' + botId, passwordHash: 'unused' } });
    try {
      const account = await prisma.productAccount.findFirstOrThrow({ where: { botId, status: 'AVAILABLE' } });
      const permission = await prisma.botPermission.create({ data: { adminUserId: clerk.id, botId, role: 'INVENTORY' } });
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
          () => bots.update(botId, { name: 'Unauthorized' }, clerk.id),
          () => orders.getById(order.id, clerk.id),
          () => orders.confirmManualPayment(order.id, clerk.id),
          () => orders.createAndReserve({ botId, botUserId: inviterId, productId, quantity: 1 }, clerk.id),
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
    const first = await recipients.add(id, admin, { address: '81601', restocks: true });
    const second = await recipients.add(id, admin, { address: '81602', restocks: true, orders: false, forms: false });
    await expect(recipients.add(id, admin, { address: '81601' })).rejects.toMatchObject({ status: 409 });
    await expect(recipients.list(id, { id: -1n })).rejects.toMatchObject({ status: 403 });
    expect((await recipients.check(id, String(first.id), admin)).chatId).toBe('81601');
    expect((await recipients.test(id, String(first.id), admin)).testedAt).toBeInstanceOf(Date);
    const p = await prisma.product.create({ data: { botId, name: 'Form product', priceVnd: 2500, settingsJson: { deliveryPrompt: 'Email nhận hàng?' } } });
    await imports.addSingle(p.id, { credential: 'test-recipient-routing' }, adminId);
    const order = await orders.createAndReserve({ botId, botUserId: inviterId, productId: p.id, quantity: 1 });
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
    await orders.confirmManualPayment(order.id, adminId);
    await recipients.update(id, String(first.id), admin, { restocks: false });
    const start = calls.length;
    expect(await runJobs('SHOP_NOTICE')).toBe(3);
    expect(calls.slice(start).some(c => c.chat_id === '81601' && c.text?.includes('hoàn tất đơn'))).toBe(false);
    expect(await runJobs('DELIVER_ORDER')).toBe(1);
    expect(await runJobs('SHOP_NOTICE')).toBe(1);
    expect(calls.slice(start).filter(c => c.chat_id === '81601').map(c => c.text)).toEqual([
      expect.stringContaining('thông tin nhận hàng'), expect.stringContaining('hoàn tất đơn'),
    ]);
    expect(calls.slice(start).filter(c => c.chat_id === '81602').map(c => c.text)).toEqual([expect.stringContaining('Đã nhập')]);
    await recipients.remove(id, String(second.id), admin);
    expect((await recipients.list(id, admin)).map(r => r.chatId)).toEqual(['81601']);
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
    const first = await recipients.add(id, admin, { address, threadId: 12, restocks: true, orders: false });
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
    await recipients.changeThread(id, String(first.id), admin, { threadId: 34 });
    await runJobs('SHOP_NOTICE');
    expect(calls.some(c => c.chat_id === address && c.text === 'previous destination')).toBe(false);
    await recipients.test(id, String(first.id), admin);
    expect(calls.at(-1)?.message_thread_id).toBe(34);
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
