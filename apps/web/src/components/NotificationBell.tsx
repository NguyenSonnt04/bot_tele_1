import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, MessageCircle } from 'lucide-react';
import { Popover } from 'radix-ui';
import { apiFetch } from '../lib/api';
import { Button } from './ui/button';

interface TicketNotice {
  id: string;
  subject: string;
  updatedAt: string;
  hasUnreadCustomerMsg: boolean;
  botUser: { firstName: string | null; username: string | null };
}

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function NotificationBell({ botId }: { botId: string }) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const params = new URLSearchParams({ bot_id: botId });
  if (unread) params.set('unread', 'true');
  const ticketsHref = `/admin/tickets?${params}`;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['tickets', botId, 'notifications', unread],
    queryFn: () => apiFetch<{ items: TicketNotice[] }>(`${ticketsHref}&pageSize=20`),
    enabled: open && Boolean(botId),
    staleTime: 0,
    refetchInterval: open ? 30_000 : false,
  });

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon-lg" aria-label="Thông báo" title="Thông báo" className="rounded-xl text-muted-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground">
          <Bell aria-hidden="true" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={10} collisionPadding={12} aria-label="Thông báo" className="z-50 flex h-[32rem] max-h-[var(--radix-popover-content-available-height)] w-96 max-w-[calc(100vw-1.5rem)] origin-[var(--radix-popover-content-transform-origin)] flex-col overflow-hidden rounded-2xl motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=open]:slide-in-from-top-2 motion-safe:data-[state=open]:duration-200 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-95 motion-safe:data-[state=closed]:slide-out-to-top-2 motion-safe:data-[state=closed]:duration-150 border border-neutral-200 bg-white text-[#1c2220] shadow-xl dark:border-white/10 dark:bg-[#151c19] dark:text-white">
          <div className="px-4 pb-2 pt-4">
            <h2 className="text-xl font-bold">Thông báo</h2>
            <div className="mt-3 flex gap-1">
              {['Tất cả', 'Chưa đọc'].map((label, i) => (
                <button key={label} type="button" aria-pressed={unread === Boolean(i)} onClick={() => setUnread(Boolean(i))} className="rounded-full px-3 py-1.5 text-sm font-semibold text-muted-foreground aria-pressed:bg-primary-50 aria-pressed:text-primary-700 dark:aria-pressed:bg-primary-500/15 dark:aria-pressed:text-primary-300">
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {isError ? (
              <button className="w-full p-5 text-sm" onClick={() => refetch()}>Tải thông báo thất bại. Thử lại</button>
            ) : data?.items.length ? data.items.map(ticket => (
              <Link key={ticket.id} to={`/admin/tickets?bot_id=${encodeURIComponent(botId)}&ticket_id=${ticket.id}`} onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-neutral-50 dark:hover:bg-white/5">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-500/10 text-primary-600"><MessageCircle className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{ticket.botUser.firstName || ticket.botUser.username || 'Khách hàng'}</span>
                  <span className="block truncate text-sm">{ticket.subject}</span>
                  <time dateTime={ticket.updatedAt} className="text-xs text-muted-foreground">{dateFormat.format(new Date(ticket.updatedAt))}</time>
                </span>
                {ticket.hasUnreadCustomerMsg && <span aria-label="Chưa đọc" className="size-2.5 shrink-0 rounded-full bg-sky-500" />}
              </Link>
            )) : (
              <p role="status" className="grid h-full place-items-center text-center text-sm text-muted-foreground">{!botId ? 'Chọn bot để xem thông báo.' : isLoading ? 'Đang tải thông báo…' : unread ? 'Bạn đã đọc hết thông báo.' : 'Chưa có thông báo.'}</p>
            )}
          </div>
          {botId && <Link to={ticketsHref} onClick={() => setOpen(false)} className="shrink-0 border-t border-neutral-200 py-3 text-center text-sm font-semibold text-primary-700 dark:border-white/10 dark:text-primary-300">Xem danh sách yêu cầu</Link>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
