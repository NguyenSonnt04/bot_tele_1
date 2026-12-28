import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { databaseReady } from '../modules/health/database-readiness';

// Nest needs the decorator metadata emitted by the API build.
const loadApi = createRequire(resolve(__dirname, '../../dist/src/app.module.js'));

describe('Bot API authorization', () => {
  const prisma = new PrismaClient();
  const prefix = `access_${randomUUID()}`;
  const password = 'test-password';
  const tokens = new Map<string, string>();
  const botIds: bigint[] = [];
  let app: INestApplication;
  let baseUrl: string;
  let ownerA: bigint, ownerB: bigint, botA: number, botB: number;
  let customerA: number, customerB: number, categoryA: number, categoryB: number;
  const start = vi.fn();
  const check = vi.fn();
  const stop = vi.fn();
  const auditB = `${prefix}_BOT_B_ONLY`;

  async function request(actor: string, path: string, method = 'GET', body?: unknown) {
    return fetch(`${baseUrl}/api/${path}`, {
      method,
      headers: {
        ...(tokens.has(actor) ? { Authorization: `Bearer ${tokens.get(actor)}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function login(name: string) {
    const response = await request(name, 'auth/login', 'POST', { username: `${prefix}_${name}`, password });
    expect(response.status).toBe(201);
    tokens.set(name, (await response.json()).accessToken);
  }

  beforeAll(async () => {
    const { AppModule } = loadApi('./app.module');
    const { TelegramManagerService } = loadApi('./modules/telegram/telegram-manager.service');
    const { BigIntSerializerInterceptor } = loadApi('./common/interceptors/bigint.interceptor');
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new BigIntSerializerInterceptor());
    // Run the complete HTTP stack without background workers or external Telegram requests.
    const { SchedulerRegistry } = loadApi('@nestjs/schedule');
    const { OutboxWorker } = loadApi('./modules/telegram/outbox.worker');
    const { SupplierFulfillment } = loadApi('./modules/suppliers/supplier-fulfillment');
    const { OrdersService } = loadApi('./modules/orders/orders.service');
    vi.spyOn(app.get(OutboxWorker), 'pollOutbox').mockResolvedValue(undefined);
    vi.spyOn(app.get(SupplierFulfillment), 'poll').mockResolvedValue(undefined);
    vi.spyOn(app.get(OrdersService), 'releaseExpiredReservations').mockResolvedValue(0);
    const manager = app.get(TelegramManagerService);
    vi.spyOn(manager, 'startPolling').mockImplementation(start.mockResolvedValue({ running: true }));
    vi.spyOn(manager, 'stopPolling').mockImplementation(stop.mockResolvedValue({ running: false }));
    vi.spyOn(manager, 'checkConnection').mockImplementation(check.mockResolvedValue({ ok: true }));
    await app.init();
    const scheduler = app.get(SchedulerRegistry) as import('@nestjs/schedule').SchedulerRegistry;
    for (const name of scheduler.getCronJobs().keys()) scheduler.deleteCronJob(name);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();

    const passwordHash = await bcrypt.hash(password, 4);
    async function admin(name: string, isSuperAdmin = false) {
      const row = await prisma.adminUser.create({
        data: { username: `${prefix}_${name}`, passwordHash, isSuperAdmin, planCode: 'BASIC' },
      });
      return row.id;
    }
    ownerA = await admin('ownerA');
    ownerB = await admin('ownerB');
    await admin('super', true);

    async function seedShop(ownerId: bigint, name: string) {
      const bot = await prisma.bot.create({
        data: {
          name: `${prefix}_${name}`, tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
          permissions: { create: { adminUserId: ownerId, role: 'OWNER' } },
        },
      });
      botIds.push(bot.id);
      const customer = await prisma.botUser.create({ data: { botId: bot.id, telegramUserId: 101n, pointsBalance: 20n } });
      const category = await prisma.category.create({ data: { botId: bot.id, name, sortOrder: 10 } });
      return [Number(bot.id), Number(customer.id), Number(category.id)] as const;
    }
    [botA, customerA, categoryA] = await seedShop(ownerA, 'A');
    [botB, customerB, categoryB] = await seedShop(ownerB, 'B');
    await prisma.auditLog.createMany({
      data: [
        { actorId: ownerB, botId: BigInt(botB), action: auditB, targetType: 'test' },
        { actorId: ownerB, action: `${auditB}_SYSTEM`, targetType: 'test' },
      ],
    });
    for (const role of ['INVENTORY', 'SUPPORT', 'ACCOUNTANT'] as const) {
      const id = await admin(role);
      await prisma.botPermission.create({ data: { adminUserId: id, botId: BigInt(botA), role } });
    }
    await Promise.all(['ownerA', 'ownerB', 'super', 'INVENTORY', 'SUPPORT', 'ACCOUNTANT'].map(login));
  }, 30_000);

  it('returns 503 only on the readiness endpoint when the database cannot respond', async () => {
    const db = app.get<PrismaClient>(loadApi('./common/prisma/prisma.service').PrismaService);
    expect((await request('ownerA', 'health/ready')).status).toBe(200);
    const probe = vi.spyOn(db, '$queryRaw').mockRejectedValue(new Error('simulated outage'));
    try {
      const ready = await request('ownerA', 'health/ready');
      expect(ready.status).toBe(503);
      expect(await ready.json()).toMatchObject({ status: 'degraded', db: 'error' });
      expect((await request('ownerA', 'health')).status).toBe(200);
    } finally {
      probe.mockRestore();
    }
    expect((await request('ownerA', 'health/ready')).status).toBe(200);
  });

  it('rejects a read-only database even when SELECT 1 succeeds', async () => {
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      expect(await databaseReady(tx)).toBe(false);
    });
  });

  it('rejects missing database safeguards and recovers after rollback', async () => {
    await prisma.$transaction(async tx => {
      expect(await databaseReady(tx)).toBe(true);
      expect(await databaseReady(tx, true, true)).toBe(false); // DDL owner cannot serve production.
      await tx.$executeRaw`SAVEPOINT before_drift`;
      await tx.$executeRaw`ALTER TABLE product_accounts DISABLE TRIGGER trg_guard_supplier_insert_batch`;
      expect(await databaseReady(tx)).toBe(false);
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_drift`;
      await tx.$executeRaw`ALTER TABLE bots DROP CONSTRAINT bots_valid_reward_quantity`;
      expect(await databaseReady(tx)).toBe(false);
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_drift`;
      await tx.$executeRaw`ALTER TABLE notification_recipients RENAME COLUMN deposits TO missing_deposits`;
      expect(await databaseReady(tx)).toBe(false);
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_drift`;
      expect(await databaseReady(tx)).toBe(true);
    });
  });

  it('only accepts explicit boolean consent for customer answers', async () => {
    const row = await prisma.notificationRecipient.create({ data: {
      botId: BigInt(botA), chatId: '101', chatType: 'private', title: 'Test',
    } });
    const path = `admin/bots/${botA}/recipients/${row.id}`;
    for (const value of ['false', 'true', null, 1]) {
      expect((await request('ownerA', path, 'PATCH', { includeFormAnswer: value })).status).toBe(400);
    }
    expect((await request('ownerB', path, 'PATCH', { includeFormAnswer: true })).status).toBe(403);
    expect((await request('ownerA', path, 'PATCH', { includeFormAnswer: true })).status).toBe(200);
    expect((await prisma.notificationRecipient.findUniqueOrThrow({ where: { id: row.id } })).includeFormAnswer).toBe(true);
  });

  afterAll(async () => {
    await app?.close();
    const botId = { in: botIds };
    const admins = await prisma.adminUser.findMany({ where: { username: { startsWith: prefix } }, select: { id: true } });
    const ids = admins.map(({ id }) => id);
    await prisma.jobOutbox.deleteMany({ where: { botId } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ botId }, { actorId: { in: ids } }] } });
    await prisma.category.deleteMany({ where: { botId } });
    await prisma.botUser.deleteMany({ where: { botId } });
    await prisma.bot.deleteMany({ where: { id: botId } });
    await prisma.adminUser.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  }, 30_000);

  it('only accepts the configured admin in internal mode and closes platform billing', async () => {
    const { JwtService } = loadApi('@nestjs/jwt');
    const legacyToken = app.get(JwtService).sign({
      sub: ownerA.toString(), username: `${prefix}_ownerA`, isSuperAdmin: false,
    });
    tokens.set('legacyOwnerA', legacyToken);
    vi.stubEnv('INTERNAL_ADMIN_USERNAME', `${prefix}_super`);
    try {
      expect((await request('ownerA', 'auth/login', 'POST', { username: `${prefix}_ownerA`, password })).status).toBe(401);
      expect((await request('ownerA', 'auth/me')).status).toBe(401);
      expect((await request('legacyOwnerA', 'auth/me')).status).toBe(401);
      await login('super');
      const profile = await request('super', 'auth/me');
      expect(profile.status).toBe(200);
      expect(await profile.json()).toMatchObject({
        internalMode: true,
        planEntitlements: { builtInBankReconciliation: true, botUiCustomization: true },
      });
      expect((await request('super', 'admin/account/subscription')).status).toBe(404);
      expect((await request('super', 'admin/account/subscription', 'PATCH', { autoRenew: true })).status).toBe(404);
      expect((await request('super', 'admin/account/subscription/coupons')).status).toBe(404);
      expect((await request('super', 'admin/account/subscription/validate-coupon', 'POST', {
        code: 'TEST', planCode: 'BASIC', billingCycle: 'MONTHLY',
      })).status).toBe(404);
      expect((await request('super', 'admin/staff')).status).toBe(404);
      expect((await request('super', `admin/payments/settings?bot_id=${botA}`)).status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
      tokens.delete('legacyOwnerA');
    }
  });

  it('allows bot A runtime operations for its owner and rejects access to bot B', async () => {
    expect((await request('ownerA', `admin/bots/${botA}/runtime`)).status).toBe(200);
    expect((await request('ownerA', `admin/bots/${botB}/runtime`)).status).toBe(403);
    for (const [operation, managerCall] of [['start-polling', start], ['stop-polling', stop], ['check-connection', check]] as const) {
      expect((await request('ownerA', `admin/bots/${botB}/${operation}`, 'POST')).status).toBe(403);
      expect((await request('SUPPORT', `admin/bots/${botA}/${operation}`, 'POST')).status).toBe(403);
      expect(managerCall).not.toHaveBeenCalled();
      expect((await request('ownerA', `admin/bots/${botA}/${operation}`, 'POST')).status).toBe(201);
      expect(managerCall).toHaveBeenCalledExactlyOnceWith(BigInt(botA));
    }
    expect((await request('ownerA', `admin/bots/${botB}`, 'PATCH', { isActive: true })).status).toBe(403);
    expect((await request('ownerB', `admin/bots/${botB}`, 'PATCH', { isActive: false })).status).toBe(200);
  });

  it('checks broadcast scope before reading recipients or queuing messages', async () => {
    const broadcast = (actor: string, botId: number) =>
      request(actor, 'admin/broadcast', 'POST', { botId, audience: 'ALL_ACTIVE', text: 'Test message' });
    expect((await broadcast('ownerA', botB)).status).toBe(403);
    expect((await broadcast('ACCOUNTANT', botA)).status).toBe(403);
    expect((await request('ownerA', `admin/broadcast/summary?bot_id=${botB}`)).status).toBe(403);
    expect((await request('ownerA', `admin/broadcast/summary?bot_id=${botA}`)).status).toBe(200);
    expect((await broadcast('ownerA', botA)).status).toBe(201);
    const jobs = await prisma.jobOutbox.findMany({
      where: { botId: { in: botIds }, jobType: 'BROADCAST_MESSAGE' },
      select: { botId: true },
    });
    expect(jobs).toEqual([{ botId: BigInt(botA) }]);
  });

  it('does not publish private template snapshots or legacy candidate IDs in either audit feed', async () => {
    for (const action of ['BOT_TEMPLATE_VERSION', 'BANK_TRANSFER_REVIEW']) {
      await prisma.auditLog.create({ data: {
        actorId: ownerA, botId: BigInt(botA), action, targetType: 'test',
        metadataRedacted: action === 'BOT_TEMPLATE_VERSION'
          ? { templateEncrypted: 'private', changed: ['welcomeMessage'] } : { candidateIds: ['995'], decision: 'DUPLICATE' },
      } });
      for (const path of ['admin/audit-logs', 'admin/account/activity']) {
        const response = await request('ownerA', path + '?action=' + action);
        expect(response.status).toBe(200);
        expect((await response.json()).items[0].metadataRedacted).toEqual(
          action === 'BOT_TEMPLATE_VERSION' ? { changed: ['welcomeMessage'] } : { decision: 'DUPLICATE' });
      }
    }
  });

  it('preserves remaining inventory and unresolved jobs even before a first sale', async () => {
    const { id: botId } = await prisma.bot.create({ data: {
      name: 'Preserve fixture', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
      permissions: { create: { adminUserId: ownerA, role: 'OWNER' } },
    } });
    const remove = () => request('ownerA', `admin/bots/${botId}`, 'DELETE');
    const product = await prisma.product.create({ data: { botId, name: 'Stock', priceVnd: 1000n } });
    try {
      const account = await prisma.productAccount.create({ data: {
        botId, productId: product.id, credentialEncrypted: 'unused', searchHint: 'fixture',
        credentialHash: randomUUID().replaceAll('-', '').repeat(2),
      } });
      expect((await remove()).status).toBe(400);
      await prisma.productAccount.delete({ where: { id: account.id } });
      await prisma.jobOutbox.create({ data: { botId, jobType: 'TEST', status: 'FAILED', payloadJson: {} } });
      expect((await remove()).status).toBe(400);
      expect(await prisma.jobOutbox.count({ where: { botId } })).toBe(1);
    } finally {
      await prisma.jobOutbox.deleteMany({ where: { botId } });
      await prisma.productAccount.deleteMany({ where: { botId } });
      await prisma.product.deleteMany({ where: { botId } });
      await prisma.bot.deleteMany({ where: { id: botId } });
    }
  });

  it('preserves partner money and ledger history even without customer orders', async () => {
    const bot = await prisma.bot.create({ data: {
      name: 'Ledger test', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
      permissions: { create: { adminUserId: ownerA, role: 'OWNER' } },
    } });
    botIds.push(bot.id);
    const partner = await prisma.partnerAccount.create({ data: {
      botId: bot.id, name: 'Offline fixture', walletBalanceVnd: 5000n,
    } });
    const remove = () => request('ownerA', `admin/bots/${bot.id}`, 'DELETE');
    try {
      expect((await remove()).status).toBe(400);
      await prisma.partnerAccount.update({ where: { id: partner.id }, data: {
        walletBalanceVnd: 0n,
        ledger: { create: { amountVnd: -5000n, balanceAfterVnd: 0n, kind: 'ADJUSTMENT' } },
      } });
      expect((await remove()).status).toBe(400);
      expect(await prisma.partnerWalletEntry.count({ where: { partnerId: partner.id } })).toBe(1);
    } finally {
      await prisma.partnerAccount.deleteMany({ where: { botId: bot.id } });
      await prisma.bot.deleteMany({ where: { id: bot.id } });
    }
  });

  it('counts all recipients of campaigns larger than 500 jobs and separates skipped sends', async () => {
    const botId = BigInt(botA);
    await prisma.jobOutbox.createMany({ data: Array.from({ length: 550 }, (_, i) => ({
      botId, jobType: 'BROADCAST_MESSAGE', lane: 'BROADCAST' as const,
      status: i < 100 ? 'DONE' as const : i < 200 ? 'FAILED' as const : 'PENDING' as const,
      lastError: i < 5 ? 'Skipped' : null,
      payloadJson: { batchId: 'audit-550', text: 'Offline test', audience: 'ALL_ACTIVE' },
    })) });
    const result = await request('ownerA', `admin/broadcast/summary?bot_id=${botId}`);
    expect((await result.json()).campaigns[0]).toMatchObject({
      batchId: 'audit-550', total: 550, done: 95, skipped: 5, failed: 100, pending: 350,
    });
  });

  it('audits each imported opening balance once and never overwrites an existing wallet', async () => {
    const botId = BigInt(botA);
    const users = [{ id: '70001', balance: 1500 }, { id: 70001, balance: 12, firstName: 'Updated' },
      { id: 70002, balance: 32 }, null, { id: 0 }, { id: '99999999999999999999999' }, { id: 70003, balance: true }];
    const send = () => request('ownerA', 'admin/users/import-json', 'POST', { botId: botA, users });
    const results = await Promise.all([send(), send()]);
    for (const result of results) {
      expect(result.status).toBe(201);
      expect(await result.json()).toMatchObject({ imported: 3, skipped: 4 });
    }
    const user = await prisma.botUser.findUniqueOrThrow({ where: { botId_telegramUserId: { botId, telegramUserId: 70001n } } });
    expect(user).toMatchObject({ firstName: 'Updated', pointsBalance: 1500n });
    const logs = await prisma.auditLog.findMany({ where: { botId, action: 'BOT_USER_OPENING_BALANCE' } });
    expect(logs).toHaveLength(2);
    expect(logs.find(log => log.targetId === String(user.id))?.metadataRedacted).toMatchObject({ pointsBalance: '1500' });
    const partner = await prisma.partnerAccount.create({ data: { botId, botUserId: user.id, name: 'Opening balance' } });
    try {
      const { partnerHistory } = loadApi('./modules/partners/partner-report');
      const history = await partnerHistory(prisma, botId, partner.id, 'transactions', 1);
      expect(history.entries).toMatchObject([{ source: 'customer', amountVnd: 1500n, balanceAfterVnd: 1500n }]);
      expect((await request('ownerA', `admin/users/${user.id}`, 'DELETE')).status).toBe(400);
    } finally {
      await prisma.partnerAccount.delete({ where: { id: partner.id } });
    }
  });

  it('does not expose demo creation routes even to the shop owner', async () => {
    expect((await request('ownerA', 'admin/users/demo', 'POST', { botId: botA })).status).toBe(404);
    expect((await request('ownerA', 'admin/orders/test-create', 'POST', { botId: botA })).status).toBe(404);
  });

  it('scopes customer reads and writes, including role-specific fields and bulk actions', async () => {
    const customer = (id: number) => `admin/users/${id}`;
    const updates = { pointsBalance: 50, expectedBalance: 20, isBlocked: true, requestId: randomUUID(),
      kind: 'ADJUSTMENT', reason: 'Điều chỉnh số dư thử', evidence: 'QA-01' };
    expect((await request('ownerA', `admin/users?bot_id=${botB}`)).status).toBe(403);
    expect((await request('ownerA', customer(customerB))).status).toBe(403);
    expect((await request('ownerA', customer(customerB), 'PATCH', updates)).status).toBe(403);
    expect((await request('ownerA', customer(customerB), 'DELETE')).status).toBe(403);
    expect((await request('ownerA', 'admin/users/bulk-delete', 'POST', { botId: botA, ids: [customerA, customerB] })).status).toBe(403);
    expect((await request('ownerA', 'admin/users/import-json', 'POST', { botId: botB, users: [{ id: 102 }] })).status).toBe(403);
    expect((await request('ownerA', customer(customerA), 'PATCH', updates)).status).toBe(200);
    expect(await prisma.botUser.findUnique({ where: { id: BigInt(customerA) } }))
      .toMatchObject({ adminBlocked: true, isBlocked: false });
    expect(await (await request('ownerA', customer(customerA))).json())
      .toMatchObject({ isBlocked: true, telegramBlocked: false });
    expect((await request('SUPPORT', customer(customerA), 'PATCH', { isBlocked: false })).status).toBe(200);
    expect((await request('SUPPORT', customer(customerA), 'PATCH', { pointsBalance: 75 })).status).toBe(403);
    expect((await request('ACCOUNTANT', customer(customerA), 'PATCH', updates)).status).toBe(403);
    expect((await request('ACCOUNTANT', customer(customerA), 'PATCH', { pointsBalance: 75, expectedBalance: 50,
      requestId: randomUUID(), kind: 'GIFT', evidence: 'QA-02', reason: 'Tặng thành viên' })).status).toBe(200);
    expect((await request('INVENTORY', customer(customerA))).status).toBe(403);
    expect(await prisma.botUser.findUnique({ where: { id: BigInt(customerB) } })).toMatchObject({ pointsBalance: 20n, isBlocked: false });
    expect(await prisma.botUser.findUnique({ where: { id: BigInt(customerA) } })).toMatchObject({ pointsBalance: 75n, isBlocked: false });
  });

  it('rejects stale, malformed and competing wallet edits and audits only committed edits', async () => {
    const botId = BigInt(botA);
    const { id } = await prisma.botUser.create({ data: { botId, telegramUserId: 102n, pointsBalance: 100n } });
    const edit = (body: object) => request('ACCOUNTANT', `admin/users/${id}`, 'PATCH', {
      requestId: randomUUID(), kind: 'ADJUSTMENT', reason: 'Điều chỉnh thử', evidence: 'QA-03', ...body });
    for (const pointsBalance of [null, '', -1, 3.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect((await edit({ pointsBalance, expectedBalance: 100 })).status).toBe(400);
    }
    expect((await edit({ pointsBalance: 120 })).status).toBe(400);
    await prisma.botUser.update({ where: { id }, data: { pointsBalance: { increment: 50n } } });
    expect((await edit({ pointsBalance: 120, expectedBalance: 100 })).status).toBe(409);
    const results = await Promise.all([120, 130].map(pointsBalance => edit({ pointsBalance, expectedBalance: 150 })));
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const final = results[0].status === 200 ? 120 : 130;
    expect((await prisma.botUser.findUniqueOrThrow({ where: { id } })).pointsBalance).toBe(BigInt(final));
    const logs = await prisma.auditLog.findMany({ where: { botId, action: 'BOT_USER_UPDATE', targetId: String(id) } });
    expect(logs).toHaveLength(1);
    expect(logs[0].metadataRedacted).toMatchObject({ pointsBalance: final, expectedBalance: 150 });
  });

  it('preserves balances, deposit history and orphaned settled transactions on deletion and rematching', async () => {
    const botId = BigInt(botA);
    const create = (telegramUserId: bigint, pointsBalance = 0n) =>
      prisma.botUser.create({ data: { botId, telegramUserId, pointsBalance } });
    const funded = await create(103n, 1n);
    const spent = await create(104n);
    const empty = await create(105n);
    expect((await request('ownerA', `admin/bots/${botId}`, 'DELETE')).status).toBe(400);
    const channel = await prisma.paymentChannel.create({ data: {
      botId, provider: 'BANK', bankBin: '970416', bankCode: 'ACB', accountNumber: '12345678', accountHolder: 'TEST',
    } });
    const payment = await prisma.paymentTransaction.create({ data: {
      botId, channelId: channel.id, provider: 'BANK', providerTxId: prefix,
      transferContent: 'deposit', occurredAt: new Date(), amountVnd: 100n, rawPayloadJson: {}, matchStatus: 'MATCHED',
    } });
    const match = () => request('ownerA', `admin/payments/transactions/${payment.id}/match?bot_id=${botId}`,
      'POST', { orderCode: 'TEST123', reason: 'Already settled' });
    expect((await match()).status).toBe(409);
    await prisma.walletDeposit.create({ data: {
      channelId: channel.id, botUserId: spent.id, transactionId: payment.id, amountVnd: 100n,
    } });
    for (const user of [funded, spent]) {
      expect((await request('ownerA', `admin/users/${user.id}`, 'DELETE')).status).toBe(400);
    }
    const bulk = await request('ownerA', 'admin/users/bulk-delete', 'POST', {
      botId: botA, ids: [funded, spent, empty].map(u => Number(u.id)),
    });
    expect(await bulk.json()).toMatchObject({ deleted: 1, skipped: 2 });
    expect(await prisma.botUser.findUnique({ where: { id: empty.id } })).toBeNull();
    expect(await prisma.walletDeposit.findUnique({ where: { transactionId: payment.id } })).toBeTruthy();
    expect((await match()).status).toBe(409);
  });

  it('advertises order actions only to accounting roles in the selected bot', async () => {
    for (const role of ['ownerA', 'ACCOUNTANT', 'SUPPORT']) {
      const response = await request(role, `admin/orders?bot_id=${botA}`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ canEditStatus: role !== 'SUPPORT' });
    }
    expect((await request('ownerB', `admin/orders?bot_id=${botA}`)).status).toBe(403);
  });

  it('scopes both exports, dashboard, and audit rows and action filters', async () => {
    for (const endpoint of ['admin/exports/orders.csv', 'admin/exports/users.csv', 'admin/dashboard']) {
      expect((await request('ownerA', `${endpoint}?bot_id=${botB}`)).status).toBe(403);
      expect((await request('SUPPORT', `${endpoint}?bot_id=${botA}`)).status).toBe(403);
      expect((await request('ACCOUNTANT', `${endpoint}?bot_id=${botA}`)).status).toBe(200);
      expect((await request('ownerA', `${endpoint}?bot_id=${botA}`)).status).toBe(200);
    }
    expect((await request('ownerA', `admin/audit-logs?bot_id=${botB}`)).status).toBe(403);
    expect((await request('ACCOUNTANT', 'admin/audit-logs')).status).toBe(403);
    for (const query of ['', '?bot_id=all', `?bot_id=${botA}`]) {
      const response = await request('ownerA', `admin/audit-logs${query}`);
      expect(response.status).toBe(200);
      const logs = await response.json();
      expect(logs.items.length).toBeGreaterThan(0);
      expect(logs.items.every((item: { botId: number }) => item.botId === botA)).toBe(true);
      expect(logs.actions.some((action: string) => action.startsWith(auditB))).toBe(false);
    }
    const global = await request('super', `admin/audit-logs?action=${auditB}`);
    expect(global.status).toBe(200);
    expect((await global.json()).items[0].botId).toBe(botB);
  });

  it('applies catalog role and bot checks to reads, writes, and mixed-bot reorder', async () => {
    const category = (id: number) => `admin/categories/${id}`;
    expect((await request('ownerA', `admin/categories?bot_id=${botB}`)).status).toBe(403);
    expect((await request('ownerA', category(categoryB), 'PATCH', { name: 'wrong' })).status).toBe(403);
    expect((await request('ownerA', category(categoryB), 'DELETE')).status).toBe(403);
    expect((await request('ownerA', `admin/categories/banner?bot_id=${botB}`, 'POST')).status).toBe(403);
    expect((await request('ownerA', 'admin/categories/reorder', 'POST', { botId: botA, orderedIds: [categoryA, categoryB] })).status).toBe(403);
    expect(await prisma.category.findUnique({ where: { id: BigInt(categoryA) } })).toMatchObject({ sortOrder: 10 });
    expect((await request('INVENTORY', category(categoryA), 'PATCH', { name: 'Updated' })).status).toBe(200);
    expect((await request('INVENTORY', 'admin/categories/reorder', 'POST', { botId: botA, orderedIds: [categoryA] })).status).toBe(201);
    expect((await request('INVENTORY', 'admin/categories', 'POST', { botId: botB, name: 'Denied' })).status).toBe(403);
    expect((await request('SUPPORT', category(categoryA), 'PATCH', { name: 'Denied' })).status).toBe(403);
    expect((await request('INVENTORY', `admin/orders?bot_id=${botA}`)).status).toBe(403);
    expect((await request('INVENTORY', `admin/tickets?bot_id=${botA}`)).status).toBe(403);
    expect((await request('SUPPORT', `admin/tickets?bot_id=${botA}`)).status).toBe(200);
  });

  it('delegates, revokes, and restores staff access without changing system-level accounts', async () => {
    const staff = (id?: number, botId = botA) => `admin/staff${id ? `/${id}` : ''}?bot_id=${botId}`;
    const username = `${prefix}_new_staff`;
    const allowed = { username, password, permissions: [{ botId: botA, role: 'SUPPORT' }] };
    expect((await request('ownerA', 'admin/staff')).status).toBe(403);
    expect((await request('ownerA', staff(undefined, botB))).status).toBe(403);
    expect((await request('ownerA', staff(), 'POST', { ...allowed, isSuperAdmin: true })).status).toBe(403);
    expect((await request('ownerA', staff(), 'POST', { ...allowed, permissions: [{ botId: botA, role: 'OWNER' }] })).status).toBe(403);
    expect((await request('ownerA', staff(), 'POST', { ...allowed, permissions: [{ botId: botB, role: 'SUPPORT' }] })).status).toBe(403);
    const created = await request('ownerA', staff(), 'POST', allowed);
    expect(created.status).toBe(201);
    const { id } = await created.json();
    const directory = await request('ownerA', staff());
    expect(directory.status).toBe(200);
    const employees = await directory.json();
    expect(employees.map((employee: { username: string }) => employee.username)).toContain(username);
    expect(employees.every((employee: { permissions: { botId: number }[] }) =>
      employee.permissions.length === 1 && employee.permissions[0].botId === botA)).toBe(true);
    await login('new_staff');
    expect((await request('new_staff', staff())).status).toBe(403);
    expect((await request('new_staff', `admin/users/${customerA}`)).status).toBe(200);
    expect((await request('ownerA', staff(id), 'PATCH', { password: 'change-attempt' })).status).toBe(403);
    expect((await request('ownerA', staff(Number(ownerA)), 'DELETE')).status).toBe(403);
    expect((await request('ownerA', staff(Number(ownerB)), 'DELETE')).status).toBe(403);
    expect((await request('ownerA', staff(id), 'DELETE')).status).toBe(200);
    expect((await request('new_staff', `admin/users/${customerA}`)).status).toBe(403);
    expect((await request('new_staff', 'admin/bots', 'POST', { name: 'Denied', token: 'sample-test-token' })).status).toBe(403);
    const grant = await request('ownerA', `admin/staff/grants?bot_id=${botA}`, 'POST', { username, role: 'INVENTORY' });
    expect(grant.status).toBe(201);
    expect((await request('new_staff', `admin/users/${customerA}`)).status).toBe(403);
    expect((await request('new_staff', `admin/categories/${categoryA}`, 'PATCH', { name: 'Granted' })).status).toBe(200);
    expect((await request('ownerA', staff(id), 'PATCH', { permissions: [{ botId: botA, role: 'ACCOUNTANT' }] })).status).toBe(200);
    expect((await request('new_staff', `admin/categories/${categoryA}`, 'PATCH', { name: 'Rejected' })).status).toBe(403);
    expect((await request('new_staff', `admin/dashboard?bot_id=${botA}`)).status).toBe(200);
    const subscription = await request('ownerA', 'admin/account/subscription');
    expect(subscription.status).toBe(200);
    expect((await subscription.json()).usage).toMatchObject({ botsCount: 1, staffCount: 4 });
    expect((await request('ownerA', 'admin/account/subscription', 'PATCH', { planCode: 'PREMIUM' })).status).toBe(403);
    const planChange = await request('super', `admin/staff/${ownerA}`, 'PATCH', { planCode: 'PREMIUM' });
    expect(planChange.status).toBe(200);
    expect((await planChange.json()).planCode).toBe('PREMIUM');
    expect((await request('super', `admin/staff/${ownerB}`, 'PATCH', { isActive: false })).status).toBe(200);
    expect((await request('ownerB', `admin/bots/${botB}/runtime`)).status).toBe(401);
  });
});
