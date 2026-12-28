import { useRef, useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@bot/shared';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { botInput } from '../components/bot-control-styles';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { Input } from '../components/ui/input';
import { ApiError, apiFetch } from '../lib/api';

type Access = { isSuperAdmin: boolean; permissions?: { botId: number | string; role: string }[] };
type Props = { botId: string; transactionId: string; amountVnd: string };
type Part = { orderId: string | null; orderCode: string | null; amountVnd: string; eligible: boolean; reason: string | null };
const labels = { REQUESTED: 'Chờ duyệt', APPROVED: 'Đã duyệt', COMPLETED: 'Đã xác nhận chi', REJECTED: 'Đã từ chối' };
type Refund = { id: string; orderId: string | null; amountVnd: string; reason: string; status: keyof typeof labels;
  requestedAt?: string; paidAt?: string; approvedAt?: string; accountingDate?: string;
  bankRefCode: string | null; canReview: boolean; canComplete?: boolean };
type History = { transactionId: string; amountVnd: string; parts: Part[]; refunds: Refund[]; blockedReason?: string | null };
type Action = 'CREATE' | 'COMPLETED' | 'REJECTED';
const source = (orderId: string | null, code?: string | null) => orderId ? 'Đơn ' + (code || '#' + orderId) : 'Tiền chưa gán';
const validProof = (code: string) => /^[A-Za-z0-9._/-]{3,100}$/.test(code) && /[a-z1-9]/i.test(code)
  && !/^(NULL|NONE|NA|N\/A|UNDEFINED|UNKNOWN)$/i.test(code);

function verified(data: History, transactionId: string, amountVnd: string) {
  return data?.transactionId === transactionId && data.amountVnd === amountVnd &&
    Array.isArray(data.parts) && Array.isArray(data.refunds) &&
    [...data.parts, ...data.refunds].every(row => row && /^[1-9]\d{0,18}$/.test(row.amountVnd)
      && (row.orderId === null || /^[1-9]\d{0,18}$/.test(row.orderId))) &&
    data.refunds.every(r => /^[1-9]\d{0,18}$/.test(r.id) && Object.hasOwn(labels, r.status));
}

export function RefundHistory(props: Props) {
  const [open, setOpen] = useState(false);
  const identity = useQuery({ queryKey: ['auth-me'], queryFn: () => apiFetch<Access>('/auth/me'), retry: false });
  const me = identity.data;
  if (identity.isError || !me || !(me.isSuperAdmin || me.permissions?.some(
    p => String(p.botId) === props.botId && ['OWNER', 'ACCOUNTANT'].includes(p.role),
  ))) return null;
  return <div className="border-t pt-2 md:col-span-2">
    <dt><Button size="toolbar" variant="ghost" className="px-1" aria-expanded={open} onClick={() => setOpen(!open)}>
      Chứng từ hoàn tiền<ChevronDown className={open ? 'rotate-180' : ''} />
    </Button></dt>
    <dd hidden={!open}>{open && <RefundDetails {...props} />}</dd>
  </div>;
}

function RefundDetails({ botId, transactionId, amountVnd }: Props) {
  const client = useQueryClient();
  const key = ['refund-history', botId, transactionId];
  const saving = useIsMutating({ mutationKey: key }) > 0;
  const params = '?' + new URLSearchParams({ bot_id: botId, transaction_id: transactionId });
  const path = '/admin/payments/refunds';
  const lock = useRef(false);
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const [selection, setSelection] = useState<{ action: Action; id: string } | null>(null);
  const [input, setInput] = useState('');
  const [paid, setPaid] = useState('');
  const [time, setTime] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const query = useQuery({
    queryKey: key, queryFn: ({ signal }) => apiFetch<History>(path + params, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    }),
    gcTime: 0, staleTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const save = useMutation({
    mutationKey: key, retry: false, networkMode: 'always',
    mutationFn: async ({ suffix, body }: { suffix: string; body: string }) => {
      const result = await apiFetch<History>(path + suffix + params, { method: 'POST', body, signal: AbortSignal.timeout(20000) });
      if (!verified(result, transactionId, amountVnd)) {
        throw new Error('Không xác minh được chứng từ.');
      }
      return result;
    },
    onSuccess: async result => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, result);
      setSelection(null);
      setInput('');
      attempt.current = null;
      void client.invalidateQueries({ queryKey: ['audit-logs'] });
      for (const name of ['domestic-payments', 'reconciliation']) {
        void client.invalidateQueries({ queryKey: [name, botId] });
      }
    },
    onSettled: () => { lock.current = false; setConfirmed(false); },
  });
  const reload = () => {
    if (lock.current) return;
    setConfirmed(false);
    save.reset();
    void query.refetch();
  };
  const data = query.data;
  if (query.isPending) return <p role="status">Đang tải chứng từ…</p>;
  if (query.isError || !data || !verified(data, transactionId, amountVnd)) {
    return <div className="space-y-2">
      <p role="alert" className="text-destructive">{query.error instanceof ApiError
        ? query.error.message : 'Không xác minh được khoản thu. Hãy tải lại lịch sử.'}</p>
      <Button variant="toolbarSecondary" size="toolbar" disabled={query.isFetching} onClick={reload}>Thử lại</Button>
    </div>;
  }
  const busy = query.isFetching || saving;
  const frozen = busy || save.isError;
  const { action, id } = selection ?? {};
  const part = action === 'CREATE' && !data.blockedReason ? data.parts.find(p => (p.orderId ?? 'held') === id && p.eligible) : undefined;
  const refund = action !== 'CREATE' ? data.refunds.find(r => r.id === id && r.canReview && r.status === 'REQUESTED'
    && (action !== 'COMPLETED' || (!data.blockedReason && r.canComplete !== false))) : undefined;
  const value = input.trim();
  const proof = action === 'COMPLETED';
  const paidAt = time ? time + (time.length === 16 ? ':00' : '') + '+07:00' : '';
  const valid = proof ? validProof(value) && paid === refund?.amountVnd && Date.parse(paidAt) <= Date.now() : /^[^\p{C}\p{Zl}\p{Zp}]{3,300}$/u.test(value);
  const select = (action: Action, id: string) => {
    if (frozen || lock.current) return;
    save.reset();
    setInput('');
    setConfirmed(false);
    setPaid(''); setTime('');
    setSelection({ action, id });
  };
  const submit = () => {
    if (lock.current || frozen || !valid || !confirmed || !action || client.isMutating({ mutationKey: key })) return;
    if (part) {
      const request = { orderId: part.orderId, amountVnd: part.amountVnd, reason: value };
      const body = JSON.stringify(request);
      if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
      lock.current = true;
      save.mutate({ suffix: '', body: JSON.stringify({ ...request, requestId: attempt.current.id }) });
    } else if (refund) {
      lock.current = true;
      save.mutate({ suffix: '/' + refund.id + '/decision',
        body: JSON.stringify({ decision: action, ...(proof ? { bankRefCode: value, paidAt, paidAmountVnd: paid } : { reason: value }) }) });
    }
  };
  const current = part ?? refund;
  return <div className="space-y-2 px-1 pt-1">
    <div className="flex items-start justify-between gap-2">
      <p className="text-muted-foreground">Chỉ ghi nhận tiền đã trả qua ngân hàng. Hệ thống không chuyển tiền.
        Người khác đối chiếu và duyệt từng phần. Khoản chi tính theo ngày thực trả tại Việt Nam.</p>
      <Button size="icon-sm" variant="ghost" aria-label="Tải lại chứng từ" onClick={reload} disabled={busy}><RefreshCw /></Button>
    </div>
    {data.blockedReason && <p role="alert" className="text-destructive">{data.blockedReason}</p>}
    {data.refunds.map(r => <div key={r.id} className="space-y-1 border-t py-2">
      <p className="font-medium">Phiếu #{r.id} · {source(r.orderId, data.parts.find(p => p.orderId === r.orderId)?.orderCode)} · {formatVnd(r.amountVnd)}</p>
      <p>{labels[r.status]}{r.bankRefCode && ' · ' + r.bankRefCode}</p>
      <p className="text-muted-foreground">{r.reason}</p>
      {r.requestedAt && <p className="text-muted-foreground">Lập {new Date(r.requestedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
        {r.paidAt && ' · Chi ' + new Date(r.paidAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
        {r.approvedAt && ' · Duyệt ' + new Date(r.approvedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
        {r.accountingDate && ' · Kỳ ' + r.accountingDate}</p>}
      {r.status === 'REQUESTED' && r.canReview && <div className="flex flex-wrap gap-2">
        {!data.blockedReason && r.canComplete !== false && <Button size="toolbar" variant="toolbarSecondary" disabled={frozen}
          onClick={() => select('COMPLETED', r.id)}>Đối chiếu phiếu #{r.id}</Button>}
        <Button size="toolbar" variant="ghost" disabled={frozen} onClick={() => select('REJECTED', r.id)}>Từ chối phiếu #{r.id}</Button>
      </div>}
    </div>)}
    {data.parts.map(p => <div key={p.orderId ?? 'held'} className="flex flex-wrap items-center justify-between gap-1 border-t pt-2">
      <span>{source(p.orderId, p.orderCode)} · {formatVnd(p.amountVnd)}</span>
      {p.eligible && !data.blockedReason ? <Button size="toolbar" variant="toolbarSecondary" disabled={frozen}
        onClick={() => select('CREATE', p.orderId ?? 'held')}>Lập phiếu</Button>
        : <span className="text-muted-foreground">{p.reason}</span>}
    </div>)}
    {save.isSuccess && <p role="status">Đã cập nhật chứng từ.</p>}
    {selection && !current && <p role="status">Khoản này đã thay đổi. Kiểm tra lại danh sách phiếu.</p>}
    {current && <div className="space-y-2 border-t pt-3">
      <p className="font-semibold">{part ? 'Lập phiếu' : (proof ? 'Xác nhận phiếu #' : 'Từ chối phiếu #') + id}
        {' · '}{source(current.orderId, data.parts.find(p => p.orderId === current.orderId)?.orderCode)} · {formatVnd(current.amountVnd)}</p>
      <label className="grid gap-1">
        {proof ? 'Mã chi UNC/FT' : part ? 'Lý do hoàn' : 'Lý do từ chối'}
        <Input value={input} className={botInput} disabled={frozen} maxLength={proof ? 100 : 300}
          onChange={e => { setInput(e.target.value); setConfirmed(false); }} />
      </label>
      {proof && <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1">Số tiền thực chi (đ)
          <Input className={botInput} inputMode="numeric" value={paid} maxLength={19} disabled={frozen}
            onChange={e => { setPaid(e.target.value); setConfirmed(false); }} />
        </label>
        <label className="grid min-w-0 gap-1">Thời điểm chi (UTC+7)
          <Input className={botInput + ' min-w-0'} type="datetime-local" step={1} value={time} disabled={frozen}
            onChange={e => { setTime(e.target.value); setConfirmed(false); }} />
        </label>
        {paid && paid !== refund?.amountVnd && <p role="alert" className="text-destructive">Số tiền chưa khớp với phiếu.</p>}
      </div>}
      {!valid && <p className="text-muted-foreground">{proof
        ? 'Nhập mã chi thực tế gồm 3–100 ký tự, có chữ cái không dấu hoặc số khác 0. Có thể dùng . _ / -' : 'Nhập lý do từ 3 đến 300 ký tự.'}</p>}
      <label className="flex items-start gap-2">
        <Checkbox className="mt-0.5 shrink-0" checked={confirmed} disabled={frozen || !valid}
          onCheckedChange={flag => setConfirmed(flag === true)} />
        {action === 'REJECTED' ? 'Tôi đã kiểm tra lý do từ chối.' : 'Tôi đã đối chiếu số tiền và chứng từ ngân hàng.'}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button variant="toolbarPrimary" size="toolbar" onClick={submit} disabled={frozen || !valid || !confirmed}>
          {save.isPending ? 'Đang ghi…' : part ? 'Gửi phiếu chờ duyệt' : proof ? 'Xác nhận đã chi' : 'Xác nhận từ chối'}
        </Button>
        <Button variant="ghost" size="toolbar" disabled={busy} onClick={() => setSelection(null)}>Hủy</Button>
      </div>
    </div>}
    {save.isError && <div role="alert" className="space-y-1 text-destructive">
      <p>{save.error instanceof ApiError ? save.error.message : 'Chưa xác định được kết quả.'} Tải lại chứng từ trước khi thao tác tiếp.</p>
      <Button variant="toolbarSecondary" size="toolbar" disabled={busy} onClick={reload}>Kiểm tra lại</Button>
    </div>}
  </div>;
}
