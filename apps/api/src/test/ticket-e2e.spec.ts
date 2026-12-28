import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Use emitted Nest metadata and the real session guard without starting Telegram workers.
const load = createRequire(resolve(__dirname, '../../dist/src/app.module.js'));

describe('Ticket HTTP replies', () => {
  let app: INestApplication;
  const db = new PrismaClient();
  const username = 'ticket_' + randomUUID();
  let base: string, token: string, botId: bigint, ticketId: bigint, otherTicket: bigint;

  function call(path: string, body?: unknown, method = body ? 'POST' : 'GET') {
    return fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  beforeAll(async () => {
    @Module({ imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }),
      load('./common/core.module').CoreModule, load('./modules/tickets/tickets.module').TicketsModule] })
    class TicketTestModule {}
    app = await NestFactory.create(TicketTestModule, { logger: false, abortOnError: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, transformOptions: { enableImplicitConversion: true } }));
    const { BigIntSerializerInterceptor } = load('./common/interceptors/bigint.interceptor');
    app.useGlobalInterceptors(new BigIntSerializerInterceptor());
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()) + '/api/';
    const password = randomUUID();
    const admin = await db.adminUser.create({ data: { username, passwordHash: await hash(password, 4), isSuperAdmin: false } });
    const login = await call('auth/login', { username, password });
    expect(login.status).toBe(201);
    token = (await login.json()).accessToken;
    const bot = await db.bot.create({ data: {
      name: username, tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
      permissions: { create: { adminUserId: admin.id, role: 'SUPPORT' } },
    } });
    botId = bot.id;
    const { id: botUserId } = await db.botUser.create({ data: { botId, telegramUserId: 9001n } });
    const { id: productId } = await db.product.create({ data: { botId, name: 'Fixture', priceVnd: 10000n } });
    const order = await db.order.create({ data: { botId, botUserId, productId, orderCode: randomUUID(),
      productSnapshotJson: {}, quantity: 1, totalVnd: 10000, unitPriceVnd: 10000, deliveryAnswer: 'private-answer' } });
    const ticket = () => db.ticket.create({ data: { botId, botUserId, orderId: order.id, subject: 'Fixture' } });
    ticketId = (await ticket()).id;
    otherTicket = (await ticket()).id;
  }, 30000);

  afterAll(async () => {
    await app?.close();
    if (botId) {
      await db.jobOutbox.deleteMany({ where: { botId } });
      await db.ticket.deleteMany({ where: { botId } });
      await db.order.deleteMany({ where: { botId } });
      await db.product.deleteMany({ where: { botId } });
      await db.auditLog.deleteMany({ where: { botId } });
      await db.bot.delete({ where: { id: botId } });
    }
    await db.adminUser.deleteMany({ where: { username } });
    await db.$disconnect();
  });

  it('rejects mismatched bot, malformed requests and implicit Boolean coercion, and omits private form answers', async () => {
    const path = 'admin/tickets/' + ticketId;
    const detail = await call(path + '?bot_id=' + botId);
    expect(detail.status).toBe(200);
    expect((await detail.json()).order).not.toHaveProperty('deliveryAnswer');
    expect((await call(path + '/reply?bot_id=' + (botId + 1n), { content: 'wrong bot' })).status).toBe(404);
    for (const payload of [{ content: 42 }, { content: 'invalid', requestId: null }, { content: 'x', requestId: 'invalid' }]) {
      expect((await call(path + '/reply', payload)).status).toBe(400);
    }
    expect((await call(path, { isUrgent: 'false' }, 'PATCH')).status).toBe(400);
    expect((await call('admin/tickets?bot_id=' + botId + '&page=xyz')).status).toBe(400);
    expect((await call('admin/tickets?bot_id=' + botId + '&status=invalid')).status).toBe(400);
    expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(0);
  });

  it('enqueues one message for concurrent replies and retries and refuses a changed target or content', async () => {
    const body = { requestId: randomUUID(), content: 'fixture reply' };
    const path = (id: bigint) => 'admin/tickets/' + id + '/reply?bot_id=' + botId;
    const responses = await Promise.all(Array.from({ length: 4 }, () => call(path(ticketId), body)));
    const ids = new Set();
    for (const response of responses) {
      expect(response.status).toBe(201);
      ids.add((await response.json()).message.id);
    }
    expect(ids.size).toBe(1);
    expect((await call(path(ticketId), { ...body, requestId: body.requestId.toUpperCase() })).status).toBe(201);
    expect((await call(path(ticketId), { ...body, content: 'changed' })).status).toBe(409);
    expect((await call(path(otherTicket), body)).status).toBe(409);
    expect(await db.ticketMessage.count({ where: { ticketId: { in: [ticketId, otherTicket] } } })).toBe(1);
    expect(await db.jobOutbox.count({ where: { botId, jobType: 'TICKET_ADMIN_REPLY' } })).toBe(1);
    const audit = await db.auditLog.findMany({ where: { botId, action: 'TICKET_ADMIN_REPLY' } });
    expect(audit).toHaveLength(1);
    expect(audit[0].metadataRedacted).toEqual({ requestId: body.requestId, ticketId: String(ticketId) });
  });
});
