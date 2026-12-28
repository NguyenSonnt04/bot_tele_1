import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PaymentHistoryDialog } from './PaymentHistoryDialog';
import { PaymentReview } from './PaymentReview';
import { DailyReconciliation } from './DailyReconciliation';
import { ArrowUpRight, Landmark, LoaderCircle, Pencil, PlugZap, Plus, QrCode, RefreshCw, Trash2, Webhook } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Switch } from '../components/ui/switch';
import { PaymentChannelDialog } from './PaymentChannelDialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { PageHeader, SurfaceCard, Toast, type ToastState } from '../components/ui';
import { ApiError, apiFetch } from '../lib/api';
import { domesticMethods, DomesticMethod } from './domestic-payment-methods';
import { PaymentAccountDialog, type Channel } from './PaymentAccountDialog';

type ConnectionResult = {
  status: 'connected' | 'webhook' | 'error';
  message: string;
  lastReceivedAt?: string | null;
};

function PaymentsForBot({ botId, method }: { botId: string; method: DomesticMethod }) {
  const bank = method === 'BANK';
  const label = domesticMethods[method];
  const [adding, setAdding] = useState(false);
  const [details, setDetails] = useState<{ id: Channel['id']; deleting: boolean } | null>(null);
  const qc = useQueryClient();
  const key = ['domestic-payments', botId];
  const query = useQuery({
    queryKey: [...key, method, 'channels'],
    queryFn: () => apiFetch<{ channels: Channel[] }>(`/admin/payments?bot_id=${botId}&provider=${method}&channels_only=true`),
    enabled: !!botId, retry: false,
  });
  const data = query.data;
  const channels = [...(data?.channels ?? [])].sort((a, b) => Number(b.isActive) - Number(a.isActive));
  const active = channels.find(channel => channel.isActive);

  function refreshPayments() {
    qc.invalidateQueries({ queryKey: ['payment-settings', botId] });
    qc.invalidateQueries({ queryKey: ['orders', botId] });
    qc.invalidateQueries({ queryKey: ['shop-catalog', botId] });
    return qc.invalidateQueries({ queryKey: key });
  }

  const connection = useMutation({
    mutationFn: ({ id }: Channel) => apiFetch<ConnectionResult>(
      `/admin/payments/channels/${id}/check-connection?bot_id=${botId}`, { method: 'POST' },
    ),
  });
  const { data: check, error, variables: account, submittedAt } = connection;
  const notice = useMemo<ToastState | null>(() => {
    if (!account || (!check && !error)) return null;
    const name = `${account.bankCode} •••• ${account.accountNumber.slice(-4)}`;
    if (check?.status === 'connected') {
      return { id: submittedAt, tone: 'success', msg: 'Kết nối thành công', description: `${name} · ${label}` };
    }
    if (check?.status === 'webhook') {
      const last = check.lastReceivedAt
        ? 'Lần cuối · ' + new Date(check.lastReceivedAt).toLocaleString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
          })
        : 'Chưa nhận được giao dịch.';
      return {
        id: submittedAt, tone: 'info', msg: 'Đã cấu hình webhook',
        description: `${name} · ${label}\n${last}\nGửi thử để xác nhận kết nối.`,
      };
    }
    return {
      id: submittedAt, tone: 'error', msg: `Lỗi kết nối · ${name}`,
      description: check?.message || (error instanceof ApiError ? error.message : 'Kiểm tra kết nối mạng rồi thử lại.'),
    };
  }, [account, check, error, label, submittedAt]);

  const selected = channels.find(channel => channel.id === details?.id);
  const status = useMutation({
    mutationFn: (channel: Channel) => apiFetch(`/admin/payments/channels/${channel.id}?bot_id=${botId}`, {
      method: 'PATCH', body: JSON.stringify({ status: channel.isActive ? 'inactive' : 'active' }),
    }),
    onSuccess: refreshPayments,
  });

  function showDetails(channel: Channel, deleting = false) {
    status.reset();
    setDetails({ id: channel.id, deleting });
  }

  if (!botId) return <p className="text-sm text-muted-foreground">Chọn bot để quản lý thanh toán.</p>;
  if (query.isPending) return <div className="h-20 rounded-lg bg-muted motion-safe:animate-pulse" aria-label="Đang tải thanh toán" />;

  return <div className="space-y-3 text-[13px]">
    {query.isError && <p role="alert" className="text-destructive">{query.error.message}</p>}
    {status.isError && <p role="alert" className="text-destructive">{status.error.message}</p>}
    {data && <SurfaceCard className="min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border px-3 py-3 @xs:px-4 @2xl:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Tài khoản nhận tiền</h2>
          <span className="text-xs tabular-nums text-muted-foreground">({channels.length})</span>
          <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label="Làm mới" title="Làm mới"
            onClick={() => { connection.reset(); query.refetch(); }} disabled={query.isFetching}>
            <RefreshCw className={query.isFetching ? 'motion-safe:animate-spin' : ''} />
          </Button>
        </div>
        <Button variant="toolbarPrimary" size="toolbar" className="px-2 @md:px-3" aria-label="Thêm tài khoản"
          disabled={status.isPending} onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" /><span>Thêm<span className="hidden @md:inline"> tài khoản</span></span>
        </Button>
      </div>
      {!channels.length && <p className="px-5 py-8 text-center text-muted-foreground">
        {bank ? 'Thêm tài khoản ngân hàng để nhận tiền bằng VietQR.' : `Chưa có tài khoản nào liên kết với ${label}.`}
      </p>}
      <ul className="divide-y divide-border">
        {channels.map(channel => {
          const checking = connection.isPending && account?.id === channel.id;
          const name = channel.bankCode + ' · ' + channel.accountNumber;
          return <li key={channel.id} className="px-4 py-3.5 @2xl:px-5">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 @5xl:grid-cols-[minmax(0,1fr)_auto_auto] @5xl:gap-x-7">
              <div className="flex min-w-0 items-center gap-3">
                <span className={`hidden size-9 shrink-0 place-items-center rounded-lg @md:grid ${channel.isActive
                  ? 'bg-primary-500/10 text-primary-500 dark:text-primary-300' : 'bg-muted text-muted-foreground'}`}>
                  <Landmark className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 wrap-anywhere">
                  <p className="flex flex-wrap items-baseline gap-x-2 leading-5">
                    <span className="font-semibold">{channel.bankCode}</span>
                    <span className="tabular-nums">{channel.accountNumber}</span>
                  </p>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{channel.accountHolder} · Tiền tố {channel.memoPrefix}</p>
                </div>
              </div>
              <label className="flex cursor-pointer flex-col-reverse items-end justify-end gap-1 text-xs @xs:flex-row @xs:items-center @xs:gap-2.5">
                <span className={channel.isActive ? 'font-medium text-primary-600 dark:text-primary-300' : 'text-muted-foreground'}>
                  {channel.isActive ? 'Đang dùng' : 'Tạm dừng'}
                </span>
                <Switch checked={channel.isActive} disabled={status.isPending}
                  aria-label={`Nhận đơn mới qua ${name}`} onCheckedChange={() => status.mutate(channel)} />
              </label>
              <div className="col-span-2 flex flex-wrap items-center text-muted-foreground @xs:gap-1 @5xl:col-span-1">
                <PaymentHistoryDialog botId={botId} method={method} channel={channel} onSaved={refreshPayments} />
                {bank ? <>
                  <Button variant="ghost" size="toolbar" className="px-1 @xs:px-2" asChild>
                    <a href={`https://vietqr.app/img?${new URLSearchParams({ acc: channel.accountNumber, bank: channel.bankBin })}`}
                      target="_blank" rel="noreferrer"><QrCode />Kiểm tra mã QR</a>
                  </Button>
                  <Button variant="ghost" size="toolbar" className="px-2" aria-label="Sửa tên" title="Sửa tên" onClick={() => showDetails(channel)}>
                    <Pencil /><span className="hidden @sm:inline">Sửa tên</span>
                  </Button>
                </> : <>
                  <Button variant="ghost" size="toolbar" className="px-1 @xs:px-2" disabled={connection.isPending}
                    aria-busy={checking} onClick={() => connection.mutate(channel)}>
                    {checking ? <LoaderCircle className="motion-safe:animate-spin" /> : <PlugZap />}Kiểm tra kết nối
                  </Button>
                  <Button variant="ghost" size="toolbar" className="px-2" aria-label="Webhook" title="Webhook" onClick={() => showDetails(channel)}>
                    <Webhook /><span className="hidden @sm:inline">Webhook</span>
                  </Button>
                </>}
                <Button variant="ghost" size="icon-sm" className="ml-auto cursor-pointer hover:bg-destructive/5 hover:text-destructive @5xl:ml-1"
                  aria-label={`Xóa ngân hàng ${name}`} title="Xóa ngân hàng" disabled={status.isPending}
                  onClick={() => showDetails(channel, true)}><Trash2 className="size-3.5" /></Button>
              </div>
            </div>
          </li>;
        })}
      </ul>
    </SurfaceCard>}
    {notice && <Toast toast={notice} onClose={connection.reset} duration={notice.tone === 'success' ? 3500 : 8000} />}
    {adding && <PaymentAccountDialog botId={botId} method={method} active={active}
      onClose={() => setAdding(false)} onSaved={refreshPayments} />}
    {details && selected && <PaymentChannelDialog botId={botId} method={method} channel={selected} deleting={details.deleting}
      onClose={() => setDetails(null)} onSaved={() => { connection.reset(); refreshPayments(); }} />}
  </div>;
}

export function PaymentsPage() {
  const [params, setParams] = useSearchParams();
  const botId = params.get('bot_id') ?? '';
  const requested = params.get('method');
  const methods = Object.keys(domesticMethods) as DomesticMethod[];
  const current = methods.find(method => method === requested) ?? 'SEPAY';
  return <div className="@container mx-auto max-w-7xl space-y-5 font-sans text-foreground">
    <PageHeader title="Thanh toán nội địa" actions={botId && <>
      <DailyReconciliation key={botId} botId={botId} />
      <Button variant="ghost" size="toolbar" className="px-2 text-muted-foreground" asChild>
        <a href={`/shop/${botId}`} target="_blank" rel="noreferrer" aria-label="Mở cửa hàng" title="Mở cửa hàng">
          <span className="hidden @xs:inline">Mở cửa hàng</span><ArrowUpRight />
        </a>
      </Button>
    </>} />
    {botId && <PaymentReview key={botId} botId={botId} />}
    <Tabs value={current} onValueChange={method => {
      setParams(previous => {
        const next = new URLSearchParams(previous);
        next.set('method', method);
        return next;
      }, { replace: true });
    }} className="min-w-0 gap-3">
      <TabsList variant="line" aria-label="Phương thức thanh toán nội địa" className="w-full justify-start gap-0 border-b border-border p-0 group-data-[orientation=horizontal]/tabs:h-auto @md:gap-2">
        {methods.map(method => <TabsTrigger key={method} value={method} className="flex-none rounded-none px-1.5 text-xs text-muted-foreground after:bg-primary-500 group-data-[orientation=horizontal]/tabs:after:bottom-[-1px] data-[state=active]:font-semibold data-[state=active]:text-primary-600 @md:px-3 dark:data-[state=active]:text-primary-300">
          {domesticMethods[method]}
        </TabsTrigger>)}
      </TabsList>
      <TabsContent className="min-w-0" value={current}><PaymentsForBot key={botId + ':' + current} botId={botId} method={current} /></TabsContent>
    </Tabs>
  </div>;
}
