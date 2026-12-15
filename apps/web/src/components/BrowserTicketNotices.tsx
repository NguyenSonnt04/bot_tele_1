import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api';
import { botSwitch } from './bot-control-styles';
import { Switch } from './ui/switch';

function usePreference(botId: string, adminId: string) {
  const key = 'ticket-notices:' + adminId + ':' + botId;
  const subscribe = useCallback((notify: () => void) => {
    window.addEventListener('storage', notify);
    window.addEventListener('ticket-notices', notify);
    return () => {
      window.removeEventListener('storage', notify);
      window.removeEventListener('ticket-notices', notify);
    };
  }, []);
  const enabled = useSyncExternalStore(subscribe, () => localStorage.getItem(key) === 'on');
  return { enabled, set(value: boolean) {
    localStorage.setItem(key, value ? 'on' : 'off');
    window.dispatchEvent(new Event('ticket-notices'));
  } };
}

export function BrowserSettings({ botId, adminId }: { botId: string; adminId: string }) {
  const preference = usePreference(botId, adminId);
  const [error, setError] = useState('');
  const supported = 'Notification' in window && window.isSecureContext;
  async function change(value: boolean) {
    try {
      if (value && await Notification.requestPermission() !== 'granted') {
        setError('Hãy cho phép thông báo trong cài đặt quyền của trang web.');
        return;
      }
      if (value) new Notification('Đã bật thông báo hỗ trợ cho bot.', { tag: 'ticket-notices-enabled' });
      preference.set(value);
      setError('');
    } catch { setError('Trình duyệt chưa thể bật thông báo.'); }
  }
  return <div className="space-y-3">
    <div className="flex items-center justify-between gap-4">
      <label htmlFor="ticket-notices" className="cursor-pointer text-xs font-semibold">Yêu cầu hỗ trợ chưa đọc</label>
      <Switch className={botSwitch} id="ticket-notices" checked={supported && Notification.permission === 'granted' && preference.enabled} disabled={!supported || !adminId} onCheckedChange={change} />
    </div>
    <p className="text-xs text-muted-foreground">Nhận thông báo trên thiết bị này khi đang mở trang quản trị của bot.</p>
    {!supported && <p role="status" className="text-sm">Trình duyệt cần hỗ trợ thông báo qua HTTPS hoặc localhost.</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

export function BrowserTicketNotices({ botId, adminId }: { botId: string; adminId: string }) {
  const { enabled } = usePreference(botId, adminId);
  const active = Boolean(adminId && botId && enabled && 'Notification' in window && Notification.permission === 'granted');
  const since = useRef(Date.now());
  useEffect(() => { since.current = Date.now(); }, [active, botId, adminId]);
  const { data } = useQuery({
    queryKey: ['browser-ticket-notices', botId, adminId],
    queryFn: () => apiFetch<{ items: { id: string; updatedAt: string }[] }>('/admin/tickets?bot_id=' + botId + '&unread=true&pageSize=100'),
    enabled: active, refetchInterval: active ? 30000 : false, refetchIntervalInBackground: true,
  });
  useEffect(() => {
    if (!active || !data) return;
    const times = data.items.map(ticket => Date.parse(ticket.updatedAt)).filter(time => time > since.current);
    if (!times.length) return;
    since.current = Math.max(...times);
    try {
      const notice = new Notification('Hỗ trợ khách hàng', { body: times.length + ' yêu cầu có tin nhắn mới.', tag: 'tickets-' + botId });
      notice.onclick = () => { window.focus(); location.assign('/admin/tickets?bot_id=' + botId + '&unread=true'); };
    } catch { /* Some mobile browsers only support service-worker notifications. */ }
  }, [active, data, botId]);
  return null;
}
