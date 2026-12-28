// Run against the local web build with playwright-core and CHROME_PATH, as in admin-switch.cjs.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

test('wallet review requires the right Telegram account and submits the displayed Binance reference', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    const origin = 'http://127.0.0.1:49001';
    const dist = path.resolve(__dirname, '../dist');
    const row = {
      id: 70, user: { telegramUserId: 12345678, username: 'buyer' }, amountVnd: 50000,
      binanceJson: { usdtAmount: '2.00', network: 'BEP20', walletAddress: '0x' + 'a'.repeat(40) },
      reference: 'b'.repeat(64), createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    const calls = [];
    await page.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/admin/payments/international') return route.fulfill({ path: path.join(dist, 'index.html') });
      if (/^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) return route.fulfill({ path: path.join(dist, url.pathname) });
      if (url.pathname === '/api/admin/payments/binance/deposits/70/confirm' && req.method() === 'POST') {
        calls.push([url.searchParams.get('bot_id'), req.postDataJSON()]);
        return route.fulfill({ json: { id: 70, amountVnd: 50000 } });
      }
      const data = {
        '/api/auth/me': { id: 1, username: 'QA', isSuperAdmin: true, internalMode: true },
        '/api/admin/bots': [{ id: 1, name: 'Shop', username: 'test_bot' }],
        '/api/admin/payments/settings': { binanceApiReady: true, settings: {
          binanceEnabled: true, binanceRoutes: [{ method: 'BSC', destination: row.binanceJson.walletAddress, enabled: true }],
          usdtRateVnd: 25000,
        } },
        '/api/admin/payments/binance/deposits': { items: calls.length ? [] : [row], hasMore: false },
      };
      return route.fulfill({ json: data[url.pathname] ?? { items: [] } });
    });
    await page.addInitScript(() => {
      const claims = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600, sid: 'fixture' }));
      localStorage.setItem('bot_admin_token', 'fixture.' + claims + '.fixture');
    });
    await page.goto(origin + '/admin/payments/international?bot_id=1');
    await page.getByRole('button', { name: 'Đối soát', exact: true }).click();
    const field = page.getByLabel('Nhập lại ID Telegram đã xác minh');
    const confirm = page.getByRole('button', { name: 'Kiểm tra Binance và cộng ví' });
    await field.fill('123');
    assert(await confirm.isDisabled());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await field.fill('12345678');
    assert(await confirm.isDisabled());
    await page.getByLabel('Mã chứng từ xác minh người chuyển').fill('TEST-PROOF-710');
    await confirm.click();
    await page.getByText(/Đã cộng .* vào ví Telegram 12345678/).waitFor();
    assert.deepEqual(calls, [['1', { telegramUserId: '12345678', reference: row.reference, senderEvidence: 'TEST-PROOF-710' }]]);
  } finally {
    await browser.close();
  }
});
