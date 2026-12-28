import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@bot/shared';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { Input } from '../components/ui/input';
import { apiFetch } from '../lib/api';

const labels = { REQUESTED: 'Chờ duyệt', REJECTED: 'Đã từ chối', COMPLETED: 'Đã hoàn' };
type History = { method: 'BINANCE_USDT' | 'POINTS'; eligible: boolean; amountUsdt?: string;
  refunds: { id: string; reason: string; canReview: boolean; status: keyof typeof labels }[] };

export function OrderRefund({ botId, orderId, amountVnd }: { botId: string; orderId: number; amountVnd: string }) {
  const [requestId,setId] = useState(() => crypto.randomUUID());
  const [reason,setReason] = useState('');
  const [confirmed,setConfirmed] = useState(false);
  const [paidAmountUsdt,setAmount] = useState('');
  const [time,setTime] = useState('');
  const [payoutRef,setProof] = useState('');
  const base = '/admin/payments/refunds/wallet/'+orderId;
  const suffix = '?bot_id='+botId;
  const key = ['order-refund',botId,orderId];
  const qc = useQueryClient();
  const query = useQuery({queryKey:key,queryFn:({signal}) => apiFetch<History>(base+suffix,{signal}),
    gcTime:0, staleTime:0, retry:false});
  const save = useMutation({
    mutationFn: ({path,body}:{path:string;body:object}) => apiFetch<History>(base+path+suffix,{
      method:'POST',body:JSON.stringify(body),signal:AbortSignal.timeout(20000),
    }),
    retry:false, onSuccess: response => {
      qc.setQueryData(key,response);
      setReason(''); setTime(''); setProof(''); setAmount(''); setId(crypto.randomUUID());
      for (const root of ['order-detail','orders','user-detail','users','reconciliation','financial-alerts'])
        void qc.invalidateQueries({queryKey:[root]});
    }, onSettled: () => setConfirmed(false),
  });
  const data = query.data;
  if (query.error || save.error) return <div className="text-sm">
    <p role="alert" className="text-destructive">{query.error?.message || save.error?.message}</p>
    <Button variant="ghost" size="toolbar" onClick={() => { save.reset(); void query.refetch(); }}>Tải lại phiếu</Button>
  </div>;
  if (!data) return <p role="status">Đang kiểm tra phiếu hoàn…</p>;
  const usdt = data.method === 'BINANCE_USDT';
  const pending = data.refunds.find(r => r.canReview && r.status === 'REQUESTED');
  const paidAt = time + (time.length === 16 ? ':00' : '') + '+07:00';
  const amount = usdt ? data.amountUsdt+' USDT' : formatVnd(BigInt(amountVnd));
  const paymentValid = !usdt || (Date.parse(paidAt)<=Date.now() && !!payoutRef.trim() && !!paidAmountUsdt);
  return <section className="space-y-2 rounded-lg border p-3 text-sm">
    <h3 className="font-semibold">{usdt ? 'Chứng từ hoàn USDT' : 'Hoàn vào ví'} · {amount}</h3>
    <p className="text-xs text-muted-foreground">{usdt ? 'Chỉ đối chiếu khoản đã chi bên ngoài. Hệ thống không chuyển USDT.'
      : 'Khi người thứ hai duyệt, hệ thống ghi có vào ví của khách và cập nhật đơn.'}</p>
    {data.refunds.map(r => <p key={r.id} className="wrap-anywhere">#{r.id} · {labels[r.status]} · {r.reason}</p>)}
    {!data.eligible && !data.refunds.length && <p>Chưa đủ điều kiện hoàn. Kiểm tra chứng từ và tác vụ giao hàng.</p>}
    {(data.eligible || pending) && <fieldset className="grid min-w-0 gap-2" disabled={query.isFetching || save.isPending}
      onChange={() => setConfirmed(false)}>
      <label>{pending ? 'Lý do nếu từ chối' : 'Lý do hoàn'}
        <Input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} /></label>
      {pending && usdt && <>
        <label>Mã giao dịch chi USDT<Input value={payoutRef} maxLength={100} onChange={e => setProof(e.target.value)} /></label>
        <label>Số USDT thực chi<Input value={paidAmountUsdt} inputMode="decimal" onChange={e => setAmount(e.target.value)} /></label>
        <label>Thời điểm chi (UTC+7)<Input type="datetime-local" step={1} value={time} onChange={e => setTime(e.target.value)} /></label>
      </>}
      {data.eligible && <Button size="toolbar" variant="toolbarSecondary" disabled={reason.trim().length<3}
        onClick={() => save.mutate({path:'',body:{requestId,amountVnd,reason:reason.trim()}})}>Lập phiếu chờ duyệt</Button>}
      {pending && <Button size="toolbar" variant="ghost" disabled={reason.trim().length<3}
        onClick={() => save.mutate({path:'/'+pending.id+'/decision',body:{decision:'REJECTED',reason:reason.trim()}})}>Từ chối phiếu</Button>}
    </fieldset>}
    {pending && <>
      <label className="flex gap-2 text-xs"><Checkbox checked={confirmed} disabled={!paymentValid || save.isPending || query.isFetching}
        onCheckedChange={v => setConfirmed(v === true)} />Tôi đã đối chiếu người nhận, số tiền và chứng từ.</label>
      <Button size="toolbar" variant="toolbarPrimary" disabled={!confirmed || !paymentValid || save.isPending || query.isFetching}
        onClick={() => save.mutate({path:'/'+pending.id+'/decision',body:{decision:'COMPLETED',
          ...(usdt ? {paidAt,paidAmountUsdt,payoutRef:payoutRef.trim()} : {})}})}>
        {usdt ? 'Xác nhận đã chi USDT' : 'Duyệt và cộng ví'}</Button>
    </>}
  </section>;
}
