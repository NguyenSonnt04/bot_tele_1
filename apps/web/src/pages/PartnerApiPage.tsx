import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BookOpen, ChevronsLeftRight, Ellipsis, ExternalLink, Eye, ListOrdered, Search, Settings2, ShoppingBag, UserCheck, Users, Wallet, X } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { apiFetch } from '@/lib/api';
import { botInput } from '@/components/bot-control-styles';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PageHeader, SurfaceCard } from '@/components/ui';
import { PartnerDetails } from './partners/PartnerDetails';
import { ActionLabel, ConfirmAction, type Action } from './partners/PartnerActions';
import { Activity, CopyButton, displayName, Identity, money, Pager, states, StatusBadge, type Directory, type Row, type Tab } from './partners/partner-ui';

function Summary({ summary }: { summary: Directory['summary'] }) {
  const stats = [
    { label: 'Tổng đối tác', Icon: Users, value: summary.total.toLocaleString('vi-VN') },
    { label: 'Đang hoạt động', Icon: UserCheck, value: summary.active.toLocaleString('vi-VN') },
    { label: 'Đơn API hôm nay', Icon: ShoppingBag, value: summary.ordersToday.toLocaleString('vi-VN') },
    { label: 'Doanh thu API hôm nay', Icon: Wallet, value: money(summary.revenueTodayVnd) },
  ];
  return <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
    {stats.map(({ label, Icon, value }) => <div key={label}
      className="relative flex min-w-0 flex-col justify-between gap-2 rounded-2xl border border-border bg-background p-3.5 sm:px-5 sm:py-4">
      <dt className="flex min-h-5 items-center gap-2 text-xs font-medium text-muted-foreground">
        <Icon className="hidden size-4 shrink-0 text-primary-500 sm:block dark:text-primary-400" />{label}
      </dt>
      <dd className="break-words text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">{value}</dd>
    </div>)}
  </dl>;
}

function Connection({ data }: { data: Directory }) {
  const [open, setOpen] = useState(false);
  const url = new URL(data.endpoint, window.location.origin);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  return <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-muted/30 px-4 py-3">
      <div className="flex items-center gap-2 text-xs font-semibold"><ChevronsLeftRight className="size-4 text-primary-500" />API Endpoint</div>
      <div className="flex min-w-0 flex-1 basis-52 flex-wrap items-center gap-2">
        <code className="select-all break-all text-sm">{url.href}</code>
        {local && <span className="rounded-md bg-amber-50 px-2 py-1 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Nội bộ</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={url.href} />
        <Button variant="toolbarSecondary" size="toolbar" onClick={() => setOpen(true)}><Settings2 />Cấu hình</Button>
      </div>
    </div>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl">
        <DialogHeader className="text-left">
          <DialogTitle className="text-base">Cấu hình kết nối API</DialogTitle>
          <DialogDescription>Đối tác lấy API key trong chat riêng với bot Telegram.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm">
          <p className="font-medium">Địa chỉ kết nối</p>
          <code className="break-all rounded-lg bg-muted p-3 text-xs">{url.href}</code>
          {local && <p className="text-xs text-amber-700 dark:text-amber-300">Địa chỉ nội bộ chỉ dùng để thử trên máy này.</p>}
          <p className="font-medium">Xác thực yêu cầu</p>
          <code className="rounded-lg bg-muted p-3 text-xs">Authorization: Bearer &lt;token&gt;</code>
          <p className="break-words text-xs leading-relaxed text-muted-foreground">Để thay đổi tên miền, đặt <code>PARTNER_API_ENDPOINT</code> trong tệp .env của máy chủ thành URL HTTPS kết thúc bằng <code>/api/v2</code>. Khởi động lại API để áp dụng.</p>
          <a href={data.docsUrl} className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 underline dark:text-primary-300" target="_blank" rel="noopener noreferrer">Mở tài liệu API v2 <ExternalLink className="size-3.5"/></a>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}

const itemStyle = 'flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2.5 text-sm outline-none data-[highlighted]:bg-muted data-[disabled]:pointer-events-none data-[disabled]:opacity-40';
function RowActions({ row, view, confirm }: { row: Row; view: (tab: Tab) => void; confirm: (action: Action) => void }) {
  return <div className="flex items-center justify-end gap-1.5">
    <Button variant="toolbarSecondary" size="toolbar" onClick={() => view('overview')}><Eye />Chi tiết</Button>
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={'Thao tác với ' + displayName(row)}><Ellipsis /></Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={5} collisionPadding={12} className="z-50 min-w-48 rounded-xl border border-border bg-background p-1 shadow-lg">
          <DropdownMenu.Item className={itemStyle} onSelect={() => view('orders')}><ListOrdered className="size-4"/>Lịch sử đơn hàng</DropdownMenu.Item>
          <DropdownMenu.Item className={itemStyle} disabled={!row.isActive || row.status === 'blocked'} onSelect={() => confirm({ row, kind: 'key' })}>
            <ActionLabel row={row} kind="key" />
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={itemStyle + (row.isActive ? ' text-destructive' : '')} onSelect={() => confirm({ row, kind: 'access' })}>
            <ActionLabel row={row} kind="access" />
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  </div>;
}

function Dashboard({ botId }: { botId: string }) {
  const [selection, setSelection] = useState<{ id: number; tab: Tab } | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ search: '', status: 'all', wallet: 'all', page: 1 });
  useEffect(() => {
    const timer = window.setTimeout(() => setFilters(prev => prev.search === search.trim() ? prev
      : { ...prev, search: search.trim(), page: 1 }), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const query = useQuery({
    queryKey: ['partner-api', botId, 'dashboard', filters],
    queryFn: () => apiFetch<Directory>('/admin/partner-api/dashboard?' + new URLSearchParams({
      bot_id: botId, ...filters, page: String(filters.page),
    })),
    placeholderData: keepPreviousData, retry: false, refetchInterval: 60000,
  });
  const { data } = query;
  const { page, status, wallet } = filters;
  const pages = data ? Math.max(1, Math.ceil(data.matched / data.pageSize)) : 1;
  useEffect(() => {
    if (data && !query.isPlaceholderData && page > pages) setFilters(prev => ({ ...prev, page: pages }));
  }, [page, pages, data, query.isPlaceholderData]);

  return <div className="min-w-0 space-y-5">
    <PageHeader title="API đối tác" subtitle="Quản lý đối tác, số dư ví và quyền truy cập API."
      actions={data && <Button asChild variant="toolbarPrimary" size="toolbar">
        <a href={data.docsUrl} target="_blank" rel="noopener noreferrer"><BookOpen />Tài liệu API<ExternalLink /></a>
      </Button>} />
    {query.error && <p role="alert" className="text-sm text-destructive">{query.error.message} <button className="cursor-pointer underline" onClick={() => void query.refetch()}>Thử lại</button></p>}
    {query.isPending && <div role="status" aria-label="Đang tải đối tác" className="h-28 rounded-xl bg-muted motion-safe:animate-pulse" />}
    {data && <>
      <Summary summary={data.summary} />
      <Connection data={data} />
      <SurfaceCard className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">Danh sách đối tác <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium tabular-nums">{data.matched.toLocaleString('vi-VN')}</span></h2>
          <div className="flex w-full flex-wrap items-center gap-2 xl:w-auto">
            <label className="relative min-w-0 flex-1 basis-full sm:basis-64 xl:min-w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground"/>
              <Input className={botInput + ' pr-8 pl-9'} aria-label="Tìm đối tác" placeholder="Tên, username, Telegram ID…" maxLength={100} value={search} onChange={e => setSearch(e.target.value)} />
              {search && <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer p-0.5" aria-label="Xóa tìm kiếm" onClick={() => setSearch('')}><X className="size-4"/></button>}
            </label>
            <Select value={status} onValueChange={status => setFilters({ ...filters, status, page: 1 })}>
              <SelectTrigger size="sm" aria-label="Trạng thái" className="flex-1 sm:w-40 sm:flex-none"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Mọi trạng thái</SelectItem>
                {Object.entries(states).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={wallet} onValueChange={wallet => setFilters({ ...filters, wallet, page: 1 })}>
              <SelectTrigger size="sm" aria-label="Loại ví" className="flex-1 sm:w-36 sm:flex-none"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Mọi loại ví</SelectItem>
                <SelectItem value="telegram">Ví Telegram</SelectItem>
                <SelectItem value="manual">Ví riêng</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="overflow-x-auto" aria-busy={query.isFetching}>
          <table className="w-full text-left text-sm">
            <thead className="hidden border-y border-border bg-muted/50 text-xs text-muted-foreground lg:table-header-group">
              <tr>{['Đối tác', 'Số dư ví', 'Đơn API', 'Lần cuối dùng API', 'Trạng thái', 'Thao tác'].map(label =>
                <th key={label} className="whitespace-nowrap px-3 py-3 font-medium first:pl-5 last:pr-5 last:text-right">{label}</th>)}</tr>
            </thead>
            <tbody className="block divide-y divide-border lg:table-row-group">
              {data.partners.map(row => {
                const view = (tab: Tab) => setSelection({ id: row.id, tab });
                return <tr key={row.id} className="grid grid-cols-2 items-center gap-3 px-4 py-4 transition-colors hover:bg-muted/25 lg:table-row [&>td]:min-w-0 lg:[&>td]:px-3 lg:[&>td]:py-4">
                  <td className="col-span-2 lg:pl-5!">
                    <button type="button" onClick={() => view('overview')} className="block w-full max-w-full cursor-pointer rounded-lg hover:text-primary-600 lg:max-w-[clamp(150px,16vw,320px)]">
                      <Identity row={row} />
                    </button>
                  </td>
                  <td className="tabular-nums">
                    <p className="break-words font-semibold">{money(row.walletBalanceVnd)}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{row.sharedWallet ? 'Ví Telegram' : 'Ví riêng'}</p>
                  </td>
                  <td className="text-right tabular-nums lg:text-left">{row.orderCount.toLocaleString('vi-VN')}<span className="text-xs text-muted-foreground lg:hidden"> đơn API</span></td>
                  <td className="col-span-2 text-xs text-muted-foreground"><span className="lg:hidden">Lần cuối dùng API · </span><Activity value={row.lastUsedAt}/></td>
                  <td><StatusBadge status={row.status}/></td>
                  <td className="lg:pr-5!"><RowActions row={row} view={view} confirm={setAction}/></td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        {!data.partners.length && <div className="space-y-2 px-4 py-10 text-center text-sm text-muted-foreground">
          {data.summary.total ? <>
            <p>Không tìm thấy đối tác phù hợp.</p>
            <button className="cursor-pointer font-medium text-primary-600 underline dark:text-primary-300" onClick={() => {
              setSearch(''); setFilters({ search: '', status: 'all', wallet: 'all', page: 1 });
            }}>Xóa bộ lọc</button>
          </> : <p>Chưa có đối tác. Khách có thể bấm API trong bot Telegram để khởi tạo key.</p>}
        </div>}
        {data.matched > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3 text-xs text-muted-foreground">
          <span>Hiển thị {(page - 1) * data.pageSize + 1}–{Math.min(data.matched, page * data.pageSize)} trong {data.matched} đối tác</span>
          <Pager page={page} total={pages} more={page < pages} onPage={page => setFilters({ ...filters, page })} />
        </div>}
      </SurfaceCard>
    </>}
    {selection && <PartnerDetails key={selection.id} botId={botId} id={selection.id} initialTab={selection.tab} onClose={() => setSelection(null)} />}
    {action && <ConfirmAction botId={botId} action={action} onClose={() => setAction(null)} />}
  </div>;
}

export function PartnerApiPage() {
  const [params] = useSearchParams();
  const botId = params.get('bot_id');
  return botId ? <Dashboard key={botId} botId={botId} /> : <p className="text-sm text-muted-foreground">Chọn bot để quản lý API đối tác.</p>;
}
