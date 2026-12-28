import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const loadApi = createRequire(resolve(__dirname, '../../dist/src/app.module.js'));
const db = new PrismaClient();
const name = 'refund_' + randomUUID();
const signature = randomUUID();
const accountNumber = '970' + Date.now();
const tokens = new Map<string, string>();
const admins = new Map<string, bigint>();
let app: INestApplication;
let base: string;
let botId: bigint, otherBotId: bigint, channelId: bigint, webhookId: bigint, userId: bigint, productId: bigint;

function http(actor: string, route: string, body?: unknown) {
  return fetch(base + '/api/' + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(tokens.has(actor) && { Authorization: 'Bearer ' + tokens.get(actor) }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: JSON.stringify(body),
  });
}
function path(id: bigint, refundId?: string, bot = botId) {
  return 'admin/payments/refunds' + (refundId ? '/' + refundId + '/decision' : '') +
    '?bot_id=' + bot + '&transaction_id=' + id;
}
const reason = 'Đã đối chiếu sao kê thử';
const form = (amountVnd: string, orderId: string | null = null) => ({ amountVnd, orderId, requestId: randomUUID(), reason });
const proof = (paidAmountVnd: string, bankRefCode: string = randomUUID()) => ({ decision: 'COMPLETED', bankRefCode, paidAmountVnd, paidAt: new Date().toISOString() });
const reject = { decision: 'REJECTED', reason: 'Thiếu thông tin thanh toán' };

async function receipt(amountVnd: bigint, channel = channelId, content: string = randomUUID()) {
  return db.paymentTransaction.create({ data: {
    botId, channelId: channel, provider: 'BANK', providerTxId: '970416:' + accountNumber + ':' + randomUUID(),
    transferContent: content, rawPayloadJson: {}, occurredAt: new Date(), amountVnd,
  } });
}
function order() {
  return db.order.create({ data: { botId, paymentChannelId: channelId, botUserId: userId, productId, status: 'EXPIRED',
    orderCode: 'NT' + randomUUID().replaceAll('-', '').slice(0, 14).toUpperCase(), productSnapshotJson: {},
    quantity: 1, unitPriceVnd: 25000n, totalVnd: 25000n } });
}
function match(id: bigint, orderCode: string) {
  return http('OWNER', 'admin/payments/transactions/' + id + '/match?bot_id=' + botId, { orderCode, reason });
}
async function request(id: bigint, amount: string, orderId: string | null = null): Promise<string> {
  const response = await http('OWNER', path(id), form(amount, orderId));
  expect(response.status).toBe(201);
  const { refunds } = await response.json();
  expect(refunds[0]).toMatchObject({ status: 'REQUESTED', canReview: false, amountVnd: amount, orderId });
  return refunds[0].id;
}

beforeAll(async () => {
  const { AppModule } = loadApi('./app.module');
  const { BigIntSerializerInterceptor } = loadApi('./common/interceptors/bigint.interceptor');
  const { SchedulerRegistry } = loadApi('@nestjs/schedule');
  const { TelegramManagerService } = loadApi('./modules/telegram/telegram-manager.service');
  app = await NestFactory.create(AppModule, { rawBody: true, logger: false, abortOnError: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  app.useGlobalInterceptors(new BigIntSerializerInterceptor());
  vi.spyOn(app.get(TelegramManagerService), 'startPolling').mockResolvedValue({ running: false });
  await app.init();
  const scheduler = app.get(SchedulerRegistry);
  for (const job of scheduler.getCronJobs().keys()) scheduler.deleteCronJob(job);
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
  const bot = { name, tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false };
  botId = (await db.bot.create({ data: bot })).id;
  otherBotId = (await db.bot.create({ data: { ...bot, name: name + '_other' } })).id;
  const password = randomUUID();
  const passwordHash = await hash(password, 4);
  for (const role of ['OWNER', 'ACCOUNTANT', 'SUPER', 'SUPPORT', 'INVENTORY', 'OTHER'] as const) {
    const username = name + '_' + role;
    const actor = await db.adminUser.create({ data: { username, passwordHash, isSuperAdmin: role === 'SUPER' } });
    admins.set(role, actor.id);
    if (role !== 'SUPER') await db.botPermission.create({ data: {
      botId: role === 'OTHER' ? otherBotId : botId, adminUserId: actor.id, role: role === 'OTHER' ? 'OWNER' : role,
    } });
    const login = await http('', 'auth/login', { username, password });
    expect(login.status).toBe(201);
    tokens.set(role, (await login.json()).accessToken);
  }
  const bank = { botId, bankBin: '970416', accountHolder: 'TEST', accountNumber, bankCode: 'ACB' };
  channelId = (await db.paymentChannel.create({ data: { ...bank, provider: 'BANK' } })).id;
  webhookId = (await db.paymentChannel.create({ data: { ...bank, provider: 'THUEAPIBANK' } })).id;
  vi.stubEnv('THUEAPIBANK_CHANNEL_ID', String(webhookId));
  vi.stubEnv('THUEAPIBANK_WEBHOOK_SECRET', signature);
  userId = (await db.botUser.create({ data: { botId, telegramUserId: 18273645n } })).id;
  productId = (await db.product.create({ data: { botId, name, priceVnd: 25000n } })).id;
}, 30_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await app?.close();
  if (botId) {
    await db.refund.deleteMany({ where: { transaction: { botId } } });
    await db.jobOutbox.deleteMany({ where: { botId } });
    await db.auditLog.deleteMany({ where: { OR: [{ botId }, { actorId: { in: [...admins.values()] } }] } });
    await db.order.deleteMany({ where: { botId } });
    await db.product.deleteMany({ where: { botId } });
    await db.bot.deleteMany({ where: { id: { in: [botId, otherBotId].filter(Boolean) } } });
  }
  await db.adminUser.deleteMany({ where: { id: { in: [...admins.values()] } } });
  await db.$disconnect();
}, 30_000);

describe('Refund HTTP, delegated approval and bank evidence', () => {
  it('enforces role, session, bot, receipt and reviewer scope on all three endpoints', async () => {
    const { id } = await receipt(11000n);
    const ticket = await request(id, '11000');
    for (const actor of ['', 'INVENTORY', 'SUPPORT', 'OTHER']) {
      const denied = actor ? 403 : 401;
      expect((await http(actor, path(id))).status).toBe(denied);
      expect((await http(actor, path(id), form('11000'))).status).toBe(denied);
      expect((await http(actor, path(id, ticket), proof('11000'))).status).toBe(denied);
    }
    expect((await http('SUPER', path(id, ticket, otherBotId), proof('11000'))).status).toBe(404);
    expect((await http('OTHER', path(id, undefined, otherBotId))).status).toBe(404);
    expect((await http('ACCOUNTANT', path((await receipt(11001n)).id, ticket), proof('11000'))).status).toBe(404);
    for (const body of [reject, proof('11000')]) expect((await http('OWNER', path(id, ticket), body)).status).toBe(403);
    const response = await http('ACCOUNTANT', path(id));
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ refunds: [{ id: ticket, canReview: true, canComplete: true }] });
  });

  it('rejects coercions, unsafe ids and fake bank proofs, preserves bigint precision', async () => {
    const amount = '9007199254740993';
    const { id } = await receipt(BigInt(amount));
    const good = form(amount);
    for (const patch of [{ requestId: 'bad' }, { amountVnd: 100 }, { amountVnd: '0' }, { amountVnd: '01' },
      { amountVnd: '9223372036854775808' }, { orderId: 1 }, { orderId: '9223372036854775808' },
      { orderId: undefined }, { reason: 'x' }, { reason: 123 }, { reason: 'abc\nxyz' }]) {
      expect((await http('OWNER', path(id), { ...good, ...patch })).status, JSON.stringify(patch)).toBe(400);
    }
    expect((await http('OWNER', path(9223372036854775808n))).status).toBe(400);
    for (const delta of [-1n, 1n]) {
      expect((await http('OWNER', path(id), form(String(BigInt(amount) + delta)))).status).toBe(409);
    }
    const ticket = await request(id, amount);
    for (const invalid of ['000', '---', 'N/A', 'none', 'unknown', 'UNC 23', 'null', 12345, null, undefined]) {
      expect((await http('SUPER', path(id, ticket), { ...proof(amount), bankRefCode: invalid })).status).toBe(400);
    }
    for (const invalid of [{ ...reject, bankRefCode: 'UNC' }, { ...proof('9007199254740993'), reason }, { decision: 'REJECTED' }]) {
      expect((await http('SUPER', path(id, ticket), invalid)).status).toBe(400);
    }
    expect((await http('SUPER', path(id, ticket), proof(amount, 'UNC/' + randomUUID()))).status).toBe(201);
  });

  it('replays identical requests after response loss, rejects changed requests and audits each write once', async () => {
    const { id } = await receipt(12000n);
    const body = form('12000');
    const created = await Promise.all([http('OWNER', path(id), body), http('OWNER', path(id), body)]);
    expect(created.map(r => r.status)).toEqual([201, 201]);
    const ticket = (await created[1].json()).refunds[0].id;
    for (const patch of [{ reason: 'Đổi lý do' }, { amountVnd: '11999' }, { requestId: randomUUID() }]) {
      expect((await http('OWNER', path(id), { ...body, ...patch })).status).toBe(409);
    }
    expect((await http('ACCOUNTANT', path(id), body)).status).toBe(409);
    expect((await http('OWNER', path((await receipt(12000n)).id), body)).status).toBe(409);
    const decision = proof('12000');
    const route = path(id, ticket);
    const results = await Promise.all(['SUPER', 'ACCOUNTANT'].map(actor => http(actor, route, decision)));
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const winner = results[0].status === 201 ? 'SUPER' : 'ACCOUNTANT';
    expect((await http(winner, route, decision)).status).toBe(201);
    expect((await http(winner, route, proof('12000'))).status).toBe(409);
    expect((await http(winner, route, reject)).status).toBe(409);
    expect(await (await http('OWNER', path(id), body)).json()).toMatchObject({
      refunds: [{ id: ticket, status: 'COMPLETED', bankRefCode: decision.bankRefCode.toUpperCase(), canReview: false }],
    });
    const logs = await db.auditLog.findMany({ where: { botId, targetType: 'refunds', targetId: ticket }, orderBy: { id: 'asc' } });
    expect(logs.map(l => [l.action, l.actorId])).toEqual([['REFUND_REQUEST', admins.get('OWNER')], ['REFUND_COMPLETED', admins.get(winner)]]);
    expect(logs[0].metadataRedacted).toMatchObject({ requestId: body.requestId, amountVnd: '12000', transactionId: String(id) });
    expect(JSON.stringify(logs.map(l => l.metadataRedacted))).not.toContain(decision.bankRefCode.toUpperCase());
    expect(await db.refund.count({ where: { transactionId: id } })).toBe(1);
    expect(await db.walletDeposit.count({ where: { transactionId: id } })).toBe(0);
    expect(await db.paymentAllocation.count({ where: { transactionId: id } })).toBe(0);
    expect(await db.jobOutbox.count({ where: { botId } })).toBe(0);
  });

  it('allows a new request only after rejection and treats an identical rejection as a retry', async () => {
    const { id } = await receipt(13000n);
    const ticket = await request(id, '13000');
    for (let i = 0; i < 2; i++) expect((await http('SUPER', path(id, ticket), reject)).status).toBe(201);
    expect((await http('SUPER', path(id, ticket), { ...reject, reason: 'Thay đổi lý do' })).status).toBe(409);
    expect((await http('ACCOUNTANT', path(id, ticket), proof('13000'))).status).toBe(409);
    expect(await db.auditLog.count({ where: { botId, action: 'REFUND_REJECTED', targetId: ticket } })).toBe(1);
    expect(await request(id, '13000')).not.toBe(ticket);
  });

  it('serializes concurrent bank proofs and request ids across different accounts', async () => {
    const other = await db.paymentChannel.create({ data: { botId, provider: 'BANK', bankBin: '970416',
      bankCode: 'ACB', accountHolder: 'TEST', accountNumber: accountNumber + '1' } });
    const ids = [(await receipt(13500n)).id, (await receipt(13500n, other.id)).id];
    const body = form('13500');
    const created = await Promise.all(ids.map(id => http('OWNER', path(id), body)));
    expect(created.map(r => r.status).sort()).toEqual([201, 409]);
    const tickets = await Promise.all(created.map(async (r, index) =>
      r.status === 201 ? (await r.json()).refunds[0].id : request(ids[index], '13500')));
    const ref = randomUUID();
    const completed = await Promise.all(ids.map((id, i) =>
      http('ACCOUNTANT', path(id, tickets[i]), proof('13500', i === 0 ? ref : ref.toUpperCase()))));
    expect(completed.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await db.refund.count({ where: { bankRefCode: ref.toUpperCase() } })).toBe(1);
  });
});

describe('Refund HTTP, allocations and late transfers', () => {
  function webhook(transactionID: string, amount: string, description: string) {
    return fetch(base + '/api/payments/thueapibank/' + webhookId, {
      method: 'POST', headers: { signature, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'success', transactions: [{ type: 'IN', transactionID, amount, description }] }),
    });
  }
  async function depositReceipt(amountVnd: string) {
    const content = 'NAP 18273645';
    const reference = randomUUID().toUpperCase();
    const response = await http('OWNER', 'admin/payments/transactions/bank?bot_id=' + botId, {
      channelId: String(channelId), reference, content, amountVnd, occurredAt: new Date().toISOString(),
    });
    expect(response.status).toBe(201);
    return { id: BigInt((await response.json()).id), confirm: () => webhook(reference, amountVnd, content) };
  }
  async function balance() {
    return (await db.botUser.findUniqueOrThrow({ where: { id: userId } })).pointsBalance;
  }

  it('never treats an expired order’s allocated 10,000 as unassigned or refunds without recording order status', async () => {
    const row = await order();
    const { id } = await receipt(10000n);
    expect((await match(id, row.orderCode)).status).toBe(201);
    const body = form('10000', String(row.id));
    expect((await http('OWNER', path(id), form('10000'))).status).toBe(409);
    expect((await http('OWNER', path(id), body)).status).toBe(409);
    const status = await http('OWNER', 'admin/orders/' + row.id + '/status', {
      previousStatus: 'EXPIRED', status: 'REFUNDED', expectedRefundVnd: '10000',
    });
    expect(status.status).toBe(201);
    const ticket = await request(id, '10000', String(row.id));
    expect((await http('OWNER', path(id), form('10000'))).status).toBe(409);
    await db.order.update({ where: { id: row.id }, data: { status: 'EXPIRED' } });
    const blocked = await http('ACCOUNTANT', path(id));
    expect(await blocked.json()).toMatchObject({ refunds: [{ canReview: true, canComplete: false }] });
    expect((await http('ACCOUNTANT', path(id, ticket), proof('10000'))).status).toBe(409);
    expect((await http('ACCOUNTANT', path(id, ticket), reject)).status).toBe(201);
    expect(await db.refund.count({ where: { transactionId: id, status: 'COMPLETED' } })).toBe(0);
  });

  it('limits each part separately and permits one bank proof for split parts of one receipt on one day', async () => {
    const row = await order();
    const { id } = await receipt(15000n);
    await db.paymentAllocation.create({ data: { transactionId: id, orderId: row.id, allocatedVnd: 10000n } });
    const status = await http('OWNER', 'admin/orders/' + row.id + '/status', {
      previousStatus: 'EXPIRED', status: 'REFUNDED', expectedRefundVnd: '10000',
    });
    expect(status.status).toBe(201);
    for (const body of [form('5001'), form('15000'), form('10001', String(row.id))]) {
      expect((await http('OWNER', path(id), body)).status).toBe(409);
    }
    const held = await request(id, '5000');
    const allocated = await request(id, '10000', String(row.id));
    const evidence = proof('5000');
    expect((await http('ACCOUNTANT', path(id, held), evidence)).status).toBe(201);
    await db.refund.update({ where: { id: BigInt(held) }, data: { updatedAt: new Date(Date.now() - 86_400_000) } });
    expect((await http('SUPER', path(id, allocated), { ...evidence, paidAmountVnd: '10000' })).status).toBe(409);
    await db.refund.update({ where: { id: BigInt(held) }, data: { updatedAt: new Date() } });
    expect((await http('SUPER', path(id, allocated), { ...evidence, paidAmountVnd: '10000' })).status).toBe(201);
    expect((await http('OWNER', path(id), form('5000'))).status).toBe(409);
    expect((await db.refund.aggregate({ where: { transactionId: id, status: 'COMPLETED' }, _sum: { amountVnd: true } }))
      ._sum.amountVnd).toBe(15000n);
  });

  it('permits one winner when matching races a refund, protects pending and completed payments against reuse', async () => {
    const row = await order();
    const { id } = await receipt(9000n);
    const writes = await Promise.all([http('OWNER', path(id), form('9000')), match(id, row.orderCode)]);
    expect(writes.map(r => r.status).sort()).toEqual([201, 409]);
    expect(await db.refund.count({ where: { transactionId: id } }) +
      await db.paymentAllocation.count({ where: { transactionId: id } })).toBe(1);
    const fresh = await receipt(9100n);
    const ticket = await request(fresh.id, '9100');
    expect((await match(fresh.id, row.orderCode)).status).toBe(409);
    expect((await http('SUPER', path(fresh.id, ticket), proof('9100'))).status).toBe(201);
    expect((await match(fresh.id, row.orderCode)).status).toBe(409);
    expect((await http('OWNER', 'admin/payments/transactions/' + fresh.id + '/review?bot_id=' + botId,
      { decision: 'DUPLICATE', reason })).status).toBe(409);
    expect(await db.paymentAllocation.count({ where: { transactionId: fresh.id } })).toBe(0);
  });

  it('neither credits a wallet nor duplicates a receipt after repeated late confirmations during and after review', async () => {
    const before = await balance();
    const { id, confirm } = await depositReceipt('18000');
    const ticket = await request(id, '18000');
    expect((await confirm()).status).toBe(200);
    expect((await http('ACCOUNTANT', path(id, ticket), proof('18000'))).status).toBe(201);
    expect((await confirm()).status).toBe(200);
    expect(await balance()).toBe(before);
    expect(await db.paymentTransaction.count({ where: { botId, amountVnd: 18000n } })).toBe(1);
    expect(await db.walletDeposit.count({ where: { transactionId: id } })).toBe(0);
  });

  it('serializes a real webhook against the request and refuses every already credited receipt', async () => {
    const before = await balance();
    const { id, confirm } = await depositReceipt('19000');
    const [response, notification] = await Promise.all([http('OWNER', path(id), form('19000')), confirm()]);
    expect(notification.status).toBe(200);
    expect([201, 409]).toContain(response.status);
    const credit = response.status === 201 ? 0 : 1;
    expect(await db.refund.count({ where: { transactionId: id } })).toBe(1 - credit);
    expect(await db.walletDeposit.count({ where: { transactionId: id } })).toBe(credit);
    expect(await balance()).toBe(before + BigInt(credit) * 19000n);
    const credited = await depositReceipt('19001');
    expect((await credited.confirm()).status).toBe(200);
    expect((await http('OWNER', path(credited.id), form('19001'))).status).toBe(409);
    expect(await balance()).toBe(before + BigInt(credit) * 19000n + 19001n);
  });

  it('halts completion when a new suspect arrives, keeps the old request rejectable and quarantines the duplicate', async () => {
    const content = 'Ma giao dich ' + randomUUID();
    const { id } = await receipt(20000n, channelId, content);
    const ticket = await request(id, '20000');
    expect((await webhook(randomUUID(), '20000', content)).status).toBe(200);
    const other = await db.paymentTransaction.findFirstOrThrow({ where: { botId, channelId: webhookId, amountVnd: 20000n } });
    expect((await http('OWNER', path(other.id), form('20000'))).status).toBe(409);
    const history = await http('SUPER', path(id));
    expect(await history.json()).toMatchObject({ blockedReason: expect.stringContaining('nghi trùng'),
      refunds: [{ canReview: true, canComplete: false }] });
    expect((await http('SUPER', path(id, ticket), proof('20000'))).status).toBe(409);
    expect((await http('SUPER', path(id, ticket), reject)).status).toBe(201);
    const review = await http('OWNER', 'admin/payments/transactions/' + other.id + '/review?bot_id=' + botId,
      { decision: 'DUPLICATE', reason });
    expect(review.status).toBe(201);
    expect((await http('OWNER', path(other.id), form('20000'))).status).toBe(409);
    const next = await request(id, '20000');
    expect((await http('SUPER', path(id, next), proof('20000'))).status).toBe(201);
  });
});

it('keeps legacy DUPLICATE receipts unavailable until explicitly reviewed and permits a verified extra payment to be refunded', async () => {
  const row = await order();
  await db.order.update({ where: { id: row.id }, data: { status: 'PAID', paidAt: new Date() } });
  const { id } = await receipt(20500n, channelId, row.orderCode);
  await db.paymentTransaction.update({ where: { id }, data: { matchStatus: 'DUPLICATE' } });
  const target = await order();
  expect((await match(id, target.orderCode)).status).toBe(409);
  expect((await http('OWNER', path(id), form('20500'))).status).toBe(409);
  const review = await http('OWNER', 'admin/payments?bot_id=' + botId + '&review=true&search=' + row.orderCode);
  expect(await review.json()).toMatchObject({ transactions: [{ matchStatus: 'REVIEW', transferContent: row.orderCode }] });
  const decision = await http('OWNER', 'admin/payments/transactions/' + id + '/review?bot_id=' + botId,
    { decision: 'INDEPENDENT', reason });
  expect(await decision.json()).toMatchObject({ matchStatus: 'UNMATCHED' });
  const ticket = await request(id, '20500');
  expect((await http('SUPER', path(id, ticket), proof('20500'))).status).toBe(201);
  expect(await db.paymentAllocation.count({ where: { transactionId: id } })).toBe(0);
});
