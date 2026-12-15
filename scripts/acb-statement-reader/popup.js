const statusText = document.querySelector('#status');
const toggle = document.querySelector('#toggle');

async function initialize() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.startsWith('https://online.acb.com.vn/')) {
    statusText.textContent = 'Mở tab ACB ONE trước, rồi bấm lại biểu tượng tiện ích.';
    return;
  }

  async function update(type) {
    toggle.disabled = true;
    async function showLoginRequired() {
      statusText.textContent = 'Đã dừng đọc. Đăng nhập lại trên ACB, mở sao kê rồi bấm Bắt đầu đọc.';
      toggle.hidden = true;
      await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
    }
    try {
      const state = await chrome.tabs.sendMessage(tab.id, { type });
      if (state?.loginRequired) {
        await showLoginRequired();
        return;
      }
      if (!state) {
        statusText.textContent = 'Chưa thấy bảng sao kê. Mở Thông tin tài khoản, chọn tài khoản và bấm Xem.';
        toggle.hidden = true;
        return;
      }
      const counts = `${state.credits} dòng tiền vào · ${state.debits} dòng tiền ra.`;
      statusText.textContent = state.enabled
        ? `Đang đọc sao kê. ${counts}`
        : `Đã tìm thấy bảng sao kê. ${counts}`;
      if (state.enabled) {
        const { requestedAt, readAt } = state.activity ?? {};
        const time = value => new Date(value).toLocaleTimeString('vi-VN');
        if (requestedAt) statusText.textContent += ` Tự bấm Xem theo tháng lúc ${time(requestedAt)}.`;
        if (readAt >= requestedAt) statusText.textContent += ` Đọc lại lúc ${time(readAt)}.`;
        else if (requestedAt) statusText.textContent += ' Đang chờ bảng tải lại.';
      }
      toggle.hidden = false;
      toggle.textContent = state.enabled ? 'Dừng đọc' : 'Bắt đầu đọc';
      await chrome.action.setBadgeText({ tabId: tab.id, text: state.enabled ? 'ON' : '' });
    } catch {
      const connected = await chrome.tabs.sendMessage(tab.id, { type: 'ping-statement-reader' }, { frameId: 0 }).catch(() => false);
      if (connected?.loginRequired) {
        await showLoginRequired();
        return;
      }
      statusText.textContent = connected
        ? 'Chưa thấy bảng sao kê. Mở Thông tin tài khoản, chọn tài khoản và bấm Xem.'
        : 'Edge chưa kết nối được với tab ACB. Tải lại tab ACB, mở bảng sao kê và bấm lại biểu tượng.';
      toggle.hidden = true;
    } finally {
      toggle.disabled = false;
    }
  }

  toggle.addEventListener('click', () => update('toggle-statement-reader'));
  await update('status-statement-reader');
}

initialize().catch(() => {
  statusText.textContent = 'Không kiểm tra được tab hiện tại. Đóng rồi mở lại tiện ích.';
});
