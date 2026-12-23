// Run against the local web build with playwright-core and CHROME_PATH, as in admin-switch.cjs.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

test('a successful product save opens a temporary dialog without moving the filters', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const origin = 'http://127.0.0.1:49001';
    const dist = path.resolve(__dirname, '../dist');
    let product;
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/admin/products') return route.fulfill({ path: path.join(dist, 'index.html') });
      if (/^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) return route.fulfill({ path: path.join(dist, url.pathname) });
      if (/^\/api\/admin\/products(\/1)?$/.test(url.pathname) && ['POST', 'PATCH'].includes(request.method())) {
        const data = request.postDataJSON();
        if (data.name === 'Error') return route.fulfill({ status: 400, json: { message: 'Lỗi lưu thử nghiệm' } });
        product = { id: 1, availableCount: 0, soldCount: 0, ...data };
        return route.fulfill({ json: product });
      }
      const data = {
        '/api/auth/me': { id: 1, username: 'QA', isSuperAdmin: true, internalMode: true },
        '/api/admin/bots': [{ id: 1, name: 'QA', username: 'qa_bot' }],
        '/api/admin/products': product ? [product] : [],
        '/api/admin/products/1': product,
        '/api/admin/categories': [],
        '/api/admin/products/price-groups': [],
      };
      return route.fulfill({ json: data[url.pathname] ?? { items: [] } });
    });
    await page.addInitScript(() => {
      const claims = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600, sid: 'fixture' }));
      localStorage.setItem('bot_admin_token', 'fixture.' + claims + '.fixture');
    });
    await page.goto(origin + '/admin/products?bot_id=1');
    const add = page.getByRole('button', { name: 'Thêm sản phẩm', exact: true });
    const filter = page.getByPlaceholder('Tìm theo tên sản phẩm...');
    await filter.waitFor();
    await filter.evaluate(el => Promise.all(el.ownerDocument.getAnimations()
      .filter(a => a.effect.getComputedTiming().endTime < Infinity).map(a => a.finished.catch(() => {}))));
    const before = await filter.boundingBox();
    const dialog = page.getByRole('dialog', { name: 'Đã lưu sản phẩm' });
    async function checkDialog(expectedName, preview) {
      await dialog.getByText(expectedName, { exact: true }).waitFor();
      await dialog.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
      if (process.env.MODAL_PREVIEW_PATH) {
        await page.screenshot({ path: path.join(process.env.MODAL_PREVIEW_PATH, preview) });
      }
    }
    const name = page.locator('#product-editor input[name="name"]');
    await add.click();
    await name.fill('Gói dịch vụ 30 ngày');
    await page.getByRole('button', { name: 'Tạo sản phẩm' }).click();
    await checkDialog('Gói dịch vụ 30 ngày', 'desktop.png');
    assert.equal(await filter.isVisible(), true);
    assert.equal((await filter.boundingBox()).y, before.y);
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Sửa', exact: true }).click();
    await name.fill('Error');
    const update = page.getByRole('button', { name: 'Cập nhật', exact: true });
    await update.click();
    await page.getByText('Lỗi lưu thử nghiệm').waitFor();
    assert.equal(await dialog.count(), 0);
    await page.setViewportSize({ width: 360, height: 780 });
    const longName = 'A'.repeat(200);
    await name.fill(longName);
    await update.click();
    await checkDialog(longName, 'phone.png');
    const box = await dialog.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 360);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden', timeout: 1200 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
