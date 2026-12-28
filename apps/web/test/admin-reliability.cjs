// Run against the production build with playwright-core and CHROME_PATH as in admin-switch.cjs.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const { test, before, after } = require('node:test');

const origin = 'http://127.0.0.1:49005';
const dist = path.resolve(__dirname, '../dist');
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true }); });
after(async () => { await browser?.close(); });

async function fixture(t, pathname, handle, width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  const claims = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600, sid: 'review' })).toString('base64url');
  const auth = 'fixture.' + claims + '.fixture';
  if (pathname.startsWith('/admin')) {
    await page.addInitScript(value => {
      if (!localStorage.getItem('bot_admin_token')) localStorage.setItem('bot_admin_token', value);
    }, auth);
  }
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (req.isNavigationRequest()) return route.fulfill({ path: path.join(dist, 'index.html') });
    if (/^\/(assets|logos)\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) return route.fulfill({ path: path.join(dist, url.pathname) });
    const data = {
      '/api/auth/login': { accessToken: auth },
      '/api/auth/me': { id: '1', username: 'QA', isSuperAdmin: true, internalMode: false },
      '/api/admin/bots': [{ id: '1', username: 'QA_bot', name: 'QA', uiConfigJson: {} }],
    };
    const response = await handle(url.pathname, req);
    return route.fulfill(response ?? { json: data[url.pathname] ?? { items: [], pagination: { totalPages: 1 } } });
  });
  await page.goto(origin + pathname);
  return page;
}

test('login waits for the configured landing page and keeps the selected bot', async t => {
  const page = await fixture(t, '/login', async url => {
    if (url === '/api/admin/system-settings') {
      await new Promise(resolve => setTimeout(resolve, 200));
      return { json: { defaultLandingPage: '/admin/products' } };
    }
    if (['/api/admin/categories', '/api/admin/products'].includes(url)) return { json: [] };
    if (url === '/api/admin/dashboard') return { status: 503, json: { message: 'Unavailable' } };
  }, 1440);
  await page.locator('#username').fill('fixture');
  await page.locator('#password').fill('fixture');
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.waitForURL('**/admin/products?bot_id=1');
  await page.getByText('Quản lý Sản phẩm', { exact: true }).waitFor();
});

test('recipient opt-ins are cleared on cancel, destination change and form notifications off', async t => {
  const base = '/api/admin/bots/1/recipients';
  const page = await fixture(t, '/admin/bot-settings?bot_id=1', url => {
    if (url === base) return { json: [] };
    if (url === base + '/threads') return { json: { chatId: '2', isForum: false, threads: [] } };
  });
  await page.getByRole('tab', { name: 'Thông báo Telegram' }).click();
  const add = page.getByRole('button', { name: 'Thêm nơi nhận' });
  await add.click();
  const include = page.getByRole('switch', { name: 'Kèm câu trả lời của khách' });
  const forms = page.getByRole('switch', { name: 'Khách hoàn tất biểu mẫu' });
  const deposits = page.getByRole('switch', { name: 'Nạp tiền thành công' });
  const address = page.getByPlaceholder('Chat ID, @username hoặc link t.me');
  await address.fill('1');
  await include.click();
  await deposits.click();
  await page.getByRole('button', { name: 'Hủy', exact: true }).click();
  await add.click();
  assert.equal(await include.isChecked(), false);
  assert.equal(await deposits.isChecked(), false);
  await address.fill('1');
  await include.click();
  await forms.click();
  await forms.click();
  assert.equal(await include.isChecked(), false);
  await include.click();
  await address.fill('2');
  assert.equal(await include.isChecked(), false);
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
});

test('ticket reply errors are visible and preserve the draft', async t => {
  const page = await fixture(t, '/admin/tickets?bot_id=1&ticket_id=9', url => {
    if (url === '/api/admin/tickets/9') return { json: {
      id: 9, status: 'NEED_REPLY', order: { orderCode: 'NT9', product: { name: 'QA' }, accounts: [] }, messages: [],
    } };
    if (url === '/api/admin/tickets/9/reply') return { status: 409, json: { message: 'Chưa thể gửi phản hồi.' } };
  }, 768);
  const draft = page.getByPlaceholder(/Nhập phản hồi/);
  await draft.fill('Bản nháp');
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Chưa thể gửi phản hồi.' }).waitFor();
  assert.equal(await draft.inputValue(), 'Bản nháp');
});

for (const failed of [false, true]) test('late ticket ' + (failed ? 'failure' : 'success') + ' is scoped to the submitted draft', async t => {
  const list = [7, 8].map(id => ({
    id, botId: 1, subject: 'Case ' + id, status: 'NEED_REPLY', botUser: { telegramUserId: String(id) },
    order: { orderCode: 'NT' + id, product: { name: 'Fixture' }, accounts: [] }, messages: [],
  }));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const posts = [];
  const page = await fixture(t, '/admin/tickets?bot_id=1&ticket_id=7', async (path, req) => {
    if (path === '/api/admin/tickets') return { json: { items: list, pagination: { totalPages: 1 } } };
    if (path.endsWith('/reply')) {
      assert.equal(path, '/api/admin/tickets/7/reply');
      assert.equal(new URL(req.url()).searchParams.get('bot_id'), '1');
      posts.push(req.postDataJSON());
      await gate;
      if (failed && posts.length === 1) return { status: 503, json: { message: 'Không gửi được #7' } };
      return { json: { message: { id: 99 } } };
    }
    const detail = list.find(row => path === '/api/admin/tickets/' + row.id);
    if (detail) return { json: detail };
  }, 768);
  const draft = page.getByPlaceholder(/Nhập phản hồi/);
  const send = page.getByRole('button', { name: 'Gửi', exact: true });
  const response = page.waitForResponse('**/api/admin/tickets/7/reply?bot_id=1');
  try {
    await draft.fill('Reply to 7');
    const sent = page.waitForRequest('**/api/admin/tickets/7/reply?bot_id=1');
    await send.evaluate(el => { el.click(); el.click(); });
    await sent;
    assert.equal(await send.isDisabled(), true);
    await page.getByText(/Case 8/).first().click();
    await page.getByRole('heading', { name: /Ticket #8/ }).waitFor();
    await draft.fill('Reply to 8');
  } finally {
    release();
  }
  await response;
  assert.equal(await draft.inputValue(), 'Reply to 8');
  assert.equal(await page.getByText('Không gửi được #7').count(), 0);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].content, 'Reply to 7');
  assert.match(posts[0].requestId, /^[0-9a-f-]{36}$/);
  await page.goBack();
  await page.getByRole('heading', { name: /Ticket #7/ }).waitFor();
  if (failed) {
    await page.getByText('Không gửi được #7').waitFor();
    assert.equal(await draft.inputValue(), 'Reply to 7');
    await send.click();
    await page.waitForFunction(() => document.querySelector('form input[placeholder^="Nhập phản hồi"]')?.value === '');
    assert.deepEqual(posts, [posts[0], posts[0]]);
  }
  assert.equal(await draft.inputValue(), '');
  await page.goForward();
  await page.getByRole('heading', { name: /Ticket #8/ }).waitFor();
  assert.equal(await draft.inputValue(), 'Reply to 8');
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
});

for (const route of ['users', 'categories', 'account/activity', 'account/profile', 'account/subscription', 'broadcast', 'tickets']) {
  test(route + ' reports failed requests and allows retry', async t => {
    const page = await fixture(t, '/admin/' + route + '?bot_id=1', url => {
      if (url === '/api/admin/' + (route === 'broadcast' ? 'broadcast/summary' : route)) return { status: 503, json: { message: 'Chưa thể tải dữ liệu.' } };
    });
    await page.getByRole('alert').filter({ hasText: 'Chưa thể tải dữ liệu.' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Thử lại', exact: true }).isEnabled(), true);
  });
}


test('shop blocks stale QR and delivery actions after refresh failure, preserves the draft on recovery', async t => {
  let reachable = true;
  const page = await fixture(t, '/shop/1', url => {
    if (url === '/api/shop/1') return { json: { name: 'Shop', products: [], vietQrEnabled: true } };
    if (url === '/api/shop/1/checkout') {
      if (!reachable) return { status: 503, json: { message: 'Tạm gián đoạn' } };
      return { json: { buyer: { name: 'QA' }, order: {
        orderCode: 'NT9', status: 'PENDING_PAYMENT', quantity: 1, totalVnd: '15000', paidVnd: '7500', dueVnd: '7500',
        reservedUntil: new Date(Date.now() + 60000).toISOString(), transferContent: 'NT9', deliveryStep: 1,
        payment: { bankCode: 'TEST', accountNumber: '000', accountHolder: 'QA' }, deliveryPrompt: 'Thông tin nhận hàng',
      } } };
    }
  });
  await page.evaluate(() => sessionStorage.setItem('botdesk-shop:1', JSON.stringify({ token: 'fixture' })));
  await page.reload();
  const field = page.getByLabel('Thông tin nhận hàng');
  await field.fill('Bản nháp');
  const copy = page.getByRole('button', { name: 'Sao chép nội dung chuyển khoản' });
  await copy.waitFor();
  reachable = false;
  await page.getByRole('alert').filter({ hasText: /Chưa xác minh/ }).waitFor({ timeout: 7000 });
  assert.equal(await copy.count(), 0);
  assert.equal(await field.isDisabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Gửi thông tin nhận hàng' }).isDisabled(), true);
  reachable = true;
  await page.getByRole('button', { name: 'Kiểm tra lại' }).click();
  await copy.waitFor();
  assert.equal(await field.inputValue(), 'Bản nháp');
  assert.equal(await field.isEnabled(), true);
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
});


test('customer lists and admin identity are not persisted in session storage', async t => {
  const page = await fixture(t, '/admin/tickets?bot_id=1', url => {
    if (url === '/api/admin/tickets') return { json: { items: [{
      id: 7, subject: 'Private ticket', status: 'NEED_REPLY', botUser: { telegramUserId: '777' },
      order: { orderCode: 'NT7', product: { name: 'Fixture' } },
    }], pagination: { totalPages: 1 } } };
  });
  await page.getByText(/Private ticket/).first().waitFor();
  await page.waitForFunction(() => sessionStorage.getItem('botdesk_rq_snap_v1') !== null);
  const roots = await page.evaluate(() => JSON.parse(sessionStorage.getItem('botdesk_rq_snap_v1')).entries.map(entry => entry.queryKey[0]));
  assert.equal(roots.includes('tickets'), false);
  assert.equal(roots.includes('auth-me'), false);
});

test('category edits disable repeat actions and show a rejected change', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const page = await fixture(t, '/admin/categories?bot_id=1', async (url, req) => {
    if (url === '/api/admin/categories') return { json: [{ id: 1, name: 'Fixture', isActive: true, sortOrder: 1 }] };
    if (url === '/api/admin/categories/1' && req.method() === 'PATCH') {
      await gate;
      return { status: 409, json: { message: 'Thông tin chưa được cập nhật.' } };
    }
  });
  const toggle = page.getByRole('switch', { name: /Fixture/ });
  try {
    const sent = page.waitForRequest('**/api/admin/categories/1');
    await toggle.click();
    await sent;
    assert.equal(await toggle.isDisabled(), true);
  } finally {
    release();
  }
  await page.getByRole('alert').filter({ hasText: 'Thông tin chưa được cập nhật.' }).waitFor();
  assert.equal(await toggle.isChecked(), true);
});

test('a session change in another tab drops the visible ticket and cached identity', async t => {
  const auth2 = 'fixture.' + Buffer.from(JSON.stringify({
    sid: 'other', exp: Math.floor(Date.now() / 1000) + 600,
  })).toString('base64url') + '.fixture';
  const page = await fixture(t, '/admin/tickets?bot_id=1', (url, req) => {
    if (url !== '/api/admin/tickets') return;
    const changed = req.headers().authorization === 'Bearer ' + auth2;
    return { json: { items: [{
      id: changed ? 8 : 7, subject: changed ? 'New session' : 'Old session', status: 'NEED_REPLY',
      botUser: { telegramUserId: '777' }, order: { orderCode: 'NT7', product: { name: 'Fixture' } },
    }], pagination: { totalPages: 1 } } };
  });
  await page.getByText(/Old session/).first().waitFor();
  const other = await page.context().newPage();
  try {
    await other.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await other.goto(origin);
    await other.evaluate(value => localStorage.setItem('bot_admin_token', value), auth2);
    await page.getByText(/New session/).first().waitFor();
    assert.equal(await page.getByText(/Old session/).count(), 0);
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('botdesk_rq_snap_v1'))?.sid === 'other');
  } finally {
    await other.close();
  }
});

test('broadcast separates skipped recipients from successful deliveries', async t => {
  const page = await fixture(t, '/admin/broadcast?bot_id=1', url => {
    if (url === '/api/admin/broadcast/summary') return { json: {
      recipients: { allActiveCount: 4, buyersCount: 3, blockedCount: 1 },
      campaigns: [{ batchId: 'QA', text: 'Fixture', audience: 'ALL_ACTIVE', createdAt: new Date().toISOString(),
        total: 4, done: 2, pending: 0, failed: 1, skipped: 1 }],
    } };
  }, 1440);
  await page.getByText('Đã gửi 2/4', { exact: true }).waitFor();
  await page.getByText('Bỏ qua 1', { exact: true }).waitFor();
  await page.getByText('Lỗi 1', { exact: true }).waitFor();
});

const reconcilePath = '/api/admin/payments/reconciliation';
const refundPath = '/api/admin/payments/refunds';
const refundPart = { orderId: '42', orderCode: 'QA42', amountVnd: '25000', eligible: true, reason: null };
const refundHistory = { transactionId: '7', amountVnd: '25000', parts: [refundPart], refunds: [] };
const pendingRefund = { id: '8', orderId: '42', amountVnd: '25000', reason: 'Đã chi ngoài hệ thống',
  status: 'REQUESTED', bankRefCode: null, canReview: false };
async function refundFixture(t, handle, width = 390) {
  const page = await fixture(t, '/admin/payments/domestic?bot_id=1&method=BANK', (url, req) => {
    const params = new URL(req.url()).searchParams;
    if (url === '/api/admin/payments' && params.get('review') === 'true') {
      return { json: { channels: [], transactions: [], total: 0, next: null } };
    }
    if (url === '/api/admin/payments') return params.has('channels_only') ? { json: { channels: [{
      id: '2', bankCode: 'ACB', accountNumber: '123', bankBin: '970416', accountHolder: 'TEST', isActive: true, memoPrefix: 'QA',
    }] } } : { json: { total: 1, next: null, transactions: [{
      id: '7', providerTxId: 'QA-7', direction: 'IN', amountVnd: '25000', occurredAt: '2026-01-01T08:00:00Z',
      transferContent: 'QA42', matchStatus: 'MATCHED', allocations: [{ allocatedVnd: '25000', order: { id: '42', orderCode: 'QA42' } }],
    }] } };
    if (url.startsWith(refundPath)) {
      assert.equal(params.get('bot_id'), '1');
      assert.equal(params.get('transaction_id'), '7');
      return handle(url, req);
    }
  }, width);
  await page.getByRole('button', { name: /Xem lịch sử ACB/ }).click();
  await page.getByRole('button', { name: /Xem chi tiết giao dịch/ }).click();
  await page.getByRole('button', { name: 'Chứng từ hoàn tiền' }).click();
  return page.getByRole('dialog');
}

test('refund receipt preserves the request ID after uncertainty and prevents self-review', async t => {
  const posts = [];
  const dialog = await refundFixture(t, async (url, req) => {
    assert.equal(url, refundPath);
    if (req.method() === 'GET') return { json: refundHistory };
    posts.push(req.postDataJSON());
    await new Promise(resolve => setTimeout(resolve, 140));
    if (posts.length === 1) return { status: 503, json: { message: 'Chưa rõ kết quả.' } };
    return { json: { ...refundHistory, parts: [], refunds: [pendingRefund] } };
  });
  await dialog.getByRole('button', { name: 'Lập phiếu' }).click();
  await dialog.getByLabel('Lý do hoàn').fill(pendingRefund.reason);
  const submit = dialog.getByRole('button', { name: 'Gửi phiếu chờ duyệt' });
  assert.equal(await submit.isDisabled(), true);
  await dialog.getByRole('checkbox').check();
  await submit.evaluate(button => { button.click(); button.click(); });
  await dialog.getByText(/Chưa rõ kết quả/).waitFor();
  assert.equal(posts.length, 1);
  assert.equal(await submit.isDisabled(), true);
  await dialog.getByRole('button', { name: 'Kiểm tra lại', exact: true }).click();
  await dialog.getByRole('checkbox').check();
  await submit.click();
  await dialog.getByText('Chờ duyệt', { exact: true }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: /Đối chiếu phiếu/ }).count(), 0);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[0], posts[1]);
  assert.equal(posts[0].amountVnd, '25000');
  assert.equal(posts[0].orderId, '42');
  assert.match(posts[0].requestId, /^[0-9a-f-]{36}$/);
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
});

for (const approve of [true, false]) test('a second operator can ' + (approve ? 'confirm an external payment' : 'reject a refund'), async t => {
  const posts = [];
  const dialog = await refundFixture(t, (url, req) => {
    if (req.method() === 'GET') return { json: { ...refundHistory, parts: [], refunds: [{ ...pendingRefund, canReview: true }] } };
    assert.equal(url, refundPath + '/8/decision');
    posts.push(req.postDataJSON());
    return { json: { ...refundHistory, parts: [], refunds: [{ ...pendingRefund,
      status: approve ? 'COMPLETED' : 'REJECTED', bankRefCode: approve ? 'FT-42' : null }] } };
  }, approve ? 1440 : 390);
  await dialog.getByRole('button', { name: approve ? 'Đối chiếu phiếu #8' : 'Từ chối phiếu #8' }).click();
  const field = dialog.getByRole('textbox', { name: approve ? 'Mã chi UNC/FT' : 'Lý do từ chối', exact: true });
  if (approve) {
    await dialog.getByLabel('Thời điểm chi (UTC+7)').fill('2025-04-30T23:59:00');
    await dialog.getByLabel('Số tiền thực chi (đ)').fill('24999');
    await field.fill('FT-42');
    assert.equal(await dialog.getByRole('checkbox').isDisabled(), true);
    await dialog.getByLabel('Số tiền thực chi (đ)').fill('25000');
  }
  await field.fill(approve ? 'FT 42' : 'ab');
  assert.equal(await dialog.getByRole('checkbox').isDisabled(), true);
  if (approve) for (const invalid of ['---', '000', 'None', 'N/A', 'UNKNOWN']) {
    await field.fill(invalid);
    assert.equal(await dialog.getByRole('checkbox').isDisabled(), true);
  }
  await field.fill(approve ? 'FT-42' : 'Thiếu chứng từ');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: approve ? 'Xác nhận đã chi' : 'Xác nhận từ chối' }).click();
  await dialog.getByText(approve ? /Đã xác nhận chi · FT-42/ : 'Đã từ chối').waitFor();
  assert.deepEqual(posts, [approve ? { decision: 'COMPLETED', bankRefCode: 'FT-42', paidAt: '2025-04-30T23:59:00+07:00', paidAmountVnd: '25000' }
    : { decision: 'REJECTED', reason: 'Thiếu chứng từ' }]);
});
test('late duplicate evidence leaves only the rejection action on an outstanding refund', async t => {
  const dialog = await refundFixture(t, (_url, req) => {
    assert.equal(req.method(), 'GET');
    return { json: { ...refundHistory, blockedReason: 'Cần kiểm tra giao dịch nghi trùng.',
      refunds: [{ ...pendingRefund, canReview: true, canComplete: false }] } };
  }, 768);
  await dialog.getByRole('alert').filter({ hasText: /nghi trùng/ }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: /Đối chiếu phiếu|Lập phiếu/ }).count(), 0);
  await dialog.getByRole('button', { name: 'Từ chối phiếu #8' }).click();
  assert.equal(await dialog.getByRole('textbox', { name: 'Lý do từ chối', exact: true }).isEnabled(), true);
});

const daily = {
  closed: false, version: 'a'.repeat(64), statementRef: null, closedAt: null,
  bankInVnd: '240000', bankOutVnd: '0', salesVnd: '120000', heldVnd: '120000', walletVnd: '0',
  stockCount: 2, stockMismatchCount: 0, blockers: [], adjustments: [],
};

test('daily close requires matched statement, blocks duplicate submits, and checks status before retry', async t => {
  const posts = [];
  const page = await fixture(t, '/admin/payments/domestic?bot_id=1', async (url, req) => {
    if (url === '/api/auth/me') return { json: { id: '1', username: 'QA', isSuperAdmin: false,
      permissions: [{ botId: 1, role: 'ACCOUNTANT' }] } };
    if (url === '/api/admin/payments') return { json: { channels: [], total: 0 } };
    if (url !== reconcilePath) return;
    const params = new URL(req.url()).searchParams;
    assert.equal(params.get('bot_id'), '1');
    const date = params.get('date');
    if (req.method() === 'GET') return { json: { ...daily, date } };
    posts.push(req.postDataJSON());
    await new Promise(resolve => setTimeout(resolve, 180));
    if (posts.length === 1) return { status: 503, json: { message: 'Chưa nhận được kết quả.' } };
    return { json: { ...daily, date, closed: true, statementRef: 'REF-TEST', closedAt: new Date().toISOString() } };
  });
  await page.getByRole('button', { name: 'Đối soát ngày' }).click();
  const dialog = page.getByRole('dialog');
  const submit = dialog.getByRole('button', { name: 'Chốt kỳ', exact: true });
  const confirm = dialog.getByRole('checkbox');
  await dialog.getByLabel('Tổng thu trên sao kê (đ)').fill('239999');
  await dialog.getByLabel('Tổng chi hoàn trên sao kê (đ)').fill('0');
  await dialog.getByLabel('Mã sao kê').fill('REF-TEST');
  assert.equal(await confirm.isDisabled(), true);
  assert.equal(await submit.isDisabled(), true);
  await dialog.getByLabel('Tổng thu trên sao kê (đ)').fill('240000');
  await confirm.check();
  await submit.evaluate(button => { button.click(); button.click(); });
  await dialog.getByRole('alert').filter({ hasText: 'Chưa nhận được kết quả.' }).waitFor();
  assert.equal(posts.length, 1);
  assert.equal(await confirm.isDisabled(), true);
  await dialog.getByRole('button', { name: 'Tải lại số liệu' }).click();
  await confirm.check();
  await submit.click();
  await dialog.getByText(/Đã chốt ngày/).waitFor();
  assert.equal(await submit.count(), 0);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
  assert.match(posts[0].requestId, /^[0-9a-f-]{36}$/);
  assert.equal(posts[0].bankInVnd, '240000');
  assert.equal(posts[0].version, daily.version);
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
});

test('daily close exposes blockers and traces an adjustment back to its original locked date', async t => {
  const page = await fixture(t, '/admin/payments/domestic?bot_id=1', (url, req) => {
    if (url === '/api/admin/payments') return { json: { channels: [], total: 0 } };
    if (url !== reconcilePath) return;
    assert.equal(req.method(), 'GET');
    const date = new URL(req.url()).searchParams.get('date');
    if (date === '2024-01-01') return { json: {
      ...daily, date, closed: true, statementRef: 'OLD-REF', closedAt: '2024-01-02T05:00:00.000Z',
    } };
    return { json: { ...daily, date, blockers: ['Còn sai lệch chưa xử lý.'], adjustments: [{
      transactionId: '7', sourceDate: '2024-01-01', salesDeltaVnd: '-25000', heldDeltaVnd: '-5000', walletDeltaVnd: '0',
    }] } };
  }, 1440);
  await page.getByRole('button', { name: 'Đối soát ngày' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Còn sai lệch chưa xử lý.').waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Chốt kỳ' }).count(), 0);
  await dialog.getByRole('button', { name: 'Xem kỳ 01/01/2024' }).click();
  await dialog.getByText(/Sao kê OLD-REF/).waitFor();
  assert.equal(await dialog.getByRole('checkbox').count(), 0);
});

test('an accountant for another bot cannot open the daily ledger', async t => {
  const page = await fixture(t, '/admin/payments/domestic?bot_id=1', url => {
    if (url === '/api/auth/me') return { json: { id: '1', username: 'QA', isSuperAdmin: false,
      permissions: [{ botId: 2, role: 'ACCOUNTANT' }, { botId: 1, role: 'SUPPORT' }] } };
    if (url === '/api/admin/payments') return { json: { channels: [], total: 0 } };
    assert.notEqual(url, reconcilePath);
  });
  await page.getByRole('heading', { name: 'Tài khoản nhận tiền' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Đối soát ngày' }).count(), 0);
});
