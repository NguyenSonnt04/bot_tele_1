import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { hash } from 'bcryptjs';
import { afterAll, beforeAll, expect, it } from 'vitest';

// Only load the HTTP modules under test. There are no workers, bots or schedules.
const load = createRequire(resolve(__dirname, '../../dist/src/app.module.js'));
const { CoreModule } = load('./common/core.module');
const { AuthModule } = load('./modules/auth/auth.module');
const { OperationsModule } = load('./modules/operations/operations.module');
const { BigIntSerializerInterceptor } = load('./common/interceptors/bigint.interceptor');
@Module({ imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), CoreModule, AuthModule, OperationsModule] })
class StaffTestModule {}

const db = new PrismaClient();
const prefix = 'security_' + randomUUID();
const password = randomUUID().repeat(2);
let app: INestApplication, origin: string, token: string, adminId: bigint, reviewer: bigint;
const request = (path: string, method: string, body?: unknown) => fetch(origin + '/api/' + path, {
  method, body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
});

beforeAll(async () => {
  app = await NestFactory.create(StaffTestModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  app.useGlobalInterceptors(new BigIntSerializerInterceptor());
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
  adminId = (await db.adminUser.create({ data: {
    username: prefix, passwordHash: await hash(password, 4), isSuperAdmin: true,
  } })).id;
  reviewer = (await db.adminUser.create({ data: { username: prefix + '_review', passwordHash: 'disabled' } })).id;
  const login = await request('auth/login', 'POST', { username: prefix, password });
  expect(login.status).toBe(201);
  token = (await login.json()).accessToken;
});

afterAll(async () => {
  await app?.close();
  const actors = await db.adminUser.findMany({ where: { username: { startsWith: prefix } }, select: { id: true } });
  const ids = actors.map(row => row.id);
  await db.refund.deleteMany({ where: { requestedById: { in: ids } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await db.adminUser.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

it('rejects implicit login conversions and bytes beyond the enrollment limit', async () => {
  const login = (username: unknown, value: unknown) => request('auth/login', 'POST', { username, password: value });
  expect((await login(123, password)).status).toBe(400);
  expect((await login(prefix, 123456)).status).toBe(400);
  expect((await login(prefix, password + 'x')).status).toBe(401);
  expect(await db.adminSession.count({ where: { adminUserId: adminId } })).toBe(1);
});

it('requires JSON booleans before granting privileges on create or update', async () => {
  for (const field of ['isSuperAdmin', 'isActive', 'canOwnBots']) {
    const flags = { [field]: 'false' };
    expect((await request('admin/staff', 'POST', { username: prefix + '_new', password, ...flags })).status).toBe(400);
    expect((await request('admin/staff/' + reviewer, 'PATCH', flags)).status).toBe(400);
  }
  expect((await request('admin/staff/' + reviewer, 'PATCH', { isSuperAdmin: false })).status).toBe(200);
  expect(await db.adminUser.findUnique({ where: { id: reviewer } })).toMatchObject({ isSuperAdmin: false, isActive: true });
});

it('retains the second operator on an approved refund and permits locking the login', async () => {
  const refund = await db.refund.create({ data: {
    amountVnd: 10000n, refundMethod: 'BANK', requestedById: adminId, approvedById: reviewer,
    reason: 'fixture', status: 'COMPLETED', bankRefCode: randomUUID(),
  } });
  expect((await request('admin/staff/' + reviewer, 'DELETE')).status).toBe(409);
  expect((await request('admin/staff/' + reviewer, 'PATCH', { isActive: false })).status).toBe(200);
  expect((await request('admin/staff/' + reviewer, 'DELETE')).status).toBe(409);
  expect((await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).approvedById).toBe(reviewer);
});
