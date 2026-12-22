import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Monitor, Smartphone } from 'lucide-react';
import { apiFetch, forceLogout } from '../lib/api';
import { Button } from './ui/button';

interface Session {
  id: string;
  userAgent: string;
  createdAt: string;
  current: boolean;
}

function deviceName(agent: string) {
  const browsers = [
    { name: 'Edge', pattern: /Edg(?:A|iOS)?\// },
    { name: 'Firefox', pattern: /Firefox\/|FxiOS\// },
    { name: 'Chrome', pattern: /Chrome\/|CriOS\// },
    { name: 'Safari', pattern: /Safari\// },
  ];
  const browser = browsers.find(item => item.pattern.test(agent))?.name;
  const platform = ['Android', 'iPhone', 'iPad', 'Windows', 'Mac', 'Linux'].find(name => agent.includes(name));
  return [browser, platform].filter(Boolean).join(' · ') || 'Thiết bị khác';
}

export function SecuritySettings({ onNavigate }: { onNavigate?: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [params] = useSearchParams();
  const botId = params.get('bot_id');
  const sessions = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: () => apiFetch<Session[]>('/auth/sessions'),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
  });
  const logout = useMutation({
    mutationFn: () => apiFetch('/auth/logout-all', { method: 'POST' }),
    onSuccess: () => forceLogout('manual'),
  });

  return (
    <div className="space-y-8">
      <section>
        <h3 className="border-b border-border pb-3 text-sm font-semibold">Phiên đăng nhập</h3>
        {sessions.isLoading && <p role="status" className="py-4 text-sm text-muted-foreground">Đang tải các phiên…</p>}
        {sessions.isError && <Button variant="link" size="toolbar" onClick={() => sessions.refetch()}>Không tải được các phiên. Thử lại</Button>}
        <ul className="divide-y divide-border">
          {sessions.data?.map(session => {
            const Icon = /Android|iPhone|iPad/i.test(session.userAgent) ? Smartphone : Monitor;
            return (
              <li key={session.id} className="flex items-center gap-3 py-4">
                <Icon className="size-5 shrink-0 text-muted-foreground" />
                <div className="flex-1">
                  <p className="text-xs font-semibold">{deviceName(session.userAgent)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Đăng nhập lúc {new Date(session.createdAt).toLocaleString('vi-VN')}</p>
                </div>
                {session.current && <span className="text-xs font-medium text-primary">Phiên hiện tại</span>}
              </li>
            );
          })}
        </ul>
        {confirm ? (
          <div className="rounded-xl bg-muted/50 p-4">
            <p className="text-sm">Đăng xuất tài khoản khỏi mọi thiết bị, kể cả thiết bị này?</p>
            <div className="mt-3 flex gap-2">
              <Button size="toolbar" variant="destructive" className="px-3" disabled={logout.isPending} onClick={() => logout.mutate()}>Xác nhận đăng xuất</Button>
              <Button size="toolbar" variant="toolbarSecondary" disabled={logout.isPending} onClick={() => setConfirm(false)}>Hủy</Button>
            </div>
            {logout.isError && <p role="alert" className="mt-2 text-sm text-destructive">{logout.error.message}</p>}
          </div>
        ) : (
          <Button
            size="toolbar" variant="outline"
            className="mt-3 px-3 border-red-200 bg-red-50 text-red-700 shadow-none hover:border-red-300 hover:bg-red-100 hover:text-red-800 focus-visible:border-red-400 focus-visible:ring-red-400/30 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-300 dark:hover:bg-red-400/20 dark:hover:text-red-200"
            onClick={() => setConfirm(true)}
          >
            Đăng xuất khỏi tất cả thiết bị
          </Button>
        )}
      </section>
      <div className="flex items-center justify-between gap-3 border-t border-border py-4">
        <span className="text-xs font-semibold">Mật khẩu tài khoản</span>
        <Button asChild variant="link" size="toolbar">
          <Link to={`/admin/account/profile${botId ? `?bot_id=${encodeURIComponent(botId)}` : ''}`} onClick={onNavigate}>Quản lý mật khẩu</Link>
        </Button>
      </div>
    </div>
  );
}
