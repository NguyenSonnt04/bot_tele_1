// Run against the local web build with playwright-core and CHROME_PATH, as in admin-switch.cjs.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

test('bot UI preserves edits across tabs, saves only changed settings and previews on mobile', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.setDefaultTimeout(5000);
    const errors = [],
      patches = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const origin = 'http://127.0.0.1:49001';
    const dist = path.resolve(__dirname, '../dist');
    const bot = {
      id: 1,
      name: 'Shop',
      username: 'shop_bot',
      channelUrl: 'https://t.me/shop',
      uiConfigJson: null,
    };
    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/admin/bot-ui')
        return route.fulfill({ path: path.join(dist, 'index.html') });
      if (/^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname))
        return route.fulfill({ path: path.join(dist, url.pathname) });
      if (req.method() === 'PATCH' && url.pathname === '/api/admin/bots/1') {
        const patch = req.postDataJSON();
        patches.push(patch);
        bot.uiConfigJson = patch.uiConfigJson;
        return route.fulfill({ json: bot });
      }
      const data = {
        '/api/auth/me': { id: 1, username: 'QA', isSuperAdmin: true, internalMode: true },
        '/api/admin/bots': [bot],
        '/api/admin/bots/1/custom-emojis': [{ emoji: '📦', customEmojiId: '123456789012345678' }],
      };
      return route.fulfill({ json: data[url.pathname] ?? { items: [] } });
    });
    await page.addInitScript(() => {
      const claims = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600, sid: 'fixture' }));
      localStorage.setItem('bot_admin_token', 'fixture.' + claims + '.fixture');
    });
    await page.goto(origin + '/admin/bot-ui?bot_id=1');
    const role = (role, name) => page.getByRole(role, { name, exact: true });
    const tab = (name) => role('tab', name).click();
    const button = (name) => role('button', name);
    const field = (name) => role('textbox', name);
    const save = button('Lưu thay đổi');
    const welcome = field('Lời chào (/start)');
    await welcome.waitFor();
    assert(await save.isDisabled());
    await welcome.fill('Xin chào ...!');
    await welcome.evaluate((node) => node.setSelectionRange(9, 12));
    await button('Chèn biến vào Lời chào (/start)').click();
    await page.getByRole('button', { name: /Kênh thông báo.*channelUrl/ }).click();
    await page.getByText('Xin chào t.me/shop!').waitFor();
    assert.equal(await welcome.inputValue(), 'Xin chào {{channelUrl}}!');
    await tab('Thao tác nhanh');
    await button('Sửa 📦 Đơn hàng của tôi').click();
    await field('Tên nút').fill('Đơn của bạn');
    await button('Chọn').click();
    await button('📦').click();
    await button('Xong').click();
    await role('switch', 'Hiển thị 💰 Nạp tiền').click();
    await tab('Danh mục');
    await role('group', 'Số cột danh mục').getByRole('button', { name: '3 cột' }).click();
    await tab('Sản phẩm');
    await role('switch', 'Ẩn sản phẩm hết hàng').click();
    await tab('Chi tiết sản phẩm');
    await field('Hướng dẫn thanh toán').fill('Kiểm tra đơn.');
    await save.click();
    await page.getByText(/Đã lưu cấu hình Giao diện Bot/).waitFor();
    assert.deepEqual(patches, [
      {
        uiConfigJson: {
          welcomeMessage: 'Xin chào {{channelUrl}}!',
          ordersBtnLabel: 'Đơn của bạn',
          buttonIcons: { orders: '123456789012345678' },
          showDepositBtn: false,
          mainMenuColumns: 3,
          hideOutOfStock: true,
          paymentGuide: 'Kiểm tra đơn.',
        },
      },
    ]);
    await page.setViewportSize({ width: 375, height: 812 });
    await tab('Menu chính');
    await welcome.fill('Bản nháp');
    await button('Xem trước trên Telegram').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Bản nháp').waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await button('Bỏ thay đổi').click();
    assert.equal(await welcome.inputValue(), 'Xin chào {{channelUrl}}!');
    assert(await save.isDisabled());
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
