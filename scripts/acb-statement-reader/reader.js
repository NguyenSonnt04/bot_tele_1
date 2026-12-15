(() => {
  const headers = ['ngay giao dich', 'so gd', 'ghi co', 'ghi no'];
  const intervalMs = 60_000;
  const stateKey = 'botdesk-acb-reader';
  const activityKey = 'botdesk-acb-reader-activity';

  function normalize(text) {
    return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim();
  }

  function parseAmount(text) {
    const value = text.trim();
    if (/^\d+$/.test(value)) return Number(value);
    if (/^\d{1,3}(?:\.\d{3})+$/.test(value)) return Number(value.replace(/\./g, ''));
    if (/^\d{1,3}(?:,\d{3})+(?:\.00)?$|^\d+\.00$/.test(value)) {
      return Number(value.replace(/,/g, '').replace(/\.00$/, ''));
    }
    return NaN;
  }

  function parseStatement(rows) {
    const index = rows.findIndex(row => headers.every(label => row.some(cell => normalize(cell) === label)));
    if (index < 0) return null;
    const columns = rows[index].map(normalize);
    const dateColumn = columns.indexOf('ngay giao dich');
    const referenceColumn = columns.indexOf('so gd');
    const creditColumn = columns.indexOf('ghi co');
    const debitColumn = columns.indexOf('ghi no');
    const memoColumn = columns.indexOf('noi dung giao dich');
    const transactions = [];
    for (let i = index + 1; i < rows.length; i++) {
      const row = rows[i];
      const date = row[dateColumn]?.trim();
      const reference = row[referenceColumn]?.trim();
      const credit = parseAmount(row[creditColumn] ?? '');
      const debit = parseAmount(row[debitColumn] ?? '');
      const incoming = Number.isSafeInteger(credit) && credit > 0;
      const outgoing = Number.isSafeInteger(debit) && debit > 0;
      if (!/^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2}$/.test(date) ||
          !/^[A-Z0-9-]+$/i.test(reference) || incoming === outgoing) continue;
      const next = rows[i + 1];
      const memo = memoColumn >= 0 ? row[memoColumn] ?? '' :
        next && next.filter(cell => cell.trim()).length === 1 ? next.join(' ') : '';
      const orderCodes = [...new Set(memo.toUpperCase().match(/\bNT[A-F0-9]{14}\b/g))];
      transactions.push({ reference, date, amount: incoming ? credit : debit, incoming, memo: memo.trim(), orderCodes });
    }
    return transactions;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseStatement };
    return;
  }

  const report = (...args) => console.info('[ACB sao kê thử]', ...args);
  let timer;
  let lastResult;
  let observer;

  function activity() {
    try { return JSON.parse(sessionStorage.getItem(activityKey)) || {}; }
    catch { return {}; }
  }

  function recordResult() {
    const current = activity();
    if (!current.requestedAt || current.readAt >= current.requestedAt || readPage() === null) return;
    sessionStorage.setItem(activityKey, JSON.stringify({ ...current, readAt: Date.now() }));
    report('Đã đọc lại bảng sau lần tự bấm Xem.');
  }

  function readPage() {
    for (const table of document.querySelectorAll('table')) {
      const rows = Array.from(table.rows, row => Array.from(row.cells, cell => cell.innerText.trim()));
      const transactions = parseStatement(rows);
      if (transactions !== null) return { table, transactions };
    }
    return null;
  }

  function queryButton() {
    const page = normalize(document.body.innerText);
    if (!page.includes('theo ngay') || !page.includes('theo thang')) return null;
    const buttons = Array.from(document.querySelectorAll('button, input[type=submit], input[type=button], a'))
      .filter(element => normalize(element.value || element.innerText || '') === 'xem' && element.getClientRects().length)
      .map(element => ({ element, rect: element.getBoundingClientRect() }))
      .sort((a, b) => a.rect.left - b.rect.left);
    if (buttons.length !== 2) return null;
    const [left, right] = buttons;
    if (right.rect.left < left.rect.right || Math.abs(right.rect.top - left.rect.top) > 24) return null;
    return right.element;
  }

  function loginRequired() {
    return new URLSearchParams(location.search).get('dse_operationName') === 'displayPageNotLoginOp' ||
      Array.from(document.querySelectorAll('input[type=password]')).some(input => input.getClientRects().length > 0);
  }

  function pauseAtLogin() {
    if (!loginRequired()) return false;
    if (sessionStorage.getItem(stateKey) === 'on') {
      sessionStorage.removeItem(stateKey);
      clearTimeout(timer);
      observer?.disconnect();
      report('ACB yêu cầu đăng nhập lại. Đã dừng đọc sao kê.');
    }
    return true;
  }

  function schedule(refresh) {
    clearTimeout(timer);
    if (pauseAtLogin() || sessionStorage.getItem(stateKey) !== 'on') return;
    const statement = readPage();
    if (statement === null) {
      report('Chưa thấy bảng sao kê. Mở lại Thông tin tài khoản và bấm Xem.');
      timer = setTimeout(() => schedule(false), intervalMs);
      return;
    }
    const { table, transactions: result } = statement;
    const fingerprint = JSON.stringify(result);
    if (fingerprint !== lastResult) {
      report(`Đọc được ${result.length} giao dịch trong bảng đang mở.`);
      console.table(result.map(row => ({
        'Số GD': row.reference,
        'Thời gian': row.date,
        'Loại': row.incoming ? 'Tiền vào' : 'Tiền ra',
        'Số tiền': row.amount,
        'Nội dung': row.memo,
        'Mã đơn': row.orderCodes.join(', '),
      })));
      lastResult = fingerprint;
    }
    timer = setTimeout(() => schedule(true), intervalMs);
    if (refresh) {
      const button = queryButton();
      if (button) {
        observer?.disconnect();
        observer = new MutationObserver(changes => {
          if (table.isConnected && changes.every(change => !table.contains(change.target))) return;
          recordResult();
          observer.disconnect();
        });
        observer.observe(table, { childList: true, subtree: true, characterData: true });
        observer.observe(table.parentElement, { childList: true });
        sessionStorage.setItem(activityKey, JSON.stringify({ ...activity(), requestedAt: Date.now() }));
        report('Tự bấm Xem bên phải (Theo tháng) để làm mới sao kê.');
        button.click();
      }
      else report('Không nhận diện được nút Xem bên phải. Mở rộng cửa sổ hoặc bấm Xem theo tháng thủ công.');
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message.type === 'ping-statement-reader') {
      respond({ loginRequired: pauseAtLogin() });
      return;
    }
    const toggle = message.type === 'toggle-statement-reader';
    if (!toggle && message.type !== 'status-statement-reader') return;
    if (pauseAtLogin()) {
      respond({ loginRequired: true });
      return;
    }
    const rows = readPage();
    if (rows === null) return;
    let enabled = sessionStorage.getItem(stateKey) === 'on';
    if (toggle) {
      enabled = !enabled;
      if (enabled) {
        sessionStorage.setItem(stateKey, 'on');
        sessionStorage.removeItem(activityKey);
      } else {
        sessionStorage.removeItem(stateKey);
        observer?.disconnect();
      }
      schedule(false);
    }
    const credits = rows.transactions.filter(row => row.incoming).length;
    respond({ enabled, credits, debits: rows.transactions.length - credits, activity: activity() });
  });

  if (!pauseAtLogin() && sessionStorage.getItem(stateKey) === 'on') recordResult();
  schedule(false);
})();
