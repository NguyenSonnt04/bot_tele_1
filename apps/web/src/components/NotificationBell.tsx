import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bell, MessageCircle, MessageSquarePlus } from 'lucide-react';
import { Popover } from 'radix-ui';
import { apiFetch } from '../lib/api';
import { Button } from './ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

interface TicketNotice {
  ticketId: string;
  orderCode: string;
  customerName: string;
  kind: 'NEW_REQUEST' | 'CUSTOMER_MESSAGE';
  preview: string;
  sentAt: string;
  unread: boolean;
}

const dateFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
});
const filters = [
  { value: 'all', label: 'Tất cả' },
  { value: 'unread', label: 'Chưa đọc' },
];

export function NotificationBell({ botId }: { botId: string }) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('all');
  const params = new URLSearchParams({ bot_id: botId });
  if (filter === 'unread') params.set('unread', 'true');
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['tickets', botId, 'notifications', filter],
    queryFn: ({ signal }) => apiFetch<{ items: TicketNotice[] }>(`/admin/tickets/notifications?${params}`, { signal }),
    enabled: open && Boolean(botId),
    refetchInterval: open ? 30_000 : false,
  });

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon-lg" aria-label="Thông báo hỗ trợ" title="Thông báo hỗ trợ" className="cursor-pointer rounded-xl text-muted-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground">
          <Bell aria-hidden="true" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-labelledby={titleId}
          className="z-50 flex h-[30rem] max-h-[var(--radix-popover-content-available-height)] w-96 max-w-[calc(100vw-1.5rem)] origin-[var(--radix-popover-content-transform-origin)] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=open]:duration-150"
        >
          <h2 id={titleId} className="shrink-0 px-4 pb-2 pt-3.5 text-sm font-semibold">Thông báo hỗ trợ</h2>
          {!botId ? (
            <p role="status" className="grid flex-1 place-items-center px-4 py-6 text-center text-sm text-muted-foreground">Chọn bot để xem thông báo hỗ trợ.</p>
          ) : (
            <>
              <Tabs value={filter} onValueChange={setFilter} className="min-h-0 flex-1 gap-0">
                <div className="shrink-0 border-b border-border px-4 pb-2.5">
                  <TabsList aria-label="Lọc thông báo" className="group-data-[orientation=horizontal]/tabs:h-auto">
                    {filters.map(({ value, label }) => (
                      <TabsTrigger key={value} value={value} className="cursor-pointer px-3 text-xs">{label}</TabsTrigger>
                    ))}
                  </TabsList>
                </div>
                {filters.map(({ value }) => (
                  <TabsContent key={value} value={value} className="thin-scroll min-h-0 overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                    {value === filter && (
                      data?.items.length ? (
                        <div className="flex min-h-full flex-col">
                          <ul className="shrink-0 divide-y divide-border">
                            {data.items.map((notice) => (
                              <li key={notice.ticketId}>
                                <NotificationItem notice={notice} botId={botId} onOpen={() => setOpen(false)} />
                              </li>
                            ))}
                          </ul>
                          <p className="grid flex-1 place-items-center px-4 py-5 text-center text-xs text-muted-foreground">
                            Bạn đã đến cuối danh sách thông báo.
                          </p>
                        </div>
                      ) : isPending ? (
                        <div role="status" className="px-4 py-5">
                          <span className="sr-only">Đang tải thông báo hỗ trợ…</span>
                          <div aria-hidden="true" className="flex items-start gap-3 motion-safe:animate-pulse">
                            <span className="size-9 shrink-0 rounded-lg bg-muted" />
                            <div className="flex-1 space-y-2 py-0.5">
                              <div className="h-3 w-3/4 rounded bg-muted" />
                              <div className="h-3 w-1/2 rounded bg-muted" />
                            </div>
                          </div>
                        </div>
                      ) : isError ? (
                        <div className="px-4 py-5 text-sm">
                          <p role="status" className="text-destructive">Không thể tải thông báo hỗ trợ.</p>
                          <Button variant="toolbarSecondary" size="toolbar" className="mt-2 cursor-pointer" disabled={isFetching} onClick={() => refetch()}>Thử lại</Button>
                        </div>
                      ) : (
                        <p role="status" className="grid min-h-full place-items-center px-4 py-6 text-center text-sm text-muted-foreground">
                          {value === 'unread' ? 'Không có thông báo chưa đọc.' : 'Yêu cầu bảo hành và tin nhắn của khách sẽ xuất hiện ở đây.'}
                        </p>
                      )
                    )}
                  </TabsContent>
                ))}
              </Tabs>
              <div className="shrink-0 border-t border-border bg-muted/40 p-1.5">
                <Button asChild variant="ghost" size="toolbar" className="w-full justify-between px-3">
                  <Link to={`/admin/tickets?${params}`} onClick={() => setOpen(false)}>
                    {filter === 'unread' ? 'Xem yêu cầu chưa đọc' : 'Mở Báo lỗi & Bảo hành'}
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function NotificationItem({ notice, botId, onOpen }: { notice: TicketNotice; botId: string; onOpen: () => void }) {
  const isNewRequest = notice.kind === 'NEW_REQUEST';
  const Icon = isNewRequest ? MessageSquarePlus : MessageCircle;
  const params = new URLSearchParams({ bot_id: botId, ticket_id: notice.ticketId });

  return (
    <Link
      to={`/admin/tickets?${params}`}
      onClick={onOpen}
      className={`group flex items-start gap-3 px-4 py-3 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${notice.unread ? 'bg-primary-50/70 dark:bg-primary-500/10' : ''}`}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground group-hover:bg-popover">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block wrap-anywhere text-sm font-semibold leading-snug">
          {notice.customerName} {isNewRequest ? 'gửi yêu cầu bảo hành' : 'nhắn thêm về yêu cầu bảo hành'}
        </span>
        {notice.preview && <span dir="auto" className="line-clamp-2 wrap-anywhere text-sm text-muted-foreground">{notice.preview}</span>}
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="wrap-anywhere">#{notice.ticketId} · Đơn <span className="font-mono">{notice.orderCode}</span></span>
          <time dateTime={notice.sentAt}>{dateFormat.format(new Date(notice.sentAt))}</time>
          {notice.unread && <span className="font-semibold text-primary-700 dark:text-primary-300">Chưa đọc</span>}
        </span>
      </span>
    </Link>
  );
}
