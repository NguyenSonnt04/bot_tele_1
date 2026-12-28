// Run from a clean build, with an empty, verified test DB and a separate
// limited login on that same DB. This creates immutable fixture closures.
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { resolve, join } = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');
const { PrismaClient } = require('@prisma/client');
const { hash } = require('bcryptjs');
require('tsx/cjs');
const { default: verify, testTarget } = require('../apps/api/src/test/verify-test-database.ts');

let stage = 'preflight';
const mark = message => { stage = message; console.log(message); };
const dummy = () => randomBytes(32).toString('hex');
const root = resolve(process.argv[2]);
const load = createRequire(join(root, 'package.json'));
const db = new PrismaClient({ datasourceUrl: testTarget(process.env.TEST_DATABASE_URL).href });
const target = testTarget(process.env.RUNTIME_TEST_DATABASE_URL);
const limited = new PrismaClient({ datasourceUrl: target.href });
const port = Number(process.env.RUNTIME_TEST_PORT || 47861);
const origin = 'http://127.0.0.1:' + port;
let server, browser;
const env = {
  SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, PATH: process.env.PATH,
  NODE_ENV: 'production', BOTDESK_ENV_ONLY: 'true', API_BIND_HOST: '127.0.0.1', PORT: String(port),
  DATABASE_URL: target.href, CORS_ORIGIN: origin, JWT_SECRET: dummy(),
  APP_ENCRYPTION_KEY: dummy(), APP_HASH_PEPPER: dummy(),
};
async function start() {
  server = spawn(process.execPath, ['--require', resolve(__dirname, 'test-loopback.cjs'), 'dist/src/main.js'],
    { cwd: root, env, stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error('startup');
    const ready = await fetch(origin + '/api/health/ready', { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (ready?.ok) return;
    await delay(150);
  }
  throw Error('ready timeout');
}
async function stop() {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}
async function call(path, token, body, expected = body ? 201 : 200, method = body ? 'POST' : 'GET') {
  const response = await fetch(origin + '/api/' + path, {
    method, signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.status, expected, path.split('?')[0] + ' HTTP ' + response.status);
  return text && JSON.parse(text);
}
async function exercise() {
  await verify();
  const source = testTarget(process.env.TEST_DATABASE_URL);
  assert(source.host === target.host && source.pathname === target.pathname && source.username !== target.username);
  assert.equal(load('./runtime-check.json').audit.vulnerabilities.total, 0);
  const [role] = await limited.$queryRawUnsafe("SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR has_schema_privilege(current_user,'public','CREATE') OR has_table_privilege(current_user,'reconciliation_closures','UPDATE,DELETE,TRUNCATE')) AS ok FROM pg_roles WHERE rolname = current_user");
  assert.equal(role.ok, true);
  assert.equal(await db.adminUser.count() + await db.bot.count() + await db.jobOutbox.count(), 0);
  const { CryptoService } = load('./dist/src/common/crypto/crypto.service');
  const crypto = new CryptoService({ get: key => env[key] });
  const password = dummy(), passwordHash = await hash(password, 5);
  const actors = {};
  for (const role of ['OWNER', 'ACCOUNTANT', 'SUPPORT']) {
    actors[role] = await db.adminUser.create({ data: { username: 'qa_' + role, planCode: 'PREMIUM', passwordHash } });
  }
  async function shop(name) {
    const { id: botId } = await db.bot.create({ data: {
      name, username: name + '_fixture_bot', tokenEncrypted: crypto.encrypt(dummy()), isActive: false, webhookSecret: dummy(),
      permissions: { create: Object.entries(actors).map(([role, admin]) => ({ role, adminUserId: admin.id })) },
    } });
    const { id: channelId } = await db.paymentChannel.create({ data: {
      botId, provider: 'BANK', accountNumber: '990' + botId, bankBin: '970416', bankCode: 'ACB', accountHolder: 'QA', isActive: true,
    } });
    const { id: productId } = await db.product.create({ data: { name: 'QA SKU', botId, priceVnd: 25000n } });
    const { id: botUserId } = await db.botUser.create({ data: { botId, telegramUserId: 888n } });
    const receipt = (amountVnd, occurredAt) => db.paymentTransaction.create({ data: { botId, channelId, provider: 'BANK',
      amountVnd, occurredAt, providerTxId: randomUUID(), transferContent: 'Fixture', rawPayloadJson: {} } });
    return { botId, productId, botUserId, channelId, receipt };
  }
  const main = await shop('Main'), invalid = await shop('Invalid'), daily = await shop('Daily');
  const { botId, productId } = main;
  const value = dummy();
  await db.productAccount.create({ data: { botId, productId, credentialEncrypted: crypto.encrypt(value),
    credentialHash: crypto.hashCredential(value), searchHint: 'fixture' } });
  const current = await main.receipt(12000n, new Date(Date.now() - 60000));
  await db.paymentTransaction.update({ where: { id: current.id }, data: { createdAt: new Date(Date.now() - 600000) } });
  const d1 = '2025-04-29', d2 = '2025-04-30';
  const first = new Date(d1 + 'T02:00:00Z'), second = new Date(d2 + 'T02:00:00Z');
  const bad = await invalid.receipt(10000n, first);
  const refund = { refundMethod: 'BANK', requestedById: actors.OWNER.id, approvedById: actors.ACCOUNTANT.id,
    status: 'COMPLETED', amountVnd: 10000n, reason: 'Fixture' };
  const order = (s, transactionId, at, paid) => db.order.create({ data: {
    botId: s.botId, productId: s.productId, botUserId: s.botUserId, paymentChannelId: s.channelId,
    productSnapshotJson: { stockMode: 'INFINITE' }, orderCode: randomUUID(), quantity: 1, unitPriceVnd: 25000n,
    totalVnd: 25000n, status: paid ? 'DELIVERED' : 'EXPIRED', paidAt: paid ? at : null, deliveredAt: paid ? at : null,
    createdAt: first, allocations: { create: { transactionId, allocatedVnd: paid ? 25000n : 10000n, createdAt: at } },
  } });
  await order(invalid, bad.id, first, false);
  await db.refund.create({ data: { ...refund, transactionId: bad.id, createdAt: first, updatedAt: first, bankRefCode: 'QA-BAD' } });
  const extra = await daily.receipt(10000n, first), late = await daily.receipt(25000n, first);
  mark('Production startup, restricted DB login, authentication');
  await start();
  for (const a of Object.values(actors)) a.token = (await call('auth/login', null, { username: a.username, password })).accessToken;
  const owner = actors.OWNER.token, accountant = actors.ACCOUNTANT.token;
  const alerts = 'admin/financial-alerts?bot_id=' + botId;
  await call(alerts, actors.SUPPORT.token, undefined, 403);
  const findings = await call(alerts, accountant);
  assert.ok(findings.items.some(item => item.key === 'UNASSIGNED:T' + current.id));
  const [rights] = await limited.$queryRawUnsafe(`SELECT
    NOT has_table_privilege(current_user, 'wallet_openings', 'INSERT,UPDATE,DELETE,TRUNCATE') AND
    NOT EXISTS (SELECT 1 FROM (VALUES ('wallet_ledger'), ('refund_settlements'), ('usdt_refund_events')) t(tbl)
      WHERE has_table_privilege(current_user, tbl, 'UPDATE,DELETE,TRUNCATE')) AS ok`);
  assert.equal(rights.ok, true);
  const change = { pointsBalance: 3100, expectedBalance: 0, kind: 'GIFT', requestId: randomUUID(),
    reason: 'Fixture reward', evidence: 'QA-GIFT-01' };
  const userPath = 'admin/users/' + main.botUserId;
  await call(userPath, actors.SUPPORT.token, change, 403, 'PATCH');
  await call(userPath, accountant, change, 200, 'PATCH');
  await call(userPath, accountant, change, 200, 'PATCH');
  assert.equal(await db.walletLedger.count({ where: { botId, deltaVnd: 3100n } }), 1);
  const botPath = 'admin/bots/' + botId;
  await call(botPath, owner, { uiConfigJson: { welcomeMessage: 'Fixture greeting' } }, 200, 'PATCH');
  const versions = await call(botPath + '/template-versions', owner);
  assert.equal(versions.versions.length, 1);
  await call(botPath + '/template-versions/' + versions.versions[0].id + '/restore', owner, { version: versions.version });
  const audit = await call('admin/audit-logs?bot_id=' + botId + '&action=BOT_TEMPLATE_VERSION', owner);
  assert.equal(audit.items.length, 2);
  assert.ok(audit.items.every(item => !Object.hasOwn(item.metadataRedacted, 'templateEncrypted')));
  const ledger = (s, day) => 'admin/payments/reconciliation?bot_id=' + s.botId + '&date=' + day;
  const statement = (version, bankInVnd, bankOutVnd) => ({ version, bankInVnd, bankOutVnd, statementRef: 'QA-BANK', requestId: randomUUID() });
  mark('Invalid unallocated refund: GET blockers, POST 409, no closure');
  await call(ledger(invalid, d1), actors.SUPPORT.token, undefined, 403);
  const wrong = await call(ledger(invalid, d1), owner);
  assert.match(wrong.blockers.join(), /chưa phân bổ/);
  await call(ledger(invalid, d1), owner, statement(wrong.version, '10000', '10000'), 409);
  assert.equal(await db.reconciliationClosure.count(), 0);
  mark('D1 concurrent close, D2 refund and late allocation');
  const day1 = ledger(daily, d1), day2 = ledger(daily, d2);
  const preview = await call(day1, owner);
  assert.deepEqual(preview.blockers, []);
  await call(day1, owner, statement(preview.version, '35001', '0'), 409);
  const statuses = await Promise.all([owner, accountant].map(async token => (await fetch(origin + '/api/' + day1, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(statement(preview.version, '35000', '0')),
  })).status));
  assert.deepEqual(statuses.sort(), [201, 409]);
  const saved = await call(day1, owner);
  await order(daily, late.id, second, true);
  await db.refund.create({ data: { ...refund, transactionId: extra.id, createdAt: second, updatedAt: second, bankRefCode: 'QA-DAILY' } });
  const next = await call(day2, accountant);
  assert.deepEqual([next.salesVnd, next.heldVnd, next.adjustments.length, next.blockers], ['25000', '-35000', 2, []]);
  await call(day2, accountant, statement(next.version, '0', '10000'));
  assert.deepEqual(await call(day1, owner), saved);
  const history = 'admin/payments/refunds?bot_id=' + botId + '&transaction_id=' + current.id;
  await call(history, actors.SUPPORT.token, undefined, 403);
  await call('admin/payments/refunds?bot_id=' + invalid.botId + '&transaction_id=' + current.id, owner, undefined, 404);
  mark('Real browser login and refund through packaged HTTP API');
  await browserChecks(main, actors, password);
  const result = await call(history, owner);
  assert.deepEqual(result.refunds.map(r => r.status), ['COMPLETED']);
  assert.equal(await db.walletDeposit.count() + await db.jobOutbox.count(), 0);
  assert.equal(await db.auditLog.count({ where: { botId, action: { in: ['REFUND_REQUEST','REFUND_COMPLETED'] } } }), 2);
  mark('Logout, crash/restart, session revocation and durable receipts');
  await call('auth/logout', owner, {});
  await call('auth/me', owner, undefined, 401);
  await stop();
  await start();
  await call('auth/me', owner, undefined, 401);
  assert.deepEqual(await call(day1, accountant), saved);
  assert.equal((await call(history, accountant)).refunds.length, 1);
  await stop();
  if (process.env.RESTORE_DATABASE_URL) await restoreChecks(source);
  mark('Runtime smoke passed');
}

async function browserChecks({ botId, productId }, actors, password) {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  const errors = [];
  const visit = async (role, width) => {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.name));
    page.on('console', msg => { if (msg.type() === 'error') errors.push('console ' + new URL(page.url()).pathname); });
    page.on('response', res => { if (res.status() >= 400) errors.push(res.status() + ' ' + new URL(res.url()).pathname); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith('/api/')) return route.continue();
      const path = /^\/(?:admin|shop|login)(?:\/|$)/.test(url.pathname) ? '/index.html' : url.pathname;
      return route.fulfill({ path: join(process.cwd(), 'apps/web/dist', path) });
    });
    await page.goto(origin + '/login');
    await page.locator('form input[type="text"]').first().fill(actors[role].username);
    await page.locator('form input[type="password"]').fill(password);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL('**/admin/**');
    const go = async route => {
      const path = route.startsWith('/') ? route : '/admin/' + route;
      await page.goto(origin + path + '?bot_id=' + botId + '&method=BANK', { waitUntil: 'networkidle' });
      assert.equal(new URL(page.url()).pathname, path);
      assert.ok((await page.locator('body').innerText()).trim().length > 10);
      if (!await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)) errors.push('overflow ' + width + ' ' + path);
    };
    if (role === 'OWNER') {
      await go('financial-alerts');
      await page.getByRole('button', { name: /Xử lý UNASSIGNED/ }).first().click();
      await page.getByLabel('Mã hồ sơ').fill('QA-ALERT-01');
      await page.getByRole('button', { name: 'Lưu xử lý' }).click();
      await page.getByText(/Admin #.*QA-ALERT-01/).waitFor();
      await db.bot.update({ where: { id: botId }, data: { isActive: true } });
      try {
        const pages = ['dashboard', 'bots', 'categories', 'products', 'products/' + productId + '/accounts',
          'orders', 'users', 'tickets', 'broadcast', 'suppliers', 'partner-api', 'settings', 'account/profile',
          'account/activity', 'financial-alerts', 'account/subscription', 'payments/domestic', '/shop/' + botId];
        for (const w of [1440, 820, 390]) {
          mark('Browser routes ' + w);
          await page.setViewportSize({ width: w, height: 900 });
          for (const route of pages) await go(route);
          if (errors.length) break;
        }
      } finally {
        await db.bot.update({ where: { id: botId }, data: { isActive: false } });
      }
    }
    mark('Browser refund ' + role);
    await go('payments/domestic');
    if (role === 'OWNER') {
      await page.getByRole('button', { name: 'Đối soát ngày' }).click();
      await page.getByText('Kho hiện tại').waitFor();
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: /Xem lịch sử ACB/ }).click();
    await page.getByRole('button', { name: /Xem chi tiết giao dịch/ }).click();
    await page.getByRole('button', { name: 'Chứng từ hoàn tiền' }).click();
    const dialog = page.getByRole('dialog');
    const create = role === 'OWNER';
    await dialog.getByRole('button', { name: create ? 'Lập phiếu' : /Đối chiếu phiếu/ }).click();
    await dialog.getByRole('textbox', { name: create ? 'Lý do hoàn' : 'Mã chi UNC/FT', exact: true }).fill(create ? 'Fixture refund' : 'FT-QA-10');
    if (!create) {
      await dialog.getByLabel('Số tiền thực chi (đ)').fill('12000');
      await dialog.getByLabel('Thời điểm chi (UTC+7)').fill(new Date(Date.now()+7*3600000-10000).toISOString().slice(0,19));
    }
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: create ? 'Gửi phiếu chờ duyệt' : 'Xác nhận đã chi' }).click();
    await dialog.getByText(create ? 'Chờ duyệt' : /Đã xác nhận chi · FT-QA-10/).waitFor();
    await page.close();
  };
  try {
    await visit('OWNER', 1440);
    await visit('ACCOUNTANT', 820);
    assert.equal(errors.length, 0);
  } finally {
    if (errors.length) console.error([...new Set(errors)].slice(0, 20));
    await browser.close();
  }
}

async function restoreChecks(source) {
  mark('Backup and isolated restore');
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const destination = testTarget(process.env.RESTORE_DATABASE_URL);
  assert(source.host === destination.host && source.pathname !== destination.pathname);
  process.env.TEST_DATABASE_URL = destination.href;
  await verify();
  const blank = new PrismaClient({ datasourceUrl: destination.href });
  try {
    const [state] = await blank.$queryRawUnsafe("SELECT NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace) AS empty");
    assert.equal(state.empty, true);
  } finally { await blank.$disconnect(); }
  const dump = join(require('node:os').tmpdir(), randomUUID() + '.dump');
  const pg = (file, url, args) => {
    const r = spawnSync(file, ['-h', url.hostname, '-p', url.port, '-U', decodeURIComponent(url.username), '-d', url.pathname.slice(1), ...args],
      { env: { ...env, PGPASSWORD: decodeURIComponent(url.password) }, windowsHide: true, stdio: 'ignore' });
    assert.equal(r.status, 0, file);
  };
  try {
    pg('pg_dump', source, ['-Fc', '-f', dump]);
    pg('pg_restore', destination, ['--single-transaction', '--exit-on-error', dump]);
  } finally { if (fs.existsSync(dump)) fs.unlinkSync(dump); }
  const restored = new PrismaClient({ datasourceUrl: destination.href });
  try {
    assert.deepEqual(await restored.reconciliationClosure.findMany({ orderBy: { id: 'asc' } }),
      await db.reconciliationClosure.findMany({ orderBy: { id: 'asc' } }));
    assert.deepEqual(await restored.refund.findMany({ orderBy: { id: 'asc' } }), await db.refund.findMany({ orderBy: { id: 'asc' } }));
    assert.deepEqual(await restored.refundSettlement.findMany(), await db.refundSettlement.findMany());
    assert.deepEqual(await restored.walletLedger.findMany({ orderBy: { id: 'asc' } }),
      await db.walletLedger.findMany({ orderBy: { id: 'asc' } }));
  } finally { await restored.$disconnect(); }
  for (const override of [{}, { APP_ENCRYPTION_KEY: dummy() }, { APP_HASH_PEPPER: dummy() }]) {
    const check = spawnSync(process.execPath, ['scripts/verify-restore.cjs', root], { encoding: 'utf8', windowsHide: true,
      env: { ...env, DATABASE_URL: destination.href, RESTORE_DATABASE_URL: destination.href,
        RESTORE_DATA_DIRECTORY: process.env.TEST_DATABASE_DIRECTORY, ...override } });
    assert.equal(check.status, Object.keys(override).length ? 2 : 0);
    console.log(check.stdout.trim());
  }
}
exercise().catch(error => {
  console.error('Smoke failed at', stage, error.name, error.code || '',
    error.stack.split('\n').filter(s => s.includes('smoke-runtime.cjs:')).slice(0, 2));
  process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
  await stop();
  await Promise.all([db.$disconnect(), limited.$disconnect()]);
});
