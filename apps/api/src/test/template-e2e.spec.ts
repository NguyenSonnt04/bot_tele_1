import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { afterAll, beforeAll, expect, it } from 'vitest';

const load = createRequire(resolve(__dirname, '../../dist/src/app.module.js'));
const { CoreModule } = load('./common/core.module');
const { AuthModule } = load('./modules/auth/auth.module');
const { BotsModule } = load('./modules/bots/bots.module');
const { BigIntSerializerInterceptor } = load('./common/interceptors/bigint.interceptor');
@Module({ imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), CoreModule, AuthModule, BotsModule] })
class TemplateModule {}

const db = new PrismaClient();
const prefix = randomUUID(), password = randomUUID();
const bots: bigint[] = [], actors: bigint[] = [];
let app: INestApplication, origin: string, owner: string, support: string, root: string;
const call = (path: string, token: string, method = 'GET', body?: unknown) => fetch(origin + path, {
  method, body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
});

beforeAll(async () => {
  app = await NestFactory.create(TemplateModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  app.useGlobalInterceptors(new BigIntSerializerInterceptor());
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl() + '/api/';
  for (let i = 0; i < 2; i++) bots.push((await db.bot.create({ data: {
    name: prefix, isActive: false, webhookSecret: 'fixture', tokenEncrypted: 'unused',
    uiConfigJson: { welcomeMessage: 'Original text', deliveryTemplate: '{{credentials}}', shopName: 'Keep' },
  } })).id);
  const actor = async (role: 'OWNER' | 'SUPPORT' | 'SUPER') => {
    const username = prefix + role;
    actors.push((await db.adminUser.create({ data: {
      username, isSuperAdmin: role === 'SUPER', planCode: 'PREMIUM', passwordHash: await hash(password, 4),
      ...(role !== 'SUPER' && { permissions: { create: { role, botId: bots[0] } } }),
    } })).id);
    const login = await call('auth/login', '', 'POST', { username, password });
    expect(login.status).toBe(201);
    return (await login.json()).accessToken;
  };
  owner = await actor('OWNER');
  support = await actor('SUPPORT');
  root = await actor('SUPER');
});

afterAll(async () => {
  await app?.close();
  await db.auditLog.deleteMany({ where: { actorId: { in: actors } } });
  await db.bot.deleteMany({ where: { id: { in: bots } } });
  await db.adminUser.deleteMany({ where: { id: { in: actors } } });
  await db.$disconnect();
});

it('T27 limits variables to the selected field and validates owner scope', async () => {
  const path = 'admin/bots/' + bots[0];
  expect((await call('admin/bots/9223372036854775808', owner)).status).toBe(400);
  expect((await call('admin/bots', root, 'POST', { name: 'Fixture', token: randomUUID(), isActive: 'false' })).status).toBe(400);
  expect((await call(path, owner, 'PATCH', { isActive: 'false' })).status).toBe(400);
  expect((await db.bot.findUniqueOrThrow({ where: { id: bots[0] } })).isActive).toBe(false);
  expect((await call(path + '/template-versions', support)).status).toBe(403);
  expect((await call('admin/bots/' + bots[1] + '/template-versions', owner)).status).toBe(403);
  for (const uiConfigJson of [{ welcomeMessage: '{{credentials}}' }, { deliveryTemplate: '{{unknown}}' },
    { deliveryTemplate: '{{credentials}} {{credentials}}' }, { welcomeMessage: '{{name' }, { paymentGuide: 17 }]) {
    expect((await call(path, owner, 'PATCH', { uiConfigJson })).status).toBe(400);
  }
});

it('T27 restores encrypted text once, preserves unrelated settings and rejects a stale or foreign snapshot', async () => {
  const path = 'admin/bots/' + bots[0], history = path + '/template-versions';
  const edit = { welcomeMessage: 'Edited {{channelUrl}}', deliveryTemplate: 'Order {{orderCode}} {{credentials}}', shopName: 'New name' };
  expect((await call(path, owner, 'PATCH', { uiConfigJson: edit })).status).toBe(200);
  const response = await call(history, root);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const { versions, version, currentValues } = await response.json();
  expect(currentValues.welcomeMessage).toBe(edit.welcomeMessage);
  expect(versions).toHaveLength(1);
  expect(versions[0].values.welcomeMessage).toBe('Original text');
  expect(versions[0].values.shopName).toBeUndefined();
  const suffix = '/' + versions[0].id + '/restore';
  const foreign = 'admin/bots/' + bots[1] + '/template-versions';
  const other = await (await call(foreign, root)).json();
  expect((await call(foreign + suffix, root, 'POST', { version: other.version })).status).toBe(404);
  expect((await call(history + suffix, support, 'POST', { version })).status).toBe(403);
  const restore = () => call(history + suffix, owner, 'POST', { version });
  const responses = await Promise.all([restore(), restore()]);
  expect(responses.map(r => r.status).sort()).toEqual([201, 409]);
  expect((await responses.find(r => r.ok)!.json()).uiConfigJson).toMatchObject({
    welcomeMessage: 'Original text', deliveryTemplate: '{{credentials}}', shopName: 'New name',
  });
  const rows = await db.auditLog.findMany({ where: { action: 'BOT_TEMPLATE_VERSION', botId: bots[0] }, orderBy: { id: 'desc' } });
  expect(rows).toHaveLength(2);
  expect(rows[0].metadataRedacted).toMatchObject({ restoredFrom: versions[0].id });
  expect(JSON.stringify(rows.map(row => row.metadataRedacted))).not.toMatch(/Original text|Edited|credentials/);
});
