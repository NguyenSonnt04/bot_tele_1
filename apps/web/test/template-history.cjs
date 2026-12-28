const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

async function fixture(t, role, width = 390) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 860 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  const errors = [], posts = [], reads = [];
  const origin = 'http://127.0.0.1:49001';
  const dist = path.resolve(__dirname, '../dist');
  const bot = { id: 1, name: 'Shop', username: 'shop_bot', uiConfigJson: { welcomeMessage: 'Bản mới' } };
  const older = { welcomeMessage: 'Bản cũ' };
  const version = 'a'.repeat(64);
  page.on('pageerror', e => errors.push(e.name));
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/admin/bot-ui') return route.fulfill({ path: path.join(dist, 'index.html') });
    if (/^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) return route.fulfill({ path: path.join(dist, url.pathname) });
    if (url.pathname === '/api/admin/bots/1/template-versions') {
      reads.push(req.method());
      return route.fulfill({ json: {
        currentValues: bot.uiConfigJson, version: reads.length === 1 ? version : 'b'.repeat(64),
        versions: [{ id: '98', createdAt: '2026-12-20T09:00:00Z', values: older },
          { id: '97', createdAt: '2026-12-19T09:00:00Z', values: { welcomeMessage: 'Bản đầu' } }],
      } });
    }
    if (url.pathname === '/api/admin/bots/1/template-versions/98/restore') {
      posts.push([req.method(), req.postDataJSON()]);
      await new Promise(resolve => setTimeout(resolve, 110));
      if (posts.length === 1) return route.fulfill({ status: 409, json: { message: 'Phiên bản đã thay đổi.' } });
      bot.uiConfigJson = older;
      return route.fulfill({ json: bot });
    }
    const data = {
      '/api/auth/me': { id: 9, username: 'QA', isSuperAdmin: false, permissions: [{ botId: '1', role }] },
      '/api/admin/bots': [bot],
      '/api/admin/bots/1/custom-emojis': [],
    };
    return route.fulfill({ json: data[url.pathname] ?? { items: [] } });
  });
  await page.addInitScript(() => {
    const claims = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600, sid: 'fixture' }));
    localStorage.setItem('bot_admin_token', 'fixture.' + claims + '.fixture');
  });
  await page.goto(origin + '/admin/bot-ui?bot_id=1');
  const welcome = page.getByRole('textbox', { name: 'Lời chào (/start)', exact: true });
  await welcome.waitFor();
  const button = name => page.getByRole('button', { name, exact: true });
  return { page, reads, posts, errors, welcome, button };
}

test('template history stays private, uses explicit confirmation and requires a fresh review after conflicts', async t => {
  const { page, reads, posts, errors, welcome, button } = await fixture(t, 'OWNER');
  const dialog = page.getByRole('dialog');
  const open = button('Lịch sử mẫu tin');
  const restore = button('Khôi phục mẫu tin');
  const confirm = dialog.getByRole('checkbox');
  assert.equal(reads.length, 0);
  await open.click();
  await dialog.getByText('Bản cũ', { exact: true }).waitFor();
  await dialog.getByText('Bản mới', { exact: true }).waitFor();
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.equal(await restore.isDisabled(), true);
  await confirm.check();
  const select = dialog.getByRole('combobox', { name: 'Phiên bản mẫu tin' });
  await select.click();
  await page.getByRole('option', { name: /#97/ }).click();
  await dialog.getByText('Bản đầu', { exact: true }).waitFor();
  assert.equal(await confirm.isChecked(), false);
  await select.click();
  await page.getByRole('option', { name: /#98/ }).click();
  await confirm.check();
  await restore.evaluate(element => { element.click(); element.click(); });
  await dialog.getByText('Phiên bản đã thay đổi.').waitFor();
  assert.equal(posts.length, 1);
  await button('Tải lại lịch sử').click();
  await confirm.waitFor();
  assert.equal(await confirm.isChecked(), false);
  await confirm.check();
  await restore.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await welcome.inputValue(), 'Bản cũ');
  assert.equal(await button('Lưu thay đổi').isDisabled(), true);
  assert.deepEqual(reads, ['GET', 'GET']);
  assert.deepEqual(posts, [['POST', { version: 'a'.repeat(64) }], ['POST', { version: 'b'.repeat(64) }]]);
  assert.deepEqual(errors, []);
});

test('editing a template blocks restore without losing the unsaved draft', async t => {
  const { page, welcome, posts, button } = await fixture(t, 'OWNER', 1440);
  await welcome.fill('Nháp riêng');
  await button('Lịch sử mẫu tin').click();
  await page.getByText(/Hãy lưu hoặc bỏ thay đổi/).waitFor();
  assert.equal(await button('Khôi phục mẫu tin').isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await welcome.inputValue(), 'Nháp riêng');
  assert.deepEqual(posts, []);
});

test('support cannot read or restore template versions', async t => {
  const { button, reads, posts } = await fixture(t, 'SUPPORT', 820);
  assert.equal(await button('Lịch sử mẫu tin').count(), 0);
  assert.deepEqual(reads, []);
  assert.deepEqual(posts, []);
});
