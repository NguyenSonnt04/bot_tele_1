import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { HttpError } from 'grammy';
import { AccountStatus, OrderStatus, StockMode } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { AuditService } from '../common/audit/audit.service';
import { ProductsService } from '../modules/products/products.service';
import { AccountsService } from '../modules/accounts/accounts.service';
import { OrdersService } from '../modules/orders/orders.service';
import { TicketsService } from '../modules/tickets/tickets.service';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import { TelegramManagerService } from '../modules/telegram/telegram-manager.service';

describe('P0 Inventory, Concurrency (K02), Bulk Import (K03) & Warranty 1-1 E2E', () => {
  const prisma = new PrismaService();
  const config = new ConfigService();
  const crypto = new CryptoService(config);
  const audit = new AuditService(prisma);
  const productsService = new ProductsService(prisma, crypto, audit);
  const accountsService = new AccountsService(
    prisma,
    crypto,
    audit,
    productsService,
  );
  const ordersService = new OrdersService(prisma, crypto, audit, config);
  const ticketsService = new TicketsService(prisma, crypto);

  let adminId: bigint;
  let testBotId: bigint;
  let testCategoryId: bigint;
  let testUserId: bigint;
  let k02ProductId: bigint;
  let k03ProductId: bigint;

  beforeAll(async () => {
    await prisma.$connect();

    const admin = await prisma.adminUser.findFirstOrThrow({ where: { isSuperAdmin: true, isActive: true } });
    adminId = admin.id;

    const bot = await prisma.bot.create({
      data: {
        name: `__E2E_TEST_BOT_${Date.now()}`,
        tokenEncrypted: crypto.encrypt('TEST_TOKEN_DO_NOT_USE'),
        webhookSecret: 'e2e_secret',
        isActive: true,
      },
    });
    testBotId = bot.id;

    const cat = await prisma.category.create({
      data: {
        botId: testBotId,
        name: 'E2E Category',
        isActive: true,
      },
    });
    testCategoryId = cat.id;

    const user = await prisma.botUser.create({
      data: {
        botId: testBotId,
        telegramUserId: BigInt(900_000_000 + Math.floor(Math.random() * 99_999)),
        username: 'e2e_tester',
        firstName: 'E2E',
      },
    });
    testUserId = user.id;

    const p1 = await productsService.create(
      {
        botId: Number(testBotId),
        categoryId: Number(testCategoryId),
        name: 'K02 Concurrency Product',
        priceVnd: 45000,
        stockMode: StockMode.ACCOUNT_POOL,
        warrantyCode: 'BH2D',
        warrantyHours: 48,
      },
      adminId,
    );
    k02ProductId = p1.id;

    const p2 = await productsService.create(
      {
        botId: Number(testBotId),
        categoryId: Number(testCategoryId),
        name: 'K03 Bulk 10k Product',
        priceVnd: 25000,
        stockMode: StockMode.ACCOUNT_POOL,
      },
      adminId,
    );
    k03ProductId = p2.id;
  }, 30_000);

  afterAll(async () => {
    if (testBotId) {
      // Clean up all test rows in dependency-safe order
      await prisma.ticketMessage.deleteMany({ where: { ticket: { botId: testBotId } } });
      await prisma.ticket.deleteMany({ where: { botId: testBotId } });
      await prisma.jobOutbox.deleteMany({ where: { botId: testBotId } });
      await prisma.auditLog.deleteMany({ where: { botId: testBotId } });
      await prisma.productAccount.deleteMany({ where: { botId: testBotId } });
      await prisma.order.deleteMany({ where: { botId: testBotId } });
      await prisma.restockSubscription.deleteMany({ where: { botId: testBotId } });
      await prisma.product.deleteMany({ where: { botId: testBotId } });
      await prisma.category.deleteMany({ where: { botId: testBotId } });
      await prisma.botUser.deleteMany({ where: { botId: testBotId } });
      await prisma.bot.delete({ where: { id: testBotId } });
    }
    await prisma.$disconnect();
  }, 30_000);

  it('reveals one page in a single transaction and audits each account without logging its contents', async () => {
    const productId = (await prisma.product.create({ data: { botId: testBotId, name: 'Reveal page', priceVnd: 10000 } })).id;
    const lines = Array.from({ length: 50 }, (_, i) => `reveal-${productId}-${i}|private-value`);
    await accountsService.addBulk(productId, { rawText: lines.join('\n') }, adminId);
    const ids = (await accountsService.listForProduct(adminId, { productId })).items.map(row => row.id);
    await prisma.productAccount.update({ where: { id: ids[0] }, data: { status: 'SOLD', soldAt: new Date() } });
    const logs = () => prisma.auditLog.findMany({
      where: { botId: testBotId, action: 'ACCOUNT_REVEAL', targetId: { in: ids.map(String) } },
    });
    await expect(accountsService.revealMany(k02ProductId, ids, adminId)).rejects.toMatchObject({ status: 404 });
    expect(await logs()).toHaveLength(0);
    const result = await accountsService.revealMany(productId, ids, adminId, '127.0.0.1');
    expect(result.map(row => row.credential)).toEqual(lines);
    const entries = await logs();
    expect(entries).toHaveLength(50);
    expect(new Set(entries.map(entry => entry.targetId))).toEqual(new Set(ids.map(String)));
    expect(entries.every(entry => entry.ipAddress === '127.0.0.1' && !JSON.stringify(entry.metadataRedacted).includes('private-value'))).toBe(true);
  });

  it('deletes only available unassigned accounts and rolls back mixed or stale selections', async () => {
    const product = await prisma.product.create({ data: { botId: testBotId, name: 'Safe removal', priceVnd: 10000 } });
    const productId = product.id;
    const list = () => accountsService.listForProduct(adminId, { productId });
    const states = ['AVAILABLE', 'AVAILABLE', 'RESERVED', 'SOLD', 'WARRANTY_REPLACED', 'DEFECTIVE', 'AVAILABLE'] as const;
    await accountsService.addBulk(productId, {
      rawText: states.map((_, i) => `removal-${productId}-${i}`).join('\n'),
    }, adminId);
    const rows = (await list()).items;
    const ids = rows.map(row => row.id);
    for (let i = 2; i < states.length; i++) {
      await prisma.productAccount.update({
        where: { id: ids[i] }, data: { status: states[i], soldAt: i >= 3 ? new Date() : null },
      });
    }
    expect((await list()).items.map(row => row.canDelete)).toEqual([true, true, false, false, false, false, false]);
    const auditCount = () => prisma.auditLog.count({
      where: { botId: testBotId, action: 'ACCOUNT_DELETE', targetId: { in: ids.map(String) } },
    });
    for (const id of ids.slice(2)) {
      await expect(accountsService.removeMany(productId, [ids[0], id], adminId)).rejects.toThrow('#' + id);
      await expect(accountsService.remove(id, adminId)).rejects.toMatchObject({ status: 409 });
    }
    await expect(accountsService.removeMany(k02ProductId, [ids[0]], adminId)).rejects.toMatchObject({ status: 409 });
    expect(await auditCount()).toBe(0);
    expect((await list()).summary.total).toBe(states.length);
    await expect(accountsService.removeMany(productId, ids.slice(0, 2), adminId)).resolves.toEqual({ deletedCount: 2 });
    expect(await auditCount()).toBe(2);
    const remaining = await list();
    expect(remaining.items.map(row => row.id)).toEqual(ids.slice(2));
    expect(remaining.summary).toMatchObject({ total: 5, available: 1, reserved: 1, sold: 1 });
    const fresh = await accountsService.addSingle(productId, { credential: 'safe-remove-single' }, adminId);
    await expect(accountsService.remove(fresh.account.id, adminId)).resolves.toEqual({ deleted: true });
  });

  it('applies import criteria to history, current stock and the batch without changing the delivered value', async () => {
    const product = await prisma.product.create({ data: { botId: testBotId, name: 'Import rules', priceVnd: 10000 } });
    const id = product.id;
    const login = { duplicateCriterion: 'LOGIN', duplicateCaseSensitive: false } as const;
    const first = await accountsService.addSingle(id, { credential: 'Example@demo.test:old' }, adminId);
    await prisma.productAccount.update({
      where: { id: first.account.id }, data: { status: 'SOLD', soldAt: new Date() },
    });
    const credential = 'example@demo.test|New';
    await expect(accountsService.addSingle(id, { ...login, credential }, adminId)).rejects.toThrow('trùng');
    const shared = await accountsService.addBulk(id, {
      ...login, duplicateScope: 'UNSOLD', rawText: '  ' + credential + '  \nEXAMPLE@demo.test;other\n\n',
    }, adminId);
    expect(shared).toMatchObject({ added: 1, skippedDuplicates: 1, skippedEmpty: 2 });
    const stored = await prisma.productAccount.findFirstOrThrow({ where: { productId: id, status: 'AVAILABLE' } });
    expect(crypto.decrypt(stored.credentialEncrypted)).toBe(credential);
    expect(stored.credentialHash).toBe(crypto.hashCredential(credential));
    await expect(accountsService.addBulk(id, {
      ...login, duplicateScope: 'UNSOLD', rawText: 'Example@demo.test:third',
    }, adminId)).resolves.toMatchObject({ added: 0, skippedDuplicates: 1 });
    await expect(accountsService.addBulk(id, {
      ...login, duplicateScope: 'BATCH', rawText: 'Example@demo.test:third\nexample@demo.test:fourth',
    }, adminId)).resolves.toMatchObject({ added: 1, skippedDuplicates: 1 });
    await expect(accountsService.addSingle(id, {
      duplicateScope: 'BATCH', credential: 'Example@demo.test:old',
    }, adminId)).rejects.toThrow('trùng');
    await expect(accountsService.addSingle(id, {
      ...login, duplicateCaseSensitive: true, credential: 'EXAMPLE@demo.test:Case',
    }, adminId)).resolves.toMatchObject({ added: 1 });
  });

  it.each([
    { options: { duplicateCriterion: 'EMAIL' }, first: 'mail=A@demo.test|1', same: 'a@demo.test:2', other: 'b@demo.test:3', repeat: 'B@demo.test:4', bad: 'no-address' },
    { options: { duplicateCriterion: 'FIELD', duplicateDelimiter: '||', duplicateFieldIndex: 2 },
      first: 'one||ALPHA||1', same: 'two||alpha||2', other: 'three||beta||3', repeat: 'four||BETA||4', bad: 'one' },
    { options: { duplicateCriterion: 'JSON', duplicateJsonKey: 'user.id' },
      first: '{"user":{"id":"ALPHA"}}', same: '{"user":{"id":"alpha"},"v":2}', other: '{"user":{"id":"beta"}}', repeat: '{"user":{"id":"BETA"}}', bad: '{"user":{}}' },
    { options: { duplicateCriterion: 'REGEX', duplicatePattern: 'ref=([a-z]+)' },
      first: 'REF=ALPHA 1', same: 'ref=alpha 2', other: 'ref=beta 3', repeat: 'ref=BETA 4', bad: 'ref=123' },
  ] as const)('compares $options.duplicateCriterion against real inventory without exposing or replacing content', async ({ options, first, same, other, repeat, bad }) => {
    const product = await prisma.product.create({ data: { botId: testBotId, name: options.duplicateCriterion, priceVnd: 10000 } });
    const id = product.id;
    const rules = { ...options, duplicateCaseSensitive: false };
    await accountsService.addSingle(id, { credential: 'legacy-' + id }, adminId);
    await accountsService.addSingle(id, { ...rules, credential: first }, adminId);
    await expect(accountsService.addSingle(id, { ...rules, credential: same }, adminId)).rejects.toThrow('trùng');
    await expect(accountsService.addBulk(id, { ...rules, rawText: other + '\n\n' + bad }, adminId)).rejects.toThrow('Dòng 3');
    await expect(accountsService.addBulk(id, {
      ...rules, rawText: other + '\n' + same, duplicateAction: 'ABORT',
    }, adminId)).rejects.toThrow('dừng cả lô');
    expect(await prisma.productAccount.count({ where: { productId: id } })).toBe(2);
    const result = await accountsService.addBulk(id, { ...rules, rawText: [same, other, repeat].join('\n') }, adminId);
    expect(result).toMatchObject({ added: 1, skippedDuplicates: 2 });
    const stored = await prisma.productAccount.findFirstOrThrow({ where: { productId: id }, orderBy: { id: 'desc' } });
    expect(crypto.decrypt(stored.credentialEncrypted)).toBe(other);
  });

  it('compares sold history separately from available and reserved records, including warranty deliveries', async () => {
    const product = await prisma.product.create({ data: { botId: testBotId, name: 'History', priceVnd: 10000 } });
    const statuses = ['AVAILABLE', 'RESERVED', 'SOLD', 'WARRANTY_REPLACED', 'DEFECTIVE'] as const;
    for (const status of statuses) {
      const { account } = await accountsService.addSingle(product.id, { credential: status + '@scope.test:old' }, adminId);
      await prisma.productAccount.update({ where: { id: account.id }, data: {
        status, soldAt: status === 'AVAILABLE' || status === 'RESERVED' ? null : new Date(),
      } });
    }
    const result = await accountsService.addBulk(product.id, {
      rawText: statuses.map(status => status + '@scope.test:new').join('\n'),
      duplicateCriterion: 'EMAIL', duplicateScope: 'SOLD',
    }, adminId);
    expect(result).toMatchObject({ added: 2, skippedDuplicates: 3 });
    const inserted = await prisma.productAccount.findMany({ where: { productId: product.id }, orderBy: { id: 'desc' }, take: 2 });
    expect(inserted.map(row => crypto.decrypt(row.credentialEncrypted))).toEqual(['RESERVED@scope.test:new', 'AVAILABLE@scope.test:new']);
  });

  it('aborts mixed batches before writes or notifications for both existing and intra-batch matches', async () => {
    const product = await prisma.product.create({ data: { botId: testBotId, name: 'Abort imports', priceVnd: 10000 } });
    await accountsService.addSingle(product.id, { credential: 'Existing:old' }, adminId);
    const jobs = () => prisma.jobOutbox.count({ where: { botId: testBotId } });
    const before = await jobs();
    for (const rawText of ['valid:one\nexisting:other', 'valid:one\nVALID|two', 'valid:one\nvalid:one']) {
      await expect(accountsService.addBulk(product.id, {
        rawText, duplicateCriterion: 'LOGIN', duplicateCaseSensitive: false, duplicateAction: 'ABORT', notifyRestock: true,
      }, adminId)).rejects.toThrow('dừng cả lô');
    }
    expect(await prisma.productAccount.count({ where: { productId: product.id } })).toBe(1);
    expect(await jobs()).toBe(before);
  });

  it('keeps multi-line shared content distinct and supports case-insensitive full matches', async () => {
    const product = await prisma.product.create({ data: {
      botId: testBotId, name: 'Shared import rules', priceVnd: 10000, stockMode: 'INFINITE',
    } });
    const add = (credential: string, duplicateCaseSensitive = true) =>
      accountsService.addSingle(product.id, { credential, duplicateCaseSensitive }, adminId);
    await add('note\nLine A');
    await add('note\nLine B');
    await expect(add('  note\nLine B  ')).rejects.toThrow('trùng');
    await expect(add('NOTE\nline b', false)).rejects.toThrow('trùng');
    await expect(add('NOTE\nline b')).resolves.toMatchObject({ added: 1 });
  });

  it('rejects duplicate shared stock when switching to private inventory, including concurrent switches', async () => {
    const shared = () => prisma.product.create({ data: {
      botId: testBotId, name: 'Shared', priceVnd: 10000, stockMode: 'INFINITE',
    } });
    const activate = (id: bigint) => productsService.update(id, { stockMode: 'ACCOUNT_POOL' }, adminId);
    const first = await shared();
    const second = await shared();
    const key = 'switch-' + first.id;
    await accountsService.addSingle(first.id, { credential: key }, adminId);
    await accountsService.addSingle(second.id, { credential: key }, adminId);
    const results = await Promise.allSettled([activate(first.id), activate(second.id)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    const third = await shared();
    await accountsService.addSingle(third.id, { credential: key + '-local\nA' }, adminId);
    await accountsService.addSingle(third.id, { credential: key + '-local\nB' }, adminId);
    await expect(activate(third.id)).rejects.toMatchObject({ status: 409 });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: third.id } })).stockMode).toBe('INFINITE');
  });

  it('omits encrypted shared content from product mutation responses', async () => {
    const product = await productsService.create({
      botId: Number(testBotId), name: 'Shared response', priceVnd: 10000, stockMode: 'INFINITE', infiniteContent: 'fixture',
    }, adminId);
    expect(product).not.toHaveProperty('infiniteContentEncrypted');
    expect(await productsService.update(product.id, { infiniteContent: 'new fixture' }, adminId))
      .not.toHaveProperty('infiniteContentEncrypted');
    expect((await productsService.getById(product.id, adminId)).infiniteContent).toBe('new fixture');
  });

  it('does not allocate shared inventory for an old unreserved pool invoice', async () => {
    const product = await prisma.product.create({ data: {
      botId: testBotId, name: 'Changed mode', priceVnd: 10000, stockMode: 'INFINITE',
    } });
    await accountsService.addSingle(product.id, { credential: 'shared-' + product.id }, adminId);
    const order = await prisma.order.create({ data: {
      botId: testBotId, botUserId: testUserId, productId: product.id, orderCode: 'OLD' + product.id,
      quantity: 1, totalVnd: 10000, unitPriceVnd: 10000, status: 'PENDING_PAYMENT',
      productSnapshotJson: { stockMode: 'ACCOUNT_POOL', checkout: { reserveStock: false } },
    } });
    await expect(ordersService.confirmManualPayment(order.id, adminId)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.productAccount.count({ where: { productId: product.id, status: 'AVAILABLE' } })).toBe(1);
    expect(await prisma.productAccount.count({ where: { orderId: order.id } })).toBe(0);
  });

  it('retries only a colliding order code without charging or allocating twice', async () => {
    const product = await prisma.product.create({ data: { botId: testBotId, name: 'Retry', priceVnd: 10000 } });
    const user = await prisma.botUser.create({ data: { botId: testBotId, telegramUserId: 9939281n, pointsBalance: 30000 } });
    await accountsService.addBulk(product.id, { rawText: [1, 2, 3].map(i => 'retry-' + product.id + '-' + i).join('\n') }, adminId);
    const params = { botId: testBotId, botUserId: user.id, productId: product.id, quantity: 1, quotedUnitPriceVnd: 10000n };
    const first = await ordersService.createAndPayWithBalance({ ...params, idempotencyKey: 'collision-a' });
    const generator = vi.spyOn(ordersService as unknown as { generateOrderCode(botId: bigint): string }, 'generateOrderCode')
      .mockReturnValueOnce(first.order.orderCode);
    try {
      const buy = () => ordersService.createAndPayWithBalance({ ...params, idempotencyKey: 'collision-b' });
      const second = await buy();
      expect((await buy()).order.id).toBe(second.order.id);
      await expect(ordersService.createAndPayWithBalance({ ...params, idempotencyKey: 'collision-b', quantity: 2 }))
        .rejects.toMatchObject({ status: 409 });
      await expect(ordersService.createAndPayWithBalance({ ...params, idempotencyKey: 'collision-b', quotedUnitPriceVnd: 5000n }))
        .rejects.toMatchObject({ status: 409 });
      expect(second.order.orderCode).not.toBe(first.order.orderCode);
      expect(generator).toHaveBeenCalledTimes(2);
      expect((await prisma.botUser.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(10000n);
      expect(await prisma.productAccount.count({ where: { productId: product.id, status: 'SOLD' } })).toBe(2);
      expect(await prisma.order.count({ where: { productId: product.id } })).toBe(2);
    } finally {
      generator.mockRestore();
    }
  });

  it('keeps legacy test reservations out of fulfillment and releases all held items on cancel', async () => {
    const p = await prisma.product.create({ data: { botId: testBotId, name: 'Hold only', priceVnd: 10000 } });
    await accountsService.addBulk(p.id, { rawText: 'hold-only@example.com:key', checkDuplicate: true }, adminId);
    const order = await ordersService.createAndReserve({
      botId: testBotId, botUserId: testUserId, productId: p.id, quantity: 1,
    });
    const filter = { botId: testBotId, search: order.orderCode };
    expect((await ordersService.list(adminId, filter)).pagination.total).toBe(1);
    await prisma.order.update({ where: { id: order.id }, data: { productSnapshotJson: { testOnly: true } } });
    await expect(ticketsService.createCustomerTicket({
      botId: testBotId, botUserId: testUserId, orderId: order.id, subject: 'legacy', message: 'help',
    })).rejects.toMatchObject({ status: 404 });
    const sales = await ordersService.list(adminId, filter);
    expect(sales.pagination.total).toBe(0);
    expect((await ordersService.getById(order.id, adminId)).statusOptions).toEqual(['CANCELLED']);
    await expect(ordersService.confirmManualPayment(order.id, adminId)).rejects.toThrow('Đơn thử');
    await ordersService.cancelOrder(order.id, adminId);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).availableCount).toBe(1);
  });

  it.each(['lost lease', 'transport timeout', 'process kill'])('does not resend credentials after an ambiguous Telegram result (%s)', async scenario => {
    const botId = testBotId;
    const product = await prisma.product.create({ data: { botId, name: 'Delivery recovery', priceVnd: 10000 } });
    await accountsService.addSingle(product.id, { credential: 'recovery-' + product.id }, adminId);
    const order = await ordersService.createAndReserve({
      botId, botUserId: testUserId, productId: product.id, quantity: 1,
    });
    await ordersService.confirmManualPayment(order.id, adminId, 'E2E recovery');
    const readJob = () => prisma.jobOutbox.findFirstOrThrow({
      where: { botId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(order.id) } },
    });
    const initial = await readJob();
    const sendMessage = vi.fn(async () => {
      if (scenario === 'transport timeout') throw new HttpError('timeout', new Error('no response'));
      // Simulate a successful send whose worker can no longer commit the DONE transition.
      await prisma.jobOutbox.update({ where: { id: initial.id }, data: { nextRunAt: new Date(0) } });
    });
    const manager = { getOrCreateBot: async () => ({ api: { sendMessage } }) } as unknown as TelegramManagerService;
    const worker = new OutboxWorker(prisma, crypto, manager);
    if (scenario === 'process kill') {
      const child = fork(resolve(__dirname, 'delivery-crash-child.cjs'),
        [String(initial.id), String(botId), String(product.id)],
        { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      await new Promise<void>((done, fail) => {
        let accepted = false;
        const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
        child.once('message', message => {
          accepted = message === 'received';
          child.kill('SIGKILL');
        });
        child.once('error', error => { clearTimeout(timer); fail(error); });
        child.once('exit', code => {
          clearTimeout(timer);
          if (accepted) done();
          else fail(new Error('Delivery child stopped before mock receipt, exit ' + code));
        });
      });
      expect(await readJob()).toMatchObject({ status: 'PROCESSING', attempts: 1 });
      await prisma.jobOutbox.update({ where: { id: initial.id }, data: { nextRunAt: new Date(0) } });
    } else {
      await worker['processOne'](initial);
    }
    const recovered = await readJob();
    if (scenario !== 'transport timeout') {
      expect(recovered.status).toBe('PROCESSING');
      const restarted = new OutboxWorker(prisma, crypto, manager);
      await Promise.all([worker['processOne'](recovered), restarted['processOne'](recovered)]);
    }
    expect(sendMessage).toHaveBeenCalledTimes(scenario === 'process kill' ? 0 : 1);
    expect(await readJob()).toMatchObject({ status: 'FAILED', lastError: expect.stringContaining('Kiểm tra trước khi gửi lại') });
    await expect(ordersService.retryDelivery(order.id, adminId)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: 'PAID', deliveredAt: null });
    expect(await prisma.productAccount.findMany({ where: { productId: product.id } })).toMatchObject([
      { orderId: order.id, status: 'SOLD' },
    ]);
  }, 25000);

  it('refuses an available row with prior issue evidence without touching money or stock', async () => {
    const botId = testBotId;
    const product = await prisma.product.create({ data: { botId, name: 'Old sale', priceVnd: 10000n } });
    const user = await prisma.botUser.create({ data: { botId, telegramUserId: 8999000017n, pointsBalance: 10000n } });
    await accountsService.addSingle(product.id, { credential: 'old-sale-' + product.id }, adminId);
    const soldAt = new Date();
    await prisma.productAccount.updateMany({ where: { productId: product.id }, data: { soldAt } });
    const params = { botId, botUserId: user.id, productId: product.id, quantity: 1, quotedUnitPriceVnd: 10000n };
    await expect(ordersService.createAndPayWithBalance(params)).rejects.toMatchObject({ status: 409 });
    await expect(ordersService.createAndReserve(params)).rejects.toMatchObject({ status: 409 });
    expect((await prisma.botUser.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(10000n);
    expect(await prisma.order.count({ where: { productId: product.id } })).toBe(0);
    expect(await prisma.productAccount.findFirstOrThrow({ where: { productId: product.id } }))
      .toMatchObject({ orderId: null, soldAt });
  });

  it.each(['one wallet', 'last item', 'process crash'] as const)('preserves money and stock at checkout (%s)', async scenario => {
    const botId = testBotId;
    const product = await prisma.product.create({ data: { botId, name: scenario, priceVnd: 100000n } });
    const stock = scenario === 'one wallet' ? 20 : 1;
    await accountsService.addBulk(product.id, {
      rawText: Array.from({ length: stock }, (_, i) => 'money-race-' + product.id + '-' + i).join('\n'),
    }, adminId);
    const buyers = await prisma.botUser.createManyAndReturn({ data: Array.from({ length: scenario === 'last item' ? 2 : 1 },
      (_, i) => ({ botId, telegramUserId: 8100000000n + product.id * 10n + BigInt(i), pointsBalance: 100000n })) });
    const productId = product.id;
    const buy = (botUserId: bigint, idempotencyKey: string) => ordersService.createAndPayWithBalance({
      botId, botUserId, productId, quantity: 1, quotedUnitPriceVnd: 100000n, idempotencyKey,
    });
    const debits = () => prisma.$queryRaw<{ order_id: bigint; delta_vnd: bigint }[]>`
      SELECT order_id, delta_vnd FROM wallet_ledger WHERE bot_id = ${botId}
      AND bot_user_id = ANY(${buyers.map(buyer => buyer.id)}::bigint[]) AND kind = 'TELEGRAM_PURCHASE'`;
    if (scenario === 'process crash') {
      const child = fork(resolve(__dirname, 'checkout-crash-child.cjs'), [String(botId), String(buyers[0].id), String(productId)],
        { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      await new Promise<void>((done, fail) => {
        let debited = false;
        const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
        child.once('message', message => { debited = message === 'debited'; child.kill('SIGKILL'); });
        child.once('error', error => { clearTimeout(timer); fail(error); });
        child.once('exit', code => {
          clearTimeout(timer);
          if (debited) done();
          else fail(new Error('Payment child stopped before the uncommitted debit, exit ' + code));
        });
      });
      expect(await debits()).toEqual([]);
      expect(await prisma.order.count({ where: { productId } })).toBe(0);
      expect(await prisma.productAccount.count({ where: { productId, status: 'AVAILABLE' } })).toBe(1);
      expect(await prisma.botUser.findUniqueOrThrow({ where: { id: buyers[0].id } })).toMatchObject({ pointsBalance: 100000n });
    }
    const results = await Promise.allSettled(Array.from({ length: scenario === 'one wallet' ? 20 : buyers.length },
      (_, i) => buy(buyers[i % buyers.length].id, scenario === 'process crash' ? 'crash-checkout-' + productId : 'race-' + productId + '-' + i)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ status: 409 });
    const [paid] = await prisma.order.findMany({ where: { productId } });
    expect(paid.status).toBe('PAID');
    expect(await prisma.order.count({ where: { productId } })).toBe(1);
    expect(await debits()).toEqual([{ order_id: paid.id, delta_vnd: -100000n }]);
    expect(await prisma.productAccount.count({ where: { productId, orderId: paid.id, status: 'SOLD' } })).toBe(1);
    expect(await prisma.productAccount.count({ where: { productId, status: 'AVAILABLE' } })).toBe(stock - 1);
    for (const buyer of buyers) {
      expect((await prisma.botUser.findUniqueOrThrow({ where: { id: buyer.id } })).pointsBalance)
        .toBe(paid.botUserId === buyer.id ? 0n : 100000n);
    }
    expect(await prisma.jobOutbox.count({ where: { botId, jobType: 'DELIVER_ORDER',
      payloadJson: { path: ['orderId'], equals: String(paid.id) } } })).toBe(1);
    await expect(ordersService.recordStatus(paid.id, adminId, 'PAID', 'REFUNDED')).rejects.toMatchObject({ status: 409 });
  }, 30000);

  it('prevents concurrent delivery by two different jobs for the same order', async () => {
    const botId = testBotId;
    const product = await prisma.product.create({ data: { botId, name: 'Competing jobs', priceVnd: 10000 } });
    await accountsService.addSingle(product.id, { credential: 'double-job-' + product.id }, adminId);
    const order = await ordersService.createAndReserve({ botId, botUserId: testUserId, productId: product.id, quantity: 1 });
    await ordersService.confirmManualPayment(order.id, adminId, 'E2E duplicate jobs');
    const initial = await prisma.jobOutbox.findFirstOrThrow({ where: { botId, jobType: 'DELIVER_ORDER',
      payloadJson: { path: ['orderId'], equals: String(order.id) } } });
    const clone = await prisma.jobOutbox.create({ data: { botId, jobType: initial.jobType,
      payloadJson: initial.payloadJson as Record<string, string>, nextRunAt: new Date(0) } });
    const sendMessage = vi.fn(async () => {});
    const manager = { getOrCreateBot: async () => ({ api: { sendMessage } }) } as unknown as TelegramManagerService;
    const run = (job: typeof initial) => new OutboxWorker(prisma, crypto, manager)['processOne'](job);
    await Promise.all([run(initial), run(clone)]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: 'DELIVERED' });
    expect(await prisma.productAccount.count({ where: { orderId: order.id, status: 'SOLD' } })).toBe(1);
  });

  it('reserves the last private account for just one of 100 distinct customers', async () => {
    const botId = testBotId;
    const product = await prisma.product.create({ data: { botId, name: 'Last account', priceVnd: 15000 } });
    await accountsService.addSingle(product.id, { credential: 'last-' + botId }, adminId);
    const buyers = await prisma.botUser.createManyAndReturn({ data: Array.from({ length: 100 }, (_, i) =>
      ({ botId, telegramUserId: BigInt(4210000 + i) })) });
    const results = await Promise.allSettled(buyers.map(buyer => ordersService.createAndReserve({
      botId, botUserId: buyer.id, productId: product.id, quantity: 1,
    })));
    const wins = results.filter(r => r.status === 'fulfilled');
    expect(wins).toHaveLength(1);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ status: 409 });
    expect(await prisma.productAccount.findMany({ where: { productId: product.id } })).toMatchObject([
      { orderId: wins[0].value.id, status: 'RESERVED' },
    ]);
    expect(await prisma.order.count({ where: { productId: product.id } })).toBe(1);
  }, 30000);

  it('updates all five counters once per product across mixed batch insert, update and delete', async () => {
    const botId = testBotId;
    const products = await prisma.product.createManyAndReturn({ data: ['Left', 'Right'].map(name => ({ botId, name, priceVnd: 15000 })) });
    const ids = products.map(product => product.id);
    const statusList = ['AVAILABLE', 'RESERVED', 'SOLD', 'WARRANTY_REPLACED', 'DEFECTIVE'] as const;
    const counters = () => prisma.product.findMany({ where: { id: { in: ids } }, select: {
      availableCount: true, reservedCount: true, soldCount: true, warrantyReplacedCount: true, defectiveCount: true,
    } });
    await prisma.productAccount.createMany({ data: ids.flatMap(productId => statusList.map(status => {
      const value = 'batch-' + productId + status;
      return { botId, productId, status, credentialEncrypted: crypto.encrypt(value), credentialHash: crypto.hashCredential(value), searchHint: '' };
    })) });
    const counts = { availableCount: 1, reservedCount: 1, soldCount: 1, warrantyReplacedCount: 1, defectiveCount: 1 };
    expect(await counters()).toEqual([counts, counts]);
    await prisma.productAccount.updateMany({ where: { productId: { in: ids }, status: 'RESERVED' }, data: { status: 'SOLD' } });
    expect(await counters()).toEqual(ids.map(() => ({ ...counts, reservedCount: 0, soldCount: 2 })));
    await prisma.productAccount.deleteMany({ where: { productId: { in: ids } } });
    for (const row of await counters()) expect(Object.values(row)).toEqual([0, 0, 0, 0, 0]);
  });

  it('K02: 30 concurrent purchases for 5 last accounts reserve exactly 5 with zero oversell/deadlock', async () => {
    // Seed 5 accounts via bulk import
    const importRes = await accountsService.addBulk(
      k02ProductId,
      {
        rawText: [
          'race1@test.com:pass1',
          'race2@test.com:pass2',
          'race3@test.com:pass3',
          'race4@test.com:pass4',
          'race5@test.com:pass5',
        ].join('\n'),
        checkDuplicate: true,
      },
      adminId,
    );
    expect(importRes.added).toBe(5);

    const beforeProd = await prisma.product.findUniqueOrThrow({
      where: { id: k02ProductId },
    });
    expect(beforeProd.availableCount).toBe(5);

    // Fire 30 simultaneous createAndReserve calls
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, idx) =>
        ordersService.createAndReserve({
          botId: testBotId,
          botUserId: testUserId,
          productId: k02ProductId,
          quantity: 1,
          idempotencyKey: `race-req-${idx}`,
        }),
      ),
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(5);
    expect(rejected).toHaveLength(25);

    // Verify trigger counters and unique 1-1 account assignment
    const afterProd = await prisma.product.findUniqueOrThrow({
      where: { id: k02ProductId },
    });
    expect(afterProd.availableCount).toBe(0);
    expect(afterProd.reservedCount).toBe(5);
    expect(afterProd.soldCount).toBe(0);

    const reservedAccounts = await prisma.productAccount.findMany({
      where: { productId: k02ProductId, status: AccountStatus.RESERVED },
    });
    expect(reservedAccounts).toHaveLength(5);
    const distinctOrders = new Set(
      reservedAccounts.map((a) => a.orderId?.toString()),
    );
    expect(distinctOrders.size).toBe(5);

    // Verify idempotency: retrying an existing key returns same order without error
    const firstOrder = fulfilled[0].value;
    const retried = await ordersService.createAndReserve({
      botId: testBotId,
      botUserId: testUserId,
      productId: k02ProductId,
      quantity: 1,
      idempotencyKey: firstOrder.idempotencyKey!,
    });
    expect(retried.id).toBe(firstOrder.id);
    await expect(ordersService.createAndReserve({
      botId: testBotId, botUserId: testUserId, productId: k03ProductId, quantity: 1,
      idempotencyKey: firstOrder.idempotencyKey!,
    })).rejects.toMatchObject({ status: 409 });

    // Cancel 1 order -> releases 1 account back to AVAILABLE
    const cancelRes = await ordersService.cancelOrder(firstOrder.id, adminId);
    expect(cancelRes.releasedAccounts).toBe(1);

    // Expire 1 order -> sweep releases 1 more account back to AVAILABLE
    const secondOrder = fulfilled[1].value;
    await prisma.order.update({
      where: { id: secondOrder.id },
      data: { reservedUntil: new Date(Date.now() - 60_000) },
    });
    const expiredReleased = await ordersService.releaseExpiredReservations();
    expect(expiredReleased).toBeGreaterThanOrEqual(1);

    const midProd = await prisma.product.findUniqueOrThrow({
      where: { id: k02ProductId },
    });
    expect(midProd.availableCount).toBe(2);
    expect(midProd.reservedCount).toBe(3);

    // Confirm 3rd order -> transitions RESERVED -> SOLD + enqueues DELIVER_ORDER outbox
    const thirdOrder = fulfilled[2].value;
    const confirmRes = await ordersService.confirmManualPayment(
      thirdOrder.id,
      adminId,
      'E2E manual confirm',
    );
    expect(confirmRes.order).toMatchObject({ status: OrderStatus.PAID, deliveredAt: null, warrantyExpiresAt: null });
    expect(confirmRes.deliveredCount).toBe(1);

    const outboxJob = await prisma.jobOutbox.findFirstOrThrow({
      where: { botId: testBotId, jobType: 'DELIVER_ORDER', payloadJson: { path: ['orderId'], equals: String(thirdOrder.id) } },
    });
    const sendMessage = vi.fn(async () => {
      expect(await prisma.order.findUniqueOrThrow({ where: { id: thirdOrder.id } }))
        .toMatchObject({ status: OrderStatus.PAID, deliveredAt: null });
    });
    const manager = { getOrCreateBot: async () => ({ api: { sendMessage } }) } as unknown as TelegramManagerService;
    const worker = new OutboxWorker(prisma, crypto, manager);
    const restartedWorker = new OutboxWorker(prisma, crypto, manager);
    const activeClaim = await prisma.jobOutbox.update({
      where: { id: outboxJob.id }, data: { status: 'PROCESSING', attempts: 1, nextRunAt: new Date(Date.now() + 60_000) },
    });
    await restartedWorker['processOne'](activeClaim);
    expect(sendMessage).not.toHaveBeenCalled();
    const expiredClaim = await prisma.jobOutbox.update({
      where: { id: outboxJob.id }, data: { nextRunAt: new Date(0) },
    });
    await Promise.all([worker['processOne'](expiredClaim), restartedWorker['processOne'](expiredClaim)]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const delivered = await prisma.order.findUniqueOrThrow({ where: { id: thirdOrder.id } });
    expect(delivered.status).toBe(OrderStatus.DELIVERED);
    expect(delivered.deliveredAt).toBeInstanceOf(Date);
    expect(delivered.warrantyExpiresAt?.getTime()).toBe(delivered.deliveredAt!.getTime() + 48 * 3600_000);
    expect(await prisma.jobOutbox.findUniqueOrThrow({ where: { id: outboxJob.id } }))
      .toMatchObject({ status: 'DONE', attempts: 2 });

    // Immutability guard: editing or deleting SOLD account must fail
    const soldAcc = await prisma.productAccount.findFirstOrThrow({
      where: { orderId: thirdOrder.id, status: AccountStatus.SOLD },
    });
    await expect(
      accountsService.updateCredential(soldAcc.id, 'hacked:pass', adminId),
    ).rejects.toThrow();
    await expect(accountsService.remove(soldAcc.id, adminId)).rejects.toThrow();

    // Warranty 1-1 swap: opens ticket, swaps 1 AVAILABLE -> WARRANTY_REPLACED, old -> DEFECTIVE
    const ticket = await ticketsService.createCustomerTicket({
      botId: testBotId,
      botUserId: testUserId,
      orderId: thirdOrder.id,
      subject: 'Account checkpoint',
      message: 'Khong dang nhap duoc',
    });

    const { items: newNotices } = await ticketsService.listNotifications(adminId, testBotId, true);
    expect(newNotices).toEqual([
      expect.objectContaining({
        ticketId: ticket.id.toString(),
        orderCode: thirdOrder.orderCode,
        customerName: 'E2E',
        kind: 'NEW_REQUEST',
        preview: 'Khong dang nhap duoc',
        unread: true,
      }),
    ]);

    await ticketsService.getById(ticket.id, adminId);
    expect((await ticketsService.listNotifications(adminId, testBotId, true)).items).toEqual([]);
    const { items: readNotices } = await ticketsService.listNotifications(adminId, testBotId, false);
    expect(readNotices).toEqual([{ ...newNotices[0], unread: false }]);

    const followUp = await prisma.ticketMessage.create({
      data: { ticketId: ticket.id, senderType: 'CUSTOMER', content: 'Toi da gui them anh' },
    });
    await prisma.ticket.update({ where: { id: ticket.id }, data: { hasUnreadCustomerMsg: true } });
    expect((await ticketsService.listNotifications(adminId, testBotId, true)).items).toEqual([
      {
        ...newNotices[0],
        kind: 'CUSTOMER_MESSAGE',
        preview: followUp.content,
        sentAt: followUp.createdAt,
      },
    ]);

    const swap = (accountId: bigint) => ticketsService.swapWarrantyAccount(ticket.id, accountId, 'Checkpoint tu nguon', adminId);
    const refund = () => ordersService.recordStatus(thirdOrder.id, adminId, 'DELIVERED', 'REFUNDED');
    const setExpiry = (warrantyExpiresAt: Date | null) => prisma.order.update({
      where: { id: thirdOrder.id }, data: { warrantyExpiresAt },
    });
    await setExpiry(new Date(ticket.createdAt.getTime() - 1));
    await expect(swap(soldAcc.id)).rejects.toThrow('hết hạn bảo hành');
    expect(await prisma.productAccount.count({ where: { orderId: thirdOrder.id, status: 'SOLD' } })).toBe(1);

    // The customer reported in time but the agent is handling the ticket after expiry.
    const now = Date.now();
    await prisma.order.update({ where: { id: thirdOrder.id }, data: { deliveredAt: new Date(now - 240_000) } });
    await prisma.productAccount.update({ where: { id: soldAcc.id }, data: { soldAt: new Date(now - 240_000) } });
    await prisma.ticketMessage.updateMany({ where: { ticketId: ticket.id }, data: { createdAt: new Date(now - 120_000) } });
    await setExpiry(new Date(now - 60_000));
    // The paid snapshot alone must not authorize a swap from a now shared pool.
    await prisma.product.update({ where: { id: thirdOrder.productId }, data: { stockMode: 'INFINITE' } });
    await expect(swap(soldAcc.id)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.productAccount.count({ where: { replacedFromId: soldAcc.id } })).toBe(0);
    await prisma.product.update({ where: { id: thirdOrder.productId }, data: { stockMode: 'ACCOUNT_POOL' } });
    const swaps = await Promise.allSettled([swap(soldAcc.id), swap(soldAcc.id)]);
    expect(swaps.filter(s => s.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.productAccount.count({ where: { replacedFromId: soldAcc.id } })).toBe(1);
    const jobs = await prisma.jobOutbox.findMany({ where: { botId: testBotId, jobType: 'DELIVER_WARRANTY_SWAP' } });
    expect(jobs).toHaveLength(1);
    const replacement = await prisma.productAccount.findFirstOrThrow({ where: { replacedFromId: soldAcc.id } });
    await expect(swap(replacement.id)).rejects.toThrow('hết hạn bảo hành');
    await setExpiry(null);
    await expect(swap(replacement.id)).rejects.toThrow('đang được gửi');
    await expect(refund()).rejects.toMatchObject({ status: 409 });

    // Pre-upgrade outbox payloads used numbers rather than strings.
    const oldPayload = {
      ticketId: Number(ticket.id), orderId: Number(thirdOrder.id), botUserId: Number(testUserId),
      orderCode: thirdOrder.orderCode, newAccountId: Number(replacement.id),
    };
    const oldJob = await prisma.jobOutbox.update({
      where: { id: jobs[0].id }, data: { payloadJson: oldPayload, nextRunAt: new Date(0) },
    });
    await expect(refund()).rejects.toMatchObject({ status: 409 });
    sendMessage.mockReset().mockRejectedValueOnce({ error_code: 403 });
    await worker['processOne'](oldJob);
    const failed = await ticketsService.getById(ticket.id, adminId);
    expect(failed.order.accounts.find(a => a.id === replacement.id)?.warrantyDelivery)
      .toMatchObject({ jobId: String(oldJob.id), status: 'FAILED' });
    await expect(swap(replacement.id)).rejects.toThrow('gửi lại tài khoản đã cấp');
    const retry = (id: bigint) => ticketsService.retryWarranty(ticket.id, id, adminId);
    await setExpiry(new Date(now - 60_000));
    const retries = await Promise.allSettled([retry(oldJob.id), retry(oldJob.id)]);
    expect(retries.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    await expect(refund()).rejects.toMatchObject({ status: 409 });
    const latest = () => prisma.jobOutbox.findFirstOrThrow({
      where: { botId: testBotId, jobType: oldJob.jobType }, orderBy: { id: 'desc' },
    });
    const nextJob = await latest();
    expect(nextJob.payloadJson).toMatchObject({ newAccountId: String(replacement.id) });
    sendMessage.mockRejectedValueOnce({ error_code: 403 });
    await worker['processOne'](nextJob);
    await expect(retry(oldJob.id)).rejects.toMatchObject({ status: 409 });
    await retry(nextJob.id);
    const retryJob = await latest();
    sendMessage.mockReset().mockImplementation(async () => {
      await expect(refund()).rejects.toMatchObject({ status: 409 });
    });
    await worker['processOne'](retryJob);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(await latest()).toMatchObject({ status: 'DONE', payloadJson: { newAccountId: String(replacement.id) } });
    await expect(retry(nextJob.id)).rejects.toMatchObject({ status: 409 });
    await setExpiry(new Date(Date.now() + 3600000));
    await expect(swap(replacement.id)).rejects.toThrow('phản hồi mới');
    expect(await prisma.productAccount.count({ where: { replacedFromId: replacement.id } })).toBe(0);
    await refund();
    await expect(swap(replacement.id)).rejects.toThrow('chưa giao');
    // A stale worker must not disclose an account if a legacy refund already committed.
    const stale = await prisma.jobOutbox.create({ data: {
      botId: testBotId, jobType: oldJob.jobType, payloadJson: oldPayload, nextRunAt: new Date(0),
    } });
    await worker['processOne'](stale);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(await prisma.jobOutbox.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({ status: 'FAILED' });
    await expect(retry(stale.id)).rejects.toThrow('chưa giao');

    const finalProd = await prisma.product.findUniqueOrThrow({
      where: { id: k02ProductId },
    });
    // Conservation equation: available(1) + reserved(2) + sold(0) + warrantyReplaced(0) + defective(2) = 5
    expect(finalProd.availableCount).toBe(1);
    expect(finalProd.reservedCount).toBe(2);
    expect(finalProd.soldCount).toBe(0);
    expect(finalProd.warrantyReplacedCount).toBe(0);
    expect(finalProd.defectiveCount).toBe(2);
    expect(await prisma.productAccount.findUnique({ where: { id: replacement.id } }))
      .toMatchObject({ status: 'DEFECTIVE', orderId: thirdOrder.id });
    expect(
      finalProd.availableCount +
        finalProd.reservedCount +
        finalProd.soldCount +
        finalProd.warrantyReplacedCount +
        finalProd.defectiveCount,
    ).toBe(5);
  }, 30_000);

  it('K03: bulk imports 10,000 lines (9,500 unique + 500 dupes + 100 empty) quickly with AES-256-GCM encryption', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 9500; i++) {
      lines.push(`bulkuser_${i}@example.com:SecretPass#${i}`);
    }
    // 500 intra-batch duplicates
    for (let i = 0; i < 500; i++) {
      lines.push(`bulkuser_${i}@example.com:SecretPass#${i}`);
    }
    // 100 empty / whitespace lines
    for (let i = 0; i < 100; i++) {
      lines.push(i % 2 === 0 ? '' : '   ');
    }

    const start = performance.now();
    const res = await accountsService.addBulk(
      k03ProductId,
      { rawText: lines.join('\n'), checkDuplicate: true },
      adminId,
    );
    const elapsedMs = Math.round(performance.now() - start);
    console.log(`[K03] Imported 9,500/10,100 lines in ${elapsedMs}ms`);

    expect(res.added).toBe(9500);
    expect(res.skippedDuplicates).toBe(500);
    expect(res.skippedEmpty).toBe(100);
    expect(elapsedMs).toBeLessThan(8000);

    // Verify trigger counter accuracy across 9,500 rows
    const prod = await prisma.product.findUniqueOrThrow({
      where: { id: k03ProductId },
    });
    expect(prod.availableCount).toBe(9500);

    // Verify encryption at rest
    const sample = await prisma.productAccount.findFirstOrThrow({
      where: { productId: k03ProductId },
    });
    expect(sample.credentialEncrypted.startsWith('v1:')).toBe(true);
    expect(sample.credentialEncrypted).not.toContain('SecretPass#');
    expect(crypto.decrypt(sample.credentialEncrypted)).toContain('SecretPass#');

    // Second batch overlapping 100 DB duplicates + 5 brand new lines
    const secondBatch = [
      ...Array.from({ length: 100 }, (_, i) => `bulkuser_${i}@example.com:SecretPass#${i}`),
      'brandnew_1@example.com:NewPass1',
      'brandnew_2@example.com:NewPass2',
      'brandnew_3@example.com:NewPass3',
      'brandnew_4@example.com:NewPass4',
      'brandnew_5@example.com:NewPass5',
    ].join('\n');

    const res2 = await accountsService.addBulk(
      k03ProductId,
      { rawText: secondBatch, checkDuplicate: true },
      adminId,
    );
    expect(res2.added).toBe(5);
    expect(res2.skippedDuplicates).toBe(100);

    const prodAfter = await prisma.product.findUniqueOrThrow({
      where: { id: k03ProductId },
    });
    expect(prodAfter.availableCount).toBe(9505);
  }, 30_000);
});
