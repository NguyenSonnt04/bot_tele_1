/* Run after building web, with playwright-core available and CHROME_PATH set.
 * The browser receives only local build files and synthetic API responses. */
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

test('changing bots while a ticket request is pending never shows the old bot or draft', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    const origin = 'http://127.0.0.1:49001';
    const bots = ['Alpha', 'Beta'].map((name, index) => ({ id: index + 1, name, username: name + '_bot' }));
    const ticket = (id, name) => ({
      id, subject: name, status: 'NEED_REPLY', botUser: { telegramUserId: '555' },
      order: { id, orderCode: 'NT' + id, product: { name: 'Fixture' }, accounts: [] }, messages: [],
    });
    const alpha = ticket(11, 'Alpha request');
    const beta = ticket(22, 'Beta request');
    const second = ticket(23, 'Second request');
    const dist = path.resolve(__dirname, '../dist');
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/admin/tickets') return route.fulfill({ path: path.join(dist, 'index.html') });
      if (/^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) return route.fulfill({ path: path.join(dist, url.pathname) });
      const data = {
        '/api/auth/me': { id: 1, username: 'QA', isSuperAdmin: true, internalMode: true },
        '/api/admin/bots': bots,
        '/api/admin/tickets/22': beta,
        '/api/admin/tickets/23': second,
      };
      if (url.pathname === '/api/admin/tickets') {
        const slow = url.searchParams.get('bot_id') === '1';
        if (slow) await gate;
        return route.fulfill({ json: { items: slow ? [alpha] : [beta, second], pagination: { totalPages: 1 } } });
      }
      return route.fulfill({ json: data[url.pathname] ?? { items: [] } });
    });
    await page.addInitScript(() => {
      const claims = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600, sid: 'fixture' }));
      localStorage.setItem('bot_admin_token', 'fixture.' + claims + '.fixture');
    });
    const pending = page.waitForRequest('**/api/admin/tickets?bot_id=1*');
    await page.goto(origin + '/admin/tickets?bot_id=1');
    await pending;
    await page.getByRole('button', { name: /Alpha/ }).click();
    await page.getByText('Beta', { exact: true }).first().click();
    await page.getByText(/Beta request/).first().waitFor();
    const oldResponse = page.waitForResponse('**/api/admin/tickets?bot_id=1*');
    release();
    await oldResponse;
    await page.getByText(/Beta request/).first().click();
    const draft = page.getByPlaceholder(/Nhập phản hồi/);
    await draft.fill('only for Beta');
    await page.getByText(/Second request/).first().click();
    await page.waitForURL(/ticket_id=23/);
    assert.equal(await draft.inputValue(), '');
    await draft.fill('only for Second');
    await page.goBack();
    await page.getByRole('heading', { name: /Ticket #22/ }).waitFor();
    assert.equal(await draft.inputValue(), 'only for Beta');
    await page.goForward();
    await page.getByRole('heading', { name: /Ticket #23/ }).waitFor();
    assert.equal(await draft.inputValue(), 'only for Second');
    assert.equal(await page.getByText(/Alpha request/).count(), 0);
    await page.getByRole('button', { name: /Chọn bot, đang xem Beta/ }).click();
    await page.getByText('Alpha', { exact: true }).first().click();
    await page.getByText(/Alpha request/).first().waitFor();
    assert.equal(await draft.count(), 0);
    await page.goBack();
    await page.getByRole('heading', { name: /Ticket #23/ }).waitFor();
    assert.equal(await draft.inputValue(), '');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
