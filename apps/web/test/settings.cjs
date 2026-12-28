const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const origin = 'http://127.0.0.1:49006';
const dist = path.resolve(__dirname, '../dist');
const key = 'botdesk_notification_preferences';
const session = id => 'fixture.' + Buffer.from(JSON.stringify({
  sid: 'settings-' + id, exp: Math.floor(Date.now() / 1000) + 600,
})).toString('base64url') + '.fixture';

test('notification preferences stay local to a verified account and report corrupt storage or write failure', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1280, height: 850 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  await page.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (req.isNavigationRequest()) return route.fulfill({ path: path.join(dist, 'index.html') });
    if (/^\/(assets|logos)\/[\w.-]+$/.test(url.pathname)) return route.fulfill({ path: path.join(dist, url.pathname) });
    assert.equal(req.method(), 'GET');
    const id = req.headers().authorization === 'Bearer ' + second ? 2 : 1;
    const data = {
      '/api/auth/me': { id, username: 'QA' + id, isSuperAdmin: false },
      '/api/admin/bots': [{ id: 1, name: 'QA' }],
      '/api/admin/system-settings': { currency: 'USD', language: 'en', timezone: 'UTC', defaultLandingPage: '/admin/dashboard' },
    };
    return route.fulfill({ json: data[url.pathname] ?? {} });
  });
  const first = session(1), second = session(2);
  await page.addInitScript(({ key, first }) => {
    if (!localStorage.getItem('bot_admin_token')) {
      localStorage.setItem('bot_admin_token', first);
      localStorage.setItem(key, JSON.stringify({ orders: false }));
    }
  }, { key, first });
  await page.goto(origin + '/admin/settings?bot_id=1');
  await page.getByText(/chốt sổ vẫn theo giờ Việt Nam/).waitFor();
  await page.getByText(/vẫn dùng VND/).waitFor();
  await page.getByText(/vẫn dùng tiếng Việt/).waitFor();
  const open = () => page.getByRole('button', { name: 'Thông báo', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Đơn hàng mới' });
  const saved = page.getByText('Đã lưu tùy chọn trên trình duyệt này.');
  await open();
  await page.getByText(/không bật gửi cảnh báo/).waitFor();
  assert.equal(await toggle.isChecked(), true);
  await toggle.click();
  await saved.waitFor();
  assert.equal(await toggle.isChecked(), false);
  const change = token => page.evaluate(value => localStorage.setItem('bot_admin_token', value), token);
  await change(second);
  await toggle.click();
  await page.getByText(/Phiên đăng nhập đã thay đổi/).waitFor();
  assert.equal(await saved.count(), 0);
  await page.reload();
  await open();
  assert.equal(await toggle.isChecked(), true);
  await change(first);
  await page.reload();
  await open();
  assert.equal(await toggle.isChecked(), false);

  for (const malformed of ['{', JSON.stringify({ browser: true, security: true, service: true, orders: 'false' })]) {
    await page.evaluate(([key, raw]) => localStorage.setItem(key + ':1', raw), [key, malformed]);
    await page.reload();
    await open();
    await page.getByText(/Không đọc được tùy chọn/).waitFor();
    assert.equal(await toggle.isChecked(), true);
  }
  await page.evaluate(key => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key + ':1') throw new DOMException('storage full', 'QuotaExceededError');
      return write.call(this, name, value);
    };
  }, key);
  await toggle.click();
  await page.getByText(/Không lưu được tùy chọn/).waitFor();
  assert.equal(await toggle.isChecked(), true);
  assert.equal(await saved.count(), 0);
});
