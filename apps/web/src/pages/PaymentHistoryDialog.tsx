import { botInput } from '../components/bot-control-styles';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { formatVnd } from '@bot/shared';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Copy, History, Landmark, Plus, RefreshCw, Search, X } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { apiFetch } from '../lib/api';
import { domesticMethods, type DomesticMethod } from './domestic-payment-methods';
import type { Channel } from './PaymentAccountDialog';
import { RefundHistory } from './RefundHistory';

type Id = number | string;
type Transfer = {
  id: Id; providerTxId: string; direction: 'IN' | 'OUT'; amountVnd: Id; occurredAt: string;
  transferContent: string; matchStatus: string; allocations: { allocatedVnd: Id; order: { id: Id; orderCode: string } }[];
  rejectedDuplicate?: boolean;
  refundBlocked?: boolean;
  walletDeposit?: { user: { telegramUserId: Id } } | null;
};
type PaymentData = { transactions: Transfer[]; total: number; next: Id | null };
export const matchLabels: Record<string, string> = {
  REVIEW: 'Chờ đối soát',
  MATCHED: 'Đã khớp', PARTIAL: 'Chuyển thiếu', OVERPAID: 'Chuyển dư',
  UNMATCHED: 'Chưa khớp', DUPLICATE: 'Thu trùng', LATE_EXPIRED: 'Tiền đến sau hạn, hủy hoặc hoàn',
};
const timeZone = 'Asia/Ho_Chi_Minh';
const date = new Intl.DateTimeFormat('vi-VN', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' });
const clock = new Intl.DateTimeFormat('vi-VN', { timeZone, hour: '2-digit', minute: '2-digit' });
const fullTime = new Intl.DateTimeFormat('vi-VN', { timeZone, timeStyle: 'medium', dateStyle: 'short' });
const directions = [['', 'Tất cả'], ['IN', 'Nhận'], ['OUT', 'Chi']] as const;
type Direction = typeof directions[number][0];

function TransferStatus({ row }: { row: Transfer }) {
  if (row.matchStatus === 'REVIEW') return <span className="font-medium text-amber-800 dark:text-amber-300">⚠ Chờ đối soát</span>;
  if (row.direction === 'OUT') return <span className="text-muted-foreground" aria-label="Không áp dụng">—</span>;
  const matched = row.walletDeposit || row.matchStatus === 'MATCHED';
  const dot = matched ? 'bg-primary-500 dark:bg-primary-400' : row.matchStatus === 'UNMATCHED' ? 'bg-neutral-400' : 'bg-amber-500';
  return <span className={`inline-flex items-center gap-1.5 text-xs ${matched ? 'text-primary-600 dark:text-primary-300' : 'text-muted-foreground'}`}>
    <span className={`size-1.5 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
    {row.walletDeposit ? 'Đã nạp ví' : matchLabels[row.matchStatus] ?? row.matchStatus}
  </span>;
}

type MatchTarget = { orderCode: string; telegramUserId: string; status: string; due: string };

function ManualMatch({ botId, row, remaining }: { botId: string; row: Transfer; remaining: bigint }) {
  const client = useQueryClient();
  const [input, setInput] = useState('');
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const lookup = useQuery({
    queryKey: ['match-target', botId, row.id, code],
    queryFn: ({ signal }) => apiFetch<MatchTarget>(
      '/admin/payments/match-target?' + new URLSearchParams({ bot_id: botId, orderCode: code }), { signal }),
    enabled: !!code, retry: false, staleTime: 0,
  });
  const target = lookup.data;
  const save = useMutation({
    mutationFn: (order: MatchTarget) => apiFetch<{ matchStatus: string }>(
      '/admin/payments/transactions/' + row.id + '/match?bot_id=' + botId, {
        method: 'POST', body: JSON.stringify({
          orderCode: order.orderCode, reason: reason.trim(), available: String(remaining), due: order.due, status: order.status,
        }),
      }),
    onSettled: () => refreshPaymentViews(client),
  });
  return <div className="space-y-2 border-t pt-3 md:col-span-2">
    <dt className="font-semibold">Ghép thủ công · Còn {formatVnd(remaining)} chưa gán</dt>
    <dd className="space-y-2">
      <div className="flex gap-2">
        <Input aria-label="Mã đơn đích" placeholder="Mã đơn đích" maxLength={25} className={botInput}
          value={input} disabled={save.isPending} onChange={e => {
            setInput(e.target.value.trim().toUpperCase());
            setCode('');
            save.reset();
          }} />
        <Button type="button" size="toolbar" variant="toolbarSecondary"
          disabled={!/^[A-Z0-9]{3,25}$/.test(input) || lookup.isFetching || save.isPending}
          onClick={() => code === input ? void lookup.refetch() : setCode(input)}>Kiểm tra đơn</Button>
      </div>
      {target && !lookup.isError && !lookup.isFetching && <>
        <p>Đơn {target.orderCode} · Telegram {target.telegramUserId} · Còn thiếu {formatVnd(target.due)}</p>
        <p className="text-amber-800 dark:text-amber-300">
          {target.status === 'CANCELLED' ? 'Đơn đã hủy. ' : target.status === 'EXPIRED' ? 'Đơn đã hết hạn. ' : ''}
          Nếu đủ tiền, hệ thống có thể giao hàng ngay. Kiểm tra người nhận và chứng từ trước khi xác nhận.
        </p>
        <Input aria-label="Lý do ghép" placeholder="Lý do và chứng từ đối chiếu" value={reason}
          disabled={save.isPending} className={botInput} maxLength={500} onChange={e => setReason(e.target.value)} />
        <Button type="button" size="toolbar" variant="toolbarPrimary" disabled={reason.trim().length < 3 || save.isPending || save.isSuccess}
          onClick={() => save.mutate(target)}>
          Xác nhận ghép {formatVnd(remaining < BigInt(target.due) ? remaining : BigInt(target.due))}
        </Button>
      </>}
      {(save.error || lookup.error) && <p role="alert" className="text-destructive">{(save.error ?? lookup.error)?.message}</p>}
      {save.isSuccess && <p role="status">Đã ghép · {matchLabels[save.data.matchStatus]}</p>}
    </dd>
  </div>;
}

export function refreshPaymentViews(client: QueryClient) {
  return Promise.all(['domestic-payments', 'match-target', 'refund-history', 'reconciliation', 'orders', 'order-detail', 'products', 'product-accounts',
    'dashboard', 'shop-catalog', 'users', 'bot-users'].map(key => client.invalidateQueries({ queryKey: [key] })));
}

function ReceiptCredit({ row, botId }: { row: Transfer; botId: string }) {
  const qc = useQueryClient();
  const [requestId] = useState(() => crypto.randomUUID());
  const [telegramUserId, setUser] = useState('');
  const [expectedBalance, setBalance] = useState('');
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);
  const valid = /^[1-9]\d{0,15}$/.test(telegramUserId) && /^(0|[1-9]\d{0,18})$/.test(expectedBalance) && reason.trim().length >= 10;
  const credit = useMutation({
    retry: false, mutationFn: () => apiFetch('/admin/payments/transactions/'+row.id+'/credit-wallet?bot_id='+botId, {
      method: 'POST', body: JSON.stringify({ requestId, telegramUserId, expectedBalance, reason: reason.trim(), amountVnd: String(row.amountVnd) }),
      signal: AbortSignal.timeout(20000),
    }),
    onSettled: async () => {
      await refreshPaymentViews(qc);
      for (const key of ['user-detail','financial-alerts','partner-api','audit-logs']) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
  return <div className="border-t pt-2 md:col-span-2">
    <dt><Button type="button" size="toolbar" variant="toolbarSecondary" aria-expanded={open} onClick={() => setOpen(!open)}>
      Cộng ví từ biên lai</Button></dt>
    {open && <dd className="mt-2 grid gap-2">
      <p>Đối chiếu người chuyển và mã giao dịch trên sao kê trước khi ghi có toàn bộ {formatVnd(row.amountVnd)}.</p>
      <fieldset disabled={credit.isPending || credit.isSuccess} className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label>ID Telegram nhận tiền<Input className={botInput} inputMode="numeric" value={telegramUserId} maxLength={16}
          onChange={e => setUser(e.target.value.trim())} /></label>
        <label>Số dư trước khi nạp (đ)<Input className={botInput} inputMode="numeric" value={expectedBalance} maxLength={19}
          onChange={e => setBalance(e.target.value.trim())} /></label>
        <label className="sm:col-span-2">Lý do và mã đối chiếu<Input className={botInput} value={reason} maxLength={500}
          placeholder="Từ 10 ký tự, không nhập thông tin bí mật" onChange={e => setReason(e.target.value)} /></label>
        <Button type="button" size="toolbar" variant="toolbarPrimary" disabled={!valid || credit.isPending} onClick={() => credit.mutate()}>
          Xác nhận nạp {formatVnd(row.amountVnd)}</Button>
      </fieldset>
      {credit.error && <p role="alert" className="text-destructive">{credit.error.message} Kiểm tra lại biên lai trước khi thử lại.</p>}
      {credit.isSuccess && <p role="status">Đã ghi có theo biên lai.</p>}
    </dd>}
  </div>;
}

function TransferDetails({ row, botId }: { row: Transfer; botId: string }) {
  const [copied, setCopied] = useState(false);
  const details = useRef<HTMLDListElement>(null);
  useLayoutEffect(() => {
    details.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const reference = row.providerTxId.split(':').at(-1) ?? row.providerTxId;
  const remaining = BigInt(row.amountVnd) - row.allocations.reduce((sum, part) => sum + BigInt(part.allocatedVnd), 0n);
  return <dl ref={details} className="motion-safe:animate-[page-enter_160ms_ease-out] grid gap-x-6 gap-y-3 bg-neutral-50 px-4 py-4 text-xs leading-5 wrap-anywhere md:grid-cols-2 md:px-5 dark:bg-white/[0.035]">
    {row.matchStatus === 'REVIEW' && <div className="text-amber-800 md:col-span-2 dark:text-amber-300">
      <dt className="font-semibold">Có thể trùng giao dịch</dt>
      <dd>Khoản này đang được giữ để kiểm tra. Đóng lịch sử và chọn “Đối soát” ở đầu trang Thanh toán nội địa.</dd>
    </div>}
    <div className="md:col-span-2">
      <dt className="mb-0.5 text-muted-foreground">Nội dung chuyển khoản</dt>
      <dd className="whitespace-pre-wrap">{row.transferContent || '—'}</dd>
    </div>
    <div className="min-w-0">
      <dt className="text-muted-foreground">Mã giao dịch</dt>
      <dd className="flex items-center gap-1">
        <span className="min-w-0 font-mono select-all">{reference}</span>
        <Button variant="ghost" size="icon-xs" aria-label="Sao chép mã giao dịch" title="Sao chép mã giao dịch"
          onClick={async event => {
            const text = event.currentTarget.previousElementSibling;
            try {
              await navigator.clipboard.writeText(reference);
              setCopied(true);
            } catch {
              if (text) window.getSelection()?.selectAllChildren(text);
            }
          }}>
          {copied ? <Check className="text-primary-500" /> : <Copy className="text-muted-foreground" />}
        </Button>
        {copied && <span role="status" className="text-primary-600 dark:text-primary-300">Đã sao chép</span>}
      </dd>
    </div>
    <div>
      <dt className="text-muted-foreground">Thời gian giao dịch</dt>
      <dd>{fullTime.format(new Date(row.occurredAt))}</dd>
    </div>
    {row.walletDeposit && <div><dt className="text-muted-foreground">Nạp ví Telegram</dt><dd>{row.walletDeposit.user.telegramUserId}</dd></div>}
    {!!row.allocations.length && <div className="md:col-span-2">
      <dt className="text-muted-foreground">Đơn hàng đã đối soát</dt>
      {row.allocations.map(part => <dd key={part.order.id}>{part.order.orderCode} · {formatVnd(part.allocatedVnd)}</dd>)}
      {remaining > 0n && <dd>Còn {formatVnd(remaining)} chưa gán</dd>}
    </div>}
    {row.direction === 'IN' && !row.walletDeposit && !row.rejectedDuplicate && !row.refundBlocked && !row.allocations.length
      && ['UNMATCHED','LATE_EXPIRED'].includes(row.matchStatus) &&
      <ReceiptCredit key={botId + ':' + row.id} row={row} botId={botId} />}
    {row.refundBlocked && <div className="md:col-span-2"><dt>Phiếu hoàn tiền</dt><dd>Đang xử lý hoặc đã hoàn. Không thể ghép khoản thu này.</dd></div>}
    {row.direction === 'IN' && !row.walletDeposit && (row.refundBlocked || (!row.rejectedDuplicate && !['REVIEW', 'DUPLICATE'].includes(row.matchStatus))) &&
      <RefundHistory key={botId + ':' + row.id} botId={botId} transactionId={String(row.id)} amountVnd={String(row.amountVnd)} />}
    {row.direction === 'IN' && remaining > 0n && !row.walletDeposit && !row.rejectedDuplicate && !row.refundBlocked &&
      !['REVIEW', 'MATCHED', 'DUPLICATE'].includes(row.matchStatus) &&
      <ManualMatch key={String(row.id) + '-' + remaining} botId={botId} row={row} remaining={remaining} />}
  </dl>;
}

function TransferTable({ rows, botId }: { rows: Transfer[]; botId: string }) {
  const [expanded, setExpanded] = useState<Id | null>(null);
  return <table className="block w-full text-left text-xs leading-4 md:table md:table-fixed">
    <thead className="sticky top-0 z-10 hidden bg-neutral-50 text-[11px] text-muted-foreground md:table-header-group dark:bg-[#1a221f]">
      <tr className="h-8">
        <th scope="col" className="w-40 pl-4 font-medium lg:w-44">Thời gian</th>
        <th scope="col" className="w-[68px] px-2 font-medium">Loại</th>
        <th scope="col" className="px-2 font-medium">Nội dung<span className="hidden lg:inline"> chuyển khoản</span></th>
        <th scope="col" className="w-32 px-2 font-medium lg:w-36">Đối soát</th>
        <th scope="col" className="w-40 pr-9 text-right font-medium lg:w-44">Số tiền</th>
      </tr>
    </thead>
    <tbody className="block md:table-row-group">
      {rows.map(row => {
        const incoming = row.direction === 'IN';
        const open = row.id === expanded;
        const timestamp = new Date(row.occurredAt);
        const label = incoming ? 'Nhận' : 'Chi';
        const amount = (incoming ? '+' : '−') + formatVnd(row.amountVnd);
        // Bank memos often repeat the same prefix. Keep the final reference visible.
        const memo = row.transferContent.trim() || '—';
        const suffix = memo.length > 36 ? memo.match(/(\d{6,12})$/)?.[1] : undefined;
        return <Fragment key={row.id}>
          <tr onClick={() => setExpanded(open ? null : row.id)}
            className={`group/tx grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 border-t border-neutral-100 px-3 py-2.5 transition-colors first:border-t-0 md:table-row md:h-10 md:first:border-t dark:border-white/[0.07] ${open ? 'bg-primary-500/[0.06]' : 'hover:bg-neutral-50 dark:hover:bg-white/[0.03]'}`}>
            <td className="col-span-2 col-start-1 row-start-2 text-xs whitespace-nowrap md:pl-4">
              <time dateTime={row.occurredAt} className="inline-flex gap-2 tabular-nums">
                {date.format(timestamp)}<span className="text-muted-foreground">{clock.format(timestamp)}</span>
              </time>
            </td>
            <td className="col-start-1 row-start-1 md:px-2">
              <span className={`inline-flex min-w-10 justify-center rounded-md px-1.5 py-px text-[11px] leading-4 font-medium ${
                incoming ? 'bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300'
                  : 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
              }`}>{label}</span>
            </td>
            <td className="col-span-3 row-start-3 min-w-0 md:px-2">
              <div className="flex min-w-0" title={memo}>
                <span className="min-w-0 truncate">{suffix ? memo.slice(0, -suffix.length) : memo}</span>
                {suffix && <span className="shrink-0 pl-0.5 tabular-nums">{suffix}</span>}
              </div>
            </td>
            <td className="col-start-3 row-start-2 text-right md:px-2 md:text-left"><TransferStatus row={row} /></td>
            <td className="col-span-2 col-start-2 row-start-1">
              <div className="flex items-center justify-end gap-1 pr-0 md:pr-2">
                <span className={`font-semibold tabular-nums whitespace-nowrap ${incoming ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {amount}
                </span>
                <Button variant="ghost" size="icon-xs" className="text-muted-foreground"
                  aria-expanded={open} aria-label={`${open ? 'Thu gọn' : 'Xem chi tiết'} giao dịch ${label} ${amount}, ${fullTime.format(timestamp)}`}>
                  <ChevronDown className={`size-3 motion-safe:transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                </Button>
              </div>
            </td>
          </tr>
          {open && <tr className="block md:table-row"><td colSpan={5} className="block p-0 md:table-cell"><TransferDetails row={row} botId={botId} /></td></tr>}
        </Fragment>;
      })}
    </tbody>
  </table>;
}

type Props = { botId: string; method: DomesticMethod; channel: Channel; onSaved: () => void };

const limit = 10;

export function PaymentHistoryDialog({ botId, method, channel, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [cursors, setCursors] = useState<Id[]>([]);
  const [direction, setDirection] = useState<Direction>('');
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [recording, setRecording] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const bank = method === 'BANK';
  const cursor = cursors.at(-1);
  useEffect(() => {
    if (input.trim() === search) return;
    const timer = window.setTimeout(() => {
      setSearch(input.trim());
      setCursors([]);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [input, search]);

  const query = useQuery({
    queryKey: ['domestic-payments', botId, method, 'history', channel.id, cursor, limit, direction, search],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ bot_id: botId, provider: method, channel_id: String(channel.id), limit: String(limit) });
      if (cursor) params.set('before', String(cursor));
      if (direction) params.set('direction', direction);
      if (search) params.set('search', search);
      return apiFetch<PaymentData>('/admin/payments?' + params, { signal });
    },
    enabled: open, retry: false, staleTime: 0,
  });
  const data = query.data;
  function resetView() {
    setInput('');
    setSearch('');
    setDirection('');
    setCursors([]);
    setRecording(false);
  }
  const save = useMutation({
    mutationFn: (body: Record<string, string>) =>
      apiFetch('/admin/payments/transactions/bank?bot_id=' + botId, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      resetView();
      onSaved();
    },
  });

  function formValues(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value).trim()]));
  }

  const filtered = Boolean(search || direction);
  const page = cursors.length + 1;
  const pageCount = Math.max(page, Math.ceil((data?.total ?? 0) / limit));
  const viewKey = JSON.stringify([cursor, direction, search]);

  return <Dialog open={open} onOpenChange={next => {
    if (save.isPending) return;
    if (next) {
      resetView();
      save.reset();
    }
    setOpen(next);
  }}>
    <DialogTrigger asChild>
      <Button variant="ghost" size="toolbar" aria-label={`Xem lịch sử ${channel.bankCode} · ${channel.accountNumber}`} className="px-1 @xs:px-2">
        <History aria-hidden="true" /><span className="hidden @md:inline">Xem lịch sử</span><span className="@md:hidden">Lịch sử</span>
      </Button>
    </DialogTrigger>
    <DialogContent showCloseButton={false} onOpenAutoFocus={event => {
      event.preventDefault();
      title.current?.focus();
    }} overlayClassName="payment-dialog-fade bg-[#101b18]/40"
      className="payment-dialog-fade flex h-[min(94dvh,56rem)] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden rounded-2xl border-border bg-background p-0 font-sans text-foreground shadow-[0_24px_80px_-12px_rgba(10,25,20,0.3)] sm:max-w-[min(80rem,94vw)]">
      <div className="flex shrink-0 items-center gap-2 px-4 pt-3.5 sm:gap-2.5 sm:px-5 sm:pt-4">
        <span className="hidden size-8 shrink-0 place-items-center rounded-lg bg-primary-500/10 text-primary-500 sm:grid dark:text-primary-300">
          <Landmark aria-hidden="true" className="size-4" />
        </span>
        <DialogHeader className="min-w-0 flex-1 gap-0.5 text-left">
          <DialogTitle ref={title} tabIndex={-1} className="tracking-[-0.015em] outline-none">Lịch sử giao dịch</DialogTitle>
          <DialogDescription className="text-xs leading-4 wrap-anywhere">
            {channel.bankCode} · {channel.accountNumber}<span className="hidden sm:inline"> · {domesticMethods[method]}</span>
            <span className="block sm:inline"><span className="hidden sm:inline"> · </span>15 ngày gần nhất và khoản thu cần đối soát</span>
          </DialogDescription>
        </DialogHeader>
        <Button size="icon-sm" variant="ghost" aria-label="Làm mới" title="Làm mới" className="text-muted-foreground"
          disabled={query.isFetching || save.isPending} onClick={() => { if (cursor) setCursors([]); else query.refetch(); }}>
          <RefreshCw aria-hidden="true" className={`size-3.5 ${query.isFetching ? 'motion-safe:animate-spin' : ''}`} />
        </Button>
        <span className="h-4 w-px bg-border" />
        <DialogClose asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Đóng hộp thoại" disabled={save.isPending} className="text-muted-foreground"><X className="size-3.5" /></Button>
        </DialogClose>
      </div>
      {!recording && <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
        <div className="relative w-full sm:w-64">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input type="text" value={input} onChange={event => setInput(event.target.value)} maxLength={100}
            placeholder="Tìm nội dung hoặc mã…" aria-label="Tìm giao dịch" title="Tìm nội dung, mã giao dịch hoặc mã đơn hàng"
            className={`${botInput} pr-7 pl-8`} />
          {input && <Button variant="ghost" size="icon-xs" aria-label="Xóa tìm kiếm" className="absolute top-1/2 right-1 -translate-y-1/2" onClick={() => setInput('')}><X /></Button>}
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Loại giao dịch" className="flex rounded-lg bg-muted p-0.5">
            {directions.map(([key, label]) => <Button key={key} variant="ghost" size="toolbar" aria-pressed={direction === key}
              className="px-2.5 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
              onClick={() => { setDirection(key); setCursors([]); }}>{label}</Button>)}
          </div>
          {bank && <Button size="toolbar" variant="toolbarSecondary" aria-label="Ghi giao dịch" title="Ghi giao dịch"
            onClick={() => setRecording(true)}><Plus aria-hidden="true" /><span className="hidden md:inline">Ghi giao dịch</span></Button>}
        </div>
      </div>}
      {query.isError && <p role="alert" className="px-5 py-3 text-xs text-destructive">{query.error.message}</p>}
      <div key={recording ? 'record' : viewKey} className={`thin-scroll mx-4 min-h-0 overflow-y-auto overscroll-contain rounded-lg border border-border motion-safe:scroll-smooth sm:mx-5 ${recording ? 'mt-4 mb-5' : 'flex-1'}`} aria-busy={query.isFetching}>
        {recording && <form className="grid gap-3 px-4 py-4 text-xs sm:grid-cols-2 sm:px-5" onSubmit={event => {
          const body = formValues(event);
          save.mutate({ ...body, channelId: String(channel.id), occurredAt: new Date(body.occurredAt + '+07:00').toISOString() });
        }}>
          <label className="grid min-w-0 gap-1.5 font-semibold">Mã tham chiếu trên sao kê<Input className={botInput} autoFocus name="reference" required minLength={3} maxLength={100} /></label>
          <label className="grid min-w-0 gap-1.5 font-semibold">Số tiền (VND)<Input className={botInput} name="amountVnd" inputMode="numeric" required pattern="[1-9][0-9]{0,14}" /></label>
          <label className="grid min-w-0 gap-1.5 font-semibold">Thời gian giao dịch (GMT+7)<Input className={botInput} name="occurredAt" type="datetime-local" step={1} required /></label>
          <label className="grid min-w-0 gap-1.5 font-semibold">Nội dung chuyển khoản<Input className={botInput} name="content" maxLength={512} /></label>
          {save.isError && <p role="alert" className="text-destructive sm:col-span-2">{save.error.message}</p>}
          <div className="flex gap-2 sm:col-span-2">
            <Button variant="toolbarPrimary" size="toolbar" disabled={save.isPending}>Ghi nhận</Button>
            <Button variant="toolbarSecondary" size="toolbar" type="button" disabled={save.isPending}
              onClick={() => { setRecording(false); save.reset(); }}>Hủy</Button>
          </div>
        </form>}
        {!recording && (query.isPending
          ? <div className="grid h-full place-items-center text-xs text-muted-foreground" role="status">Đang tải giao dịch…</div>
          : data && (data.transactions.length ? <TransferTable rows={data.transactions} botId={botId} /> :
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-xs text-muted-foreground">
              <History className="mb-1 size-6 opacity-60" aria-hidden="true" />
              <p>{filtered ? 'Không tìm thấy giao dịch phù hợp.' : 'Chưa có giao dịch.'}</p>
              {filtered && <Button variant="ghost" size="toolbar" className="px-3 text-primary-600 dark:text-primary-300" onClick={resetView}>Xóa bộ lọc</Button>}
            </div>))}
      </div>
      {!recording && data && <div className="flex h-11 shrink-0 items-center justify-between gap-1 px-4 text-[11px] text-muted-foreground sm:px-5">
        <span className="tabular-nums" aria-live="polite">
          {pageCount > 1 && data.transactions.length > 0 && `${(page - 1) * limit + 1}–${(page - 1) * limit + data.transactions.length} / `}
          {data.total}<span className="hidden sm:inline"> giao dịch</span>
        </span>
        <div className="flex items-center gap-1.5 sm:gap-3">
          <Button variant="toolbarSecondary" size="toolbar" className="px-2" aria-label="Trang trước"
            disabled={!cursor || query.isFetching} onClick={() => setCursors(cursors.slice(0, -1))}>
            <ChevronLeft /><span className="hidden sm:inline">Trang trước</span>
          </Button>
          <span className="tabular-nums">{page} / {pageCount}</span>
          <Button variant="toolbarSecondary" size="toolbar" className="px-2" aria-label="Trang sau"
            disabled={!data.next || query.isFetching} onClick={() => { if (data.next) setCursors([...cursors, data.next]); }}>
            Trang sau<ChevronRight />
          </Button>
        </div>
      </div>}
      {!recording && !data && <div className="h-11 shrink-0" />}
    </DialogContent>
  </Dialog>;
}
