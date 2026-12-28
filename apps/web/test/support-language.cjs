const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

test('support follows the bot language through ticket creation and replies', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 800 } });
  page.setDefaultTimeout(5000);
  const origin = 'http://127.0.0.1:49001';
  const dist = path.resolve(__dirname, '../dist');
  const order = { id: '7', orderCode: 'NT7', product: { name: 'Demo' } };
  const ticket = { id: '9', subject: 'Login issue', order, status: 'NEED_REPLY', messages: [] };
  await page.addInitScript(() => {
    window.Telegram = { WebApp: { initData: 'test', ready() {}, expand() {} } };
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/support.html' || /^\/assets\/[\w.-]+$/.test(url.pathname)) {
      return route.fulfill({ path: path.join(dist, url.pathname) });
    }
    if (url.pathname === '/api/support/1/list') {
      return route.fulfill({ json: { name: 'Store', tickets: [], orders: [order] } });
    }
    if (url.pathname === '/api/support/1/create') return route.fulfill({ json: { id: '9' } });
    if (url.pathname === '/api/support/1/9/messages') return route.fulfill({ json: ticket });
    if (url.pathname === '/api/support/1/9/reply') {
      return route.fulfill({ status: 400, json: { message: 'Yêu cầu đã đóng hoặc không tồn tại.' } });
    }
    return route.abort();
  });
  await page.goto(origin + '/support.html?bot=1&lang=en');
  await page.getByText('You have no support tickets yet.').waitFor();
  assert.equal(await page.title(), 'Support');
  await page.getByRole('button', { name: 'New ticket' }).click();
  await page.getByRole('combobox').click();
  await page.getByRole('option', { name: 'NT7 · Demo' }).click();
  await page.getByLabel('Subject').fill('Login issue');
  await page.getByLabel('Message').fill('Cannot sign in');
  await page.getByRole('button', { name: 'Submit ticket' }).click();
  await page.getByText('Order NT7 · Open').waitFor();
  await page.getByPlaceholder('Type your reply').fill('More details');
  await page.getByRole('button', { name: 'Send reply' }).click();
  assert.equal(await page.getByRole('alert').innerText(), 'This ticket is closed or unavailable.');
  await page.goto(origin + '/support.html?bot=1');
  await page.getByText('Bạn chưa có yêu cầu hỗ trợ.').waitFor();
  assert.equal(await page.title(), 'Hỗ trợ');
});
