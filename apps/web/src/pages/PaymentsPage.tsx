import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@bot/shared';
import { Building2, CreditCard, Landmark, Plus, QrCode, RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { PageHeader, SurfaceCard } from '../components/ui';
import { apiFetch } from '../lib/api';
import { domesticMethods, DomesticMethod } from './domestic-payment-methods';

type Id = number | string;
type Channel = {
  id: Id; bankCode: string; bankBin: string; accountNumber: string; accountHolder: string; memoPrefix: string; isActive: boolean;
};
type Transfer = {
  id: Id; providerTxId: string; direction: 'IN' | 'OUT'; amountVnd: Id; occurredAt: string;
  transferContent: string; matchStatus: string; allocations: { allocatedVnd: Id; order: { id: Id; orderCode: string } }[];
  walletDeposit?: { user: { telegramUserId: Id } } | null;
};
type PaymentData = { channels: Channel[]; transactions: Transfer[]; next: Id | null };
const matchLabels: Record<string, string> = {
  MATCHED: 'Đã khớp', PARTIAL: 'Chuyển thiếu', OVERPAID: 'Chuyển dư',
  UNMATCHED: 'Chưa khớp', DUPLICATE: 'Thu trùng', LATE_EXPIRED: 'Đơn hết hạn hoặc đã hủy',
};
const transferTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium',
});

function PaymentsForBot({ botId, method }: { botId: string; method: DomesticMethod }) {
  const bank = method === 'BANK';
  const label = domesticMethods[method];
  const [adding, setAdding] = useState(false);
  const [rotating, setRotating] = useState<Channel | null>(null);
  const [matching, setMatching] = useState<Transfer | null>(null);
  const [cursor, setCursor] = useState<Id | null>(null);
  const [bankEdit, setBankEdit] = useState<Channel | null>(null);
  const [removing, setRemoving] = useState<Channel | null>(null);
  const [recording, setRecording] = useState<Channel | null>(null);
  const qc = useQueryClient();
  const key = ['domestic-payments', botId];
  const query = useQuery({
    queryKey: [...key, method, cursor],
    queryFn: () => apiFetch<PaymentData>(`/admin/payments?bot_id=${botId}&provider=${method}${cursor ? '&before=' + cursor : ''}`),
    enabled: !!botId, retry: false,
  });
  const data = query.data;
  const active = data?.channels.find(channel => channel.isActive);

  const save = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: 'POST' | 'PATCH' | 'DELETE'; body?: Record<string, unknown> }) =>
      apiFetch('/admin/payments/' + path + '?bot_id=' + botId, { method, body: body ? JSON.stringify(body) : undefined }),
    onSuccess: () => {
      setAdding(false);
      setRotating(null);
      setMatching(null);
      setBankEdit(null);
      setRemoving(null);
      setRecording(null);
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ['payment-settings', botId] });
      qc.invalidateQueries({ queryKey: ['orders', botId] });
      qc.invalidateQueries({ queryKey: ['shop-catalog', botId] });
    },
  });

  function formValues(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value).trim()]));
  }

  function channelStatus(channel: Channel) {
    save.mutate({ path: 'channels/' + channel.id, method: 'PATCH', body: { status: channel.isActive ? 'inactive' : 'active' } });
  }

  function qrTest(channel: Channel) {
    const params = new URLSearchParams({ acc: channel.accountNumber, bank: channel.bankBin });
    return `https://vietqr.app/img?${params}`;
  }

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{bank
        ? 'Ghi nhận giao dịch VietQR từ sao kê ngân hàng.'
        : `Đối soát giao dịch VietQR tự động qua ${label}.`}</p>
      {data && <Button size="sm" variant="outline" className="border-border" onClick={() => query.refetch()} disabled={query.isFetching}>
        <RefreshCw className={query.isFetching ? 'motion-safe:animate-spin' : ''} aria-hidden="true" />Làm mới
      </Button>}
    </div>
    {!botId && <p className="text-sm text-muted-foreground">Chọn bot để quản lý thanh toán.</p>}
    {query.isError && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
    {botId && query.isPending && <div className="h-20 rounded-lg bg-muted motion-safe:animate-pulse" aria-label="Đang tải thanh toán" />}
    {data && <>
      {save.isError && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
      <SurfaceCard className="min-w-0 space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Tài khoản nhận tiền</h2>
            <p className="mt-1 text-sm text-muted-foreground">{data.channels.length} tài khoản · {active ? 'Đã chọn tài khoản cho đơn mới' : 'Chưa chọn tài khoản cho đơn mới'}</p>
          </div>
          <Button variant={adding ? 'outline' : 'toolbarPrimary'} size="sm" disabled={save.isPending} onClick={() => {
            save.reset();
            setRotating(null);
            setAdding(open => !open);
          }}>{adding ? 'Đóng biểu mẫu' : <><Plus aria-hidden="true" />Thêm tài khoản</>}</Button>
        </div>
        {bank && active && <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-primary/25 bg-primary/5 px-4 py-3">
          <div className="flex min-w-0 items-start gap-3 wrap-anywhere">
            <Landmark className="mt-0.5 size-5 text-primary" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold">Đang dùng cho VietQR</h2>
              <p className="mt-1 text-sm">{active.bankCode} · {active.accountNumber} · {active.accountHolder}</p>
            </div>
          </div>
          <Button asChild variant="outline" size="sm"><a href={qrTest(active)} target="_blank" rel="noreferrer">
            <QrCode className="size-4" /> Kiểm tra mã QR
          </a></Button>
        </div>}
        {!data.channels.length && <p className="text-sm text-muted-foreground">{bank
          ? 'Thêm tài khoản ngân hàng để nhận tiền bằng VietQR.'
          : `Thêm tài khoản đã liên kết với ${label}.`}</p>}
        {bank && data.channels.length > 0 && <div className="overflow-x-auto">
          <table className="w-full min-w-[670px] text-left text-sm">
            <thead className="border-y border-border bg-muted/40 text-muted-foreground"><tr>
              {['Ngân hàng', 'Chủ tài khoản', 'Đối soát', 'Thao tác'].map(title =>
                <th key={title} scope="col" className="px-3 py-2 font-medium">{title}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-border">{data.channels.map(channel => <tr key={channel.id}>
              <td className="px-3 py-3"><p className="font-medium">{channel.bankCode}</p><p className="text-muted-foreground">{channel.accountNumber}</p></td>
              <td className="px-3 py-3">{channel.accountHolder}</td>
              <td className="px-3 py-3">{channel.isActive ? 'Đang dùng' : 'Tạm dừng'}</td>
              <td className="px-3 py-3"><div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => channelStatus(channel)}>
                  {channel.isActive ? 'Tạm dừng' : 'Dùng tài khoản'}
                </Button>
                <Button variant="ghost" size="sm" disabled={save.isPending} onClick={() => { setBankEdit(channel); setRemoving(null); save.reset(); }}>Sửa tên chủ tài khoản</Button>
                {!channel.isActive && <Button variant="ghost" size="sm" disabled={save.isPending} onClick={() => { setRemoving(channel); setBankEdit(null); save.reset(); }}>Xóa</Button>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {bankEdit && <form className="flex flex-wrap items-end gap-2 border-t border-border pt-4" key={bankEdit.id} onSubmit={event => {
          save.mutate({ path: 'channels/' + bankEdit.id, method: 'PATCH', body: formValues(event) });
        }}>
          <label className="grid flex-1 gap-1 text-sm">Chủ tài khoản · {bankEdit.bankCode} {bankEdit.accountNumber}
            <Input name="accountHolder" required maxLength={100} defaultValue={bankEdit.accountHolder} />
          </label>
          <Button disabled={save.isPending}>Lưu</Button>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setBankEdit(null)}>Đóng</Button>
        </form>}
        {removing && <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <p className="mr-auto text-sm">Xóa tài khoản {removing.bankCode} · {removing.accountNumber}?</p>
          <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => setRemoving(null)}>Hủy</Button>
          <Button variant="destructive" size="sm" disabled={save.isPending} onClick={() =>
            save.mutate({ path: 'channels/' + removing.id, method: 'DELETE' })}>Xóa tài khoản</Button>
        </div>}
        {!bank && data.channels.map(channel => <div key={channel.id} className="space-y-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="break-all font-medium">{channel.bankCode} · {channel.accountNumber}</p>
              <p className="mt-1 text-sm text-muted-foreground">{channel.accountHolder} · Tiền tố {channel.memoPrefix} · {channel.isActive ? 'Đang nhận đơn mới' : 'Đang tắt'}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => {
                save.reset(); setAdding(false); setRotating(channel);
              }}>Đổi khóa webhook</Button>
              <Button variant={channel.isActive ? 'outline' : 'default'} size="sm" disabled={save.isPending}
                onClick={() => channelStatus(channel)}>
                {channel.isActive ? 'Tạm dừng' : 'Dùng để nhận tiền'}
              </Button>
            </div>
          </div>
          <label className="grid gap-1 text-sm text-muted-foreground">URL webhook {label}
            <Input readOnly spellCheck={false} onFocus={event => event.currentTarget.select()}
              value={window.location.origin + '/api/payments/' + method.toLowerCase() + '/' + channel.id} className="font-mono text-sm" />
          </label>
          {rotating?.id === channel.id && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
            const body = formValues(event);
            save.mutate({ path: 'channels/' + channel.id, method: 'PATCH', body: { ...body, status: channel.isActive ? 'active' : 'inactive' } });
          }}>
            <label className="grid min-w-0 flex-1 gap-1 text-sm">Khóa webhook mới
              <Input name="webhookSecret" type="password" autoComplete="new-password" required minLength={16} maxLength={500} />
            </label>
            <Button disabled={save.isPending}>Lưu khóa</Button>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setRotating(null)}>Đóng</Button>
          </form>}
        </div>)}
        {adding && <form className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2" onSubmit={event => {
          const body = formValues(event);
          save.mutate({ path: 'channels', method: 'POST', body: { ...body, provider: method, memoPrefix: body.memoPrefix.toUpperCase() } });
        }}>
          <label className="grid gap-1 text-sm">Mã BIN ngân hàng<Input name="bankBin" required inputMode="numeric" pattern="[0-9]{6}" placeholder="970436" /></label>
          <label className="grid gap-1 text-sm">{method === 'SEPAY' || method === 'PAY2S' ? 'Tên ngân hàng trên webhook' : 'Tên ngân hàng'}<Input name="bankCode" required maxLength={50} placeholder="ACB" /></label>
          <label className="grid gap-1 text-sm">Số tài khoản hoặc VA<Input name="accountNumber" required pattern="[A-Za-z0-9]{4,40}" /></label>
          <label className="grid gap-1 text-sm">Chủ tài khoản<Input name="accountHolder" required maxLength={100} /></label>
          <label className="grid gap-1 text-sm">Tiền tố mã đơn<Input name="memoPrefix" required pattern="[A-Za-z]{2,5}" defaultValue="NT" /></label>
          {!bank && <label className="grid gap-1 text-sm">{method === 'SEPAY' ? 'Khóa ký HMAC-SHA256' : method === 'PAY2S' ? 'Token webhook (Bearer)' : 'Khóa webhook (header signature)'}
            <Input name="webhookSecret" type="password" autoComplete="new-password" required minLength={16} maxLength={500} />
          </label>}
          <div className="sm:col-span-2"><Button disabled={save.isPending}>Lưu tài khoản</Button></div>
        </form>}
        {!!data.channels.length && <div className="space-y-2 border-t border-border pt-4 text-sm">
          {!bank && <p className="text-muted-foreground">Trong {label}, gắn từng URL webhook với đúng tài khoản tương ứng. Bật gửi giao dịch JSON và để trống bộ lọc mã thanh toán để nhận cả khoản sai nội dung.</p>}
          <a href={`/shop/${botId}`} target="_blank" rel="noreferrer" className="font-medium text-primary underline underline-offset-4">Mở cửa hàng trên web</a>
        </div>}
      </SurfaceCard>

      <SurfaceCard className="space-y-4 p-4 sm:p-5">
        <h2 className="font-semibold">{bank ? 'Giao dịch ngân hàng' : 'Giao dịch ' + label}</h2>
        {bank && data.channels.length > 0 && <div className="flex flex-wrap gap-2">
          {data.channels.map(channel => <Button key={channel.id} size="sm" variant="outline" disabled={save.isPending} onClick={() => {
            setRecording(channel); setMatching(null); save.reset();
          }}>Ghi giao dịch · {channel.bankCode} {channel.accountNumber}</Button>)}
        </div>}
        {recording && <form key={recording.id} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2" onSubmit={event => {
          const body = formValues(event);
          save.mutate({ path: 'transactions/bank', method: 'POST', body: {
            ...body, channelId: String(recording.id), occurredAt: new Date(body.occurredAt).toISOString(),
          } });
        }}>
          <p className="text-sm sm:col-span-2">Ghi khoản tiền đã vào sao kê của {recording.bankCode} · {recording.accountNumber}.</p>
          <label className="grid gap-1 text-sm">Mã tham chiếu trên sao kê<Input name="reference" required minLength={3} maxLength={100} /></label>
          <label className="grid gap-1 text-sm">Số tiền (VND)<Input name="amountVnd" inputMode="numeric" required pattern="[1-9][0-9]{0,14}" /></label>
          <label className="grid gap-1 text-sm">Thời gian giao dịch<Input name="occurredAt" type="datetime-local" step={1} required /></label>
          <label className="grid gap-1 text-sm">Nội dung chuyển khoản<Input name="content" maxLength={512} /></label>
          <div className="flex gap-2 sm:col-span-2"><Button disabled={save.isPending}>Ghi nhận</Button>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setRecording(null)}>Đóng</Button></div>
        </form>}
        {matching && <form className="grid items-end gap-2 rounded-md border border-border p-3 sm:grid-cols-[1fr_2fr_auto_auto]" onSubmit={event => {
          const body = formValues(event);
          save.mutate({ path: 'transactions/' + matching.id + '/match', method: 'POST', body: { ...body, orderCode: body.orderCode.toUpperCase() } });
        }}>
          <p className="text-sm sm:col-span-4">Ghép phần tiền còn lại của giao dịch <strong>{matching.providerTxId.split(':').at(-1)}</strong>.</p>
          <label className="grid gap-1 text-sm">Mã đơn<Input name="orderCode" required maxLength={25} /></label>
          <label className="grid gap-1 text-sm">Lý do đối soát<Input name="reason" required minLength={3} maxLength={500} /></label>
          <Button disabled={save.isPending}>Ghép giao dịch</Button>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setMatching(null)}>Đóng</Button>
        </form>}
        {data.transactions.length ? <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="border-y border-border bg-muted/40 text-muted-foreground">
              <tr>{['Thời gian', 'Số tiền', 'Nội dung', 'Đối soát', 'Thao tác'].map(label => <th key={label} scope="col" className="px-3 py-2 font-medium">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.transactions.map(row => {
                const unallocated = row.walletDeposit ? 0n : BigInt(row.amountVnd) - row.allocations.reduce((sum, item) => sum + BigInt(item.allocatedVnd), 0n);
                return <tr key={row.id}>
                  <td className="whitespace-nowrap px-3 py-3"><div>{transferTime.format(new Date(row.occurredAt))}</div>
                    <div className="text-xs text-muted-foreground">#{row.providerTxId.split(':').at(-1)}</div></td>
                  <td className="whitespace-nowrap px-3 py-3 font-medium tabular-nums">{row.direction === 'IN' ? '+' : '−'}{formatVnd(row.amountVnd)}</td>
                  <td className="max-w-64 break-words px-3 py-3">{row.transferContent || '—'}</td>
                  <td className="px-3 py-3">
                    <div>{row.walletDeposit ? 'Đã nạp ví' : row.direction === 'OUT' ? 'Tiền ra' : matchLabels[row.matchStatus] ?? row.matchStatus}</div>
                    {row.walletDeposit && <div className="text-xs text-muted-foreground">Telegram {row.walletDeposit.user.telegramUserId}</div>}
                    {row.allocations.map((part, index) => <div key={index} className="text-xs text-muted-foreground">
                      {part.order.orderCode} · {formatVnd(part.allocatedVnd)}</div>)}
                    {row.direction === 'IN' && unallocated > 0n && <div className="text-xs text-muted-foreground">Còn {formatVnd(unallocated)} chưa gán</div>}
                  </td>
                  <td className="px-3 py-3">
                    {row.direction === 'IN' && unallocated > 0n && <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => {
                      save.reset(); setMatching(row); setRecording(null);
                    }}>Ghép thủ công</Button>}
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div> : <p className="text-sm text-muted-foreground">Chưa có giao dịch.</p>}
        {(cursor || data.next) && <div className="flex gap-2">
          {cursor && <Button type="button" variant="outline" size="sm" onClick={() => setCursor(null)}>Về giao dịch mới nhất</Button>}
          {data.next && <Button type="button" variant="outline" size="sm" onClick={() => setCursor(data.next)}>Xem giao dịch cũ hơn</Button>}
        </div>}
      </SurfaceCard>
    </>}
  </div>;
}

export function PaymentsPage() {
  const [params, setParams] = useSearchParams();
  const botId = params.get('bot_id') ?? '';
  const requested = params.get('method');
  const methods = Object.keys(domesticMethods) as DomesticMethod[];
  const current = methods.find(method => method === requested) ?? 'SEPAY';
  return <div className="@container mx-auto max-w-7xl space-y-5 text-foreground">
    <PageHeader title="Thanh toán nội địa" subtitle="Quản lý tài khoản nhận VND và đối soát giao dịch theo từng nguồn." />
    <Tabs value={current} onValueChange={method => {
      setParams(previous => {
        const next = new URLSearchParams(previous);
        next.set('method', method);
        return next;
      }, { replace: true });
    }} className="min-w-0 gap-4">
      <TabsList aria-label="Phương thức thanh toán nội địa" className="grid w-full grid-cols-2 gap-1 group-data-[orientation=horizontal]/tabs:h-auto @xl:w-fit @xl:grid-cols-4">
        {methods.map(method => <TabsTrigger key={method} value={method}>
          {method === 'BANK' ? <Building2 className="size-4" /> : <CreditCard className="size-4" />}
          {domesticMethods[method]}
        </TabsTrigger>)}
      </TabsList>
      <TabsContent className="min-w-0" value={current}><PaymentsForBot key={botId + ':' + current} botId={botId} method={current} /></TabsContent>
    </Tabs>
  </div>;
}
