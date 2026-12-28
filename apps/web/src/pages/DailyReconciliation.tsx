import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, LockKeyhole, RefreshCw } from 'lucide-react';
import { botInput } from '../components/bot-control-styles';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { ApiError, apiFetch } from '../lib/api';

type Access = { isSuperAdmin: boolean; permissions?: { botId: number | string; role: string }[] };
type LateReceipt = { transactionId: string; sourceDate: string; amountVnd: string; requestId?: string; statementRef?: string; approved: boolean };
type Period = {
  lateReceipts?: LateReceipt[]; lateInVnd?: string;
  walletLedger?: { openingVnd: string; depositsVnd: string; purchasesVnd: string; increasesVnd: string; decreasesVnd: string;
    refundsVnd: string; closingVnd: string; actualVnd: string; unverifiedCount: string; mismatchCount: string };
  commerce?: { receivedUsdt: string; refundedUsdt: string; deliveredVnd: string; partnerVnd: string; supplierCostVnd: string; stockIssued: string;
    salesRefundVnd?: string; netSalesVnd?: string };
  date: string; closed: boolean; version: string; statementRef: string | null; closedAt: string | null;
  bankInVnd: string; bankOutVnd: string; salesVnd: string; heldVnd: string; walletVnd: string;
  stockMismatchCount: number; stockCount: number; blockers: string[];
  adjustments: {
    sourceDate: string; transactionId: string; salesDeltaVnd: string; heldDeltaVnd: string; walletDeltaVnd: string;
  }[];
};

const money = (value: string) => BigInt(value).toLocaleString('vi-VN') + ' đ';
const localDate = (iso: string) => iso.split('-').reverse().join('/');
const lastDay = () => new Date(Date.now() + (7 - 24) * 3600000).toISOString().slice(0, 10);
const digits = (value: string) => /^\d{1,25}$/.test(value) ? BigInt(value).toString() : null;

export function DailyReconciliation({ botId }: { botId: string }) {
  const [open, setOpen] = useState(false);
  const identity = useQuery({
    queryKey: ['auth-me'], queryFn: () => apiFetch<Access>('/auth/me'), retry: false,
  });
  const admin = identity.data;
  if (identity.isError || !admin || !(admin.isSuperAdmin || admin.permissions?.some(
    p => String(p.botId) === botId && ['ACCOUNTANT', 'OWNER'].includes(p.role),
  ))) return null;
  return <>
    <Button variant="toolbarSecondary" size="toolbar" onClick={() => setOpen(true)}>
      <BookOpenCheck />Đối soát ngày
    </Button>
    {open && <PeriodDialog botId={botId} close={() => setOpen(false)} />}
  </>;
}

function LateForm({ row, path, frozen, reload }: { row: LateReceipt; path: string; frozen: boolean; reload: () => void }) {
  const [ref, setRef] = useState('');
  const [requestId] = useState(() => crypto.randomUUID());
  const approve = !!row.requestId;
  const save = useMutation({
    retry: false, mutationFn: () => apiFetch(path.replace('reconciliation?', 'reconciliation/late?'), {
      method: 'POST', body: JSON.stringify({ transactionId: row.transactionId, amountVnd: row.amountVnd, statementRef: ref.trim(),
        decision: approve ? 'APPROVE' : 'REQUEST', requestId: row.requestId ?? requestId }),
    }), onSuccess: reload,
  });
  return <section className="space-y-2 border-t pt-3">
    <h3 className="font-semibold">Thu muộn #{row.transactionId} · {localDate(row.sourceDate)} · {money(row.amountVnd)}</h3>
    {row.approved ? <p>Đã duyệt · {row.statementRef}</p> : <div className="flex flex-wrap gap-2">
      <Input className={botInput + ' min-w-36 flex-1'} placeholder={approve ? 'Nhập lại mã từ sao kê gốc' : 'Mã chứng từ điều chỉnh'}
        aria-label="Chứng từ thu muộn" value={ref} maxLength={100} disabled={frozen || save.isPending} onChange={e => setRef(e.target.value)} />
      <Button variant="toolbarSecondary" size="toolbar" disabled={frozen || save.isPending || ref.trim().length < 3}
        onClick={() => save.mutate()}>{approve ? 'Duyệt điều chỉnh' : 'Lập điều chỉnh'}</Button>
    </div>}
    {save.error && <p role="alert" className="text-destructive">{save.error.message}</p>}
  </section>;
}

function PeriodDialog({ botId, close }: { botId: string; close: () => void }) {
  const [date, setDate] = useState(lastDay);
  const [saving, setSaving] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= lastDay();
  return <Dialog open onOpenChange={open => { if (!open && !saving) close(); }}>
    <DialogContent className="max-h-[90dvh] min-w-0 gap-4 overflow-y-auto rounded-2xl p-4 font-sans text-sm sm:max-w-2xl sm:p-6"
      showCloseButton={!saving}>
      <DialogHeader className="pr-6 text-left">
        <DialogTitle>Đối soát ngày</DialogTitle>
        <DialogDescription>Bot #{botId} · Giờ Việt Nam (UTC+7) · Ngân hàng, ví, USDT và kho</DialogDescription>
      </DialogHeader>
      <label className="grid min-w-0 gap-1.5 text-xs font-medium">Ngày đối soát
        <Input type="date" className={botInput + ' min-w-0 sm:max-w-52'} value={date} max={lastDay()}
          disabled={saving} onChange={event => setDate(event.target.value)} />
      </label>
      {valid ? <PeriodDetails key={date} botId={botId} date={date} onSaving={setSaving} selectDate={setDate} />
        : <p role="alert" className="text-destructive">Chọn một ngày đã kết thúc theo giờ Việt Nam.</p>}
    </DialogContent>
  </Dialog>;
}

function PeriodDetails({ botId, date, onSaving, selectDate }: {
  botId: string; date: string; onSaving: (value: boolean) => void; selectDate: (date: string) => void;
}) {
  const path = '/admin/payments/reconciliation?' + new URLSearchParams({ bot_id: botId, date });
  const key = ['reconciliation', botId, date];
  const client = useQueryClient();
  const [income, setIncome] = useState('');
  const [outgoing, setOutgoing] = useState('');
  const [reference, setReference] = useState('');
  const [confirmedVersion, setConfirmedVersion] = useState('');
  const lock = useRef(false);
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const query = useQuery({
    queryKey: key, queryFn: ({ signal }) => apiFetch<Period>(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) }),
    retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const save = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (body: string) => {
      const result = await apiFetch<Period>(path, { method: 'POST', body, signal: AbortSignal.timeout(30000) });
      if (!result?.closed || result.date !== date) throw new Error('Chưa xác nhận được kết quả.');
      return result;
    },
    onSuccess: result => {
      client.setQueryData(key, result);
      void client.invalidateQueries({ queryKey: ['audit-logs'] });
    },
    onSettled: () => {
      lock.current = false;
      onSaving(false);
      setConfirmedVersion('');
    },
  });
  const reload = () => {
    if (lock.current) return;
    setConfirmedVersion('');
    save.reset();
    void query.refetch();
  };
  if (query.isPending) return <p role="status">Đang tải số liệu…</p>;
  const data = query.data;
  if (query.isError || !data || data.date !== date) return <div className="space-y-2">
    <p className="text-destructive" role="alert">{query.error instanceof ApiError
      ? query.error.message : 'Không tải được số liệu đối soát. Kiểm tra kết nối rồi thử lại.'}</p>
    <Button size="toolbar" variant="toolbarSecondary" disabled={query.isFetching} onClick={reload}>Thử lại</Button>
  </div>;
  const matches = digits(income) === data.bankInVnd && digits(outgoing) === data.bankOutVnd;
  const allowed = !data.closed && !data.blockers.length && data.stockMismatchCount === 0 && !!data.version
    && matches && /^[^\p{C}]{3,100}$/u.test(reference.trim()) && !query.isFetching && !save.isPending && !save.isError;
  const confirmed = allowed && confirmedVersion === data.version;
  const metrics = [
    ['Thu nội địa', data.bankInVnd], ['Chi hoàn', data.bankOutVnd], ['Doanh thu nội địa ròng', data.salesVnd],
    ['Biến động tiền treo', data.heldVnd], ['Nạp ví nội địa', data.walletVnd], ['Thu muộn kỳ trước', data.lateInVnd ?? '0'],
  ];
  return <div className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="flex items-center gap-1.5 font-semibold">
        {data.closed && <LockKeyhole className="size-4" />}
        {data.closed ? 'Đã chốt ngày ' : 'Số liệu ngày '}{localDate(date)}
      </p>
      <Button variant="ghost" size="toolbar" disabled={query.isFetching || save.isPending} onClick={reload}>
        <RefreshCw className={query.isFetching ? 'animate-spin' : ''} />Tải lại số liệu
      </Button>
    </div>
    {data.closed && <p className="text-xs text-muted-foreground wrap-anywhere">
      Sao kê {data.statementRef} · {data.closedAt && new Date(data.closedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
    </p>}
    <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-3">
      {metrics.map(([label, value]) => <div key={label} className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-1 font-semibold tabular-nums wrap-anywhere">{money(value)}</dd>
      </div>)}
      <div><dt className="text-xs text-muted-foreground">{data.closed ? 'Kho lúc chốt' : 'Kho hiện tại'}</dt>
        <dd className="mt-1 font-semibold">{data.stockCount} · Lệch {data.stockMismatchCount}</dd></div>
    </dl>
    <p className="text-xs text-muted-foreground">Tồn kho được ghi tại thời điểm chốt, có thể khác số tồn lúc 0 giờ.</p>
    {data.walletLedger && <section className="space-y-2">
      <h3 className="font-semibold">Sổ ví khách hàng và đối tác</h3>
      <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
        {([['Đầu kỳ',data.walletLedger.openingVnd],['Nạp ví',data.walletLedger.depositsVnd],
          ['Điều chỉnh tăng và tặng',data.walletLedger.increasesVnd],['Hoàn vào ví',data.walletLedger.refundsVnd],
          ['Mua hàng',data.walletLedger.purchasesVnd],['Điều chỉnh giảm',data.walletLedger.decreasesVnd],
          ['Cuối kỳ',data.walletLedger.closingVnd],['Số dư lúc kiểm tra',data.walletLedger.actualVnd]]).map(([label,value]) =>
          <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{money(value)}</dd></div>)}
      </dl>
      <p className="text-xs">Chưa xác minh đầu kỳ {data.walletLedger.unverifiedCount} · Lệch sổ {data.walletLedger.mismatchCount}</p>
    </section>}
    {data.commerce && <section className="space-y-1 text-xs">
      <h3 className="text-sm font-semibold">Bán hàng, USDT và giá vốn</h3>
      <p>Đã giao trước hoàn {money(data.commerce.deliveredVnd)} · Trong đó qua đối tác {money(data.commerce.partnerVnd)}</p>
      {data.commerce.netSalesVnd !== undefined && <p>Hoàn đơn đã giao {money(data.commerce.salesRefundVnd!)} · Doanh thu sau hoàn {money(data.commerce.netSalesVnd)}</p>}
      <p>Nhận {data.commerce.receivedUsdt} USDT · Đã chi hoàn {data.commerce.refundedUsdt} USDT</p>
      <p>Chi phí nguồn {money(data.commerce.supplierCostVnd)} · Đã xuất {data.commerce.stockIssued} tài khoản</p>
    </section>}
    {data.lateReceipts?.map(row => <LateForm key={row.transactionId + (row.requestId ?? '')} row={row} path={path}
      frozen={data.closed || save.isPending || query.isFetching} reload={reload} />)}
    {data.adjustments.length > 0 && <section className="space-y-1.5">
      <h3 className="font-semibold">Điều chỉnh từ kỳ trước</h3>
      <ul className="divide-y divide-border text-xs">
        {data.adjustments.map((row, i) => <li key={row.transactionId + ':' + i} className="space-y-1 py-2 wrap-anywhere">
          Giao dịch #{row.transactionId} · <button type="button" className="font-semibold text-primary-600 underline dark:text-primary-300"
            disabled={save.isPending} onClick={() => selectDate(row.sourceDate)}>Xem kỳ {localDate(row.sourceDate)}</button>
          <p>Doanh thu {money(row.salesDeltaVnd)} · Tiền treo {money(row.heldDeltaVnd)} · Ví {money(row.walletDeltaVnd)}</p>
        </li>)}
      </ul>
    </section>}
    {!data.closed && (data.blockers.length > 0 || data.stockMismatchCount !== 0
      ? <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
          <p className="font-semibold">Chưa thể chốt kỳ</p>
          <ul className="ml-4 list-disc text-xs leading-5">{data.blockers.map((reason, i) => <li key={i}>{reason}</li>)}
            {!!data.stockMismatchCount && <li>Cần đối chiếu lại tồn kho.</li>}</ul>
        </div>
      : <form className="grid gap-3 border-t border-border pt-4" onSubmit={event => {
          event.preventDefault();
          if (!confirmed || lock.current) return;
          const statement = { bankInVnd: digits(income), bankOutVnd: digits(outgoing), statementRef: reference.trim(), version: data.version };
          const body = JSON.stringify(statement);
          if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
          lock.current = true;
          onSaving(true);
          save.mutate(JSON.stringify({ ...statement, requestId: attempt.current.id }));
        }}>
        <h3 className="font-semibold">Đối chiếu với sao kê thực tế</h3>
        <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={save.isPending || query.isFetching}
          onChange={() => setConfirmedVersion('')}>
          <label className="grid min-w-0 gap-1 text-xs font-medium">Tổng thu trên sao kê (đ)
            <Input className={botInput} inputMode="numeric" autoComplete="off" required maxLength={25}
              value={income} onChange={event => setIncome(event.target.value)} />
          </label>
          <label className="grid min-w-0 gap-1 text-xs font-medium">Tổng chi hoàn trên sao kê (đ)
            <Input className={botInput} inputMode="numeric" autoComplete="off" required maxLength={25}
              value={outgoing} onChange={event => setOutgoing(event.target.value)} />
          </label>
          <label className="grid gap-1 text-xs font-medium sm:col-span-2">Mã sao kê
            <Input className={botInput} autoComplete="off" required minLength={3} maxLength={100} placeholder="Nhập mã tham chiếu, không nhập thông tin tài khoản"
              value={reference} onChange={event => setReference(event.target.value)} />
          </label>
        </fieldset>
        {income && outgoing && !matches && <p role="alert" className="text-xs text-destructive">
          Số tiền chưa khớp. Nhập số nguyên đồng cho từng khoản thu và chi hoàn trong ngày.
        </p>}
        {save.isError && <p role="alert" className="text-sm text-destructive">
          {save.error instanceof ApiError ? save.error.message : 'Chưa xác nhận được kết quả chốt kỳ.'} Tải lại số liệu để kiểm tra trước khi tiếp tục.
        </p>}
        <label className="flex items-start gap-2 text-xs leading-5">
          <Checkbox className="mt-0.5" checked={confirmed} disabled={!allowed}
            onCheckedChange={checked => setConfirmedVersion(checked === true ? data.version : '')} />
          Tôi đã đối chiếu sao kê ngày {localDate(date)}. Sau khi chốt, kỳ này không thể sửa. Thao tác này không chuyển tiền.
        </label>
        <Button className="justify-self-end" type="submit" variant="toolbarPrimary" size="toolbar" disabled={!confirmed}>
          {save.isPending ? 'Đang chốt…' : 'Chốt kỳ'}
        </Button>
      </form>)}
  </div>;
}
