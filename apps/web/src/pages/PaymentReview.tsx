import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@bot/shared';
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import { apiFetch } from '../lib/api';
import { domesticMethods, type DomesticMethod } from './domestic-payment-methods';
import type { Channel } from './PaymentAccountDialog';
import { matchLabels } from './PaymentHistoryDialog';

type Id = string | number;
type Receipt = {
  id: Id; provider: DomesticMethod; providerTxId: string; amountVnd: Id; occurredAt: string;
  transferContent: string; matchStatus: string; references: string[];
};
type HeldReceipt = Receipt & {
  channelId: Id;
  review: { reason: string; candidateIds: Id[]; candidates: Receipt[] };
};
type ReviewPage = { transactions: HeldReceipt[]; channels: Channel[]; total: number; next: Id | null };
const time = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', timeStyle: 'medium', dateStyle: 'short',
});

function Evidence({ receipt }: { receipt: Receipt }) {
  return <div className="min-w-0 space-y-1 rounded-lg border border-border p-3 text-xs leading-5 wrap-anywhere">
    <div className="flex flex-wrap justify-between gap-x-2 text-sm font-semibold">
      <span>#{receipt.id} · {domesticMethods[receipt.provider]}</span><span>{formatVnd(receipt.amountVnd)}</span>
    </div>
    <p className="text-muted-foreground">{time.format(new Date(receipt.occurredAt))} · {matchLabels[receipt.matchStatus] ?? receipt.matchStatus}</p>
    <p className="whitespace-pre-wrap">{receipt.transferContent || 'Không có nội dung'}</p>
    <p>Mã nguồn · <span className="font-mono select-all">{receipt.providerTxId}</span></p>
    <p>Tham chiếu · {receipt.references.join(', ') || 'Không có mã hợp lệ'}</p>
  </div>;
}

export function PaymentReview({ botId }: { botId: string }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [cursors, setCursors] = useState<Id[]>([]);
  const [selected, setSelected] = useState<HeldReceipt>();
  const [decision, setDecision] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const cursor = cursors.at(-1);
  const query = useQuery({
    queryKey: ['domestic-payments', botId, 'review', cursor],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ bot_id: botId, review: 'true', limit: '10' });
      if (cursor) params.set('before', String(cursor));
      return apiFetch<ReviewPage>('/admin/payments?' + params, { signal });
    },
    refetchInterval: open ? false : 30_000, retry: false,
  });
  const data = query.data;
  const choose = (row?: HeldReceipt) => {
    setSelected(row);
    setReason('');
    setDecision('');
    setMessage('');
    save.reset();
  };
  const save = useMutation({
    mutationFn: (id: Id) => apiFetch<{ matchStatus: string }>(
      '/admin/payments/transactions/' + id + '/review?bot_id=' + botId,
      { method: 'POST', body: JSON.stringify({ decision, reason: reason.trim() }) },
    ),
    onSuccess: async ({ matchStatus }, id) => {
      await Promise.all(['domestic-payments', 'orders', 'shop-catalog', 'bot-users'].map(key =>
        client.invalidateQueries({ queryKey: [key, botId] })));
      setCursors([]);
      choose();
      setMessage('Đã ghi quyết định cho #' + id + ' · ' + (matchLabels[matchStatus] ?? matchStatus));
    },
  });
  if (!open && query.isError) return <p role="alert" className="text-sm text-destructive">
    Không tải được danh sách chờ đối soát. <Button size="toolbar" variant="ghost" onClick={() => query.refetch()}>Thử lại</Button>
  </p>;
  if (!open && !data?.total) return null;
  const account = data?.channels.find(item => String(item.id) === String(selected?.channelId));
  return <>
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
      <TriangleAlert className="size-5" aria-hidden="true" />
      <div className="min-w-44 flex-1">
        <p className="font-semibold">{data?.total ?? '…'} giao dịch nghi trùng đang chờ đối soát</p>
        <p className="mt-0.5 text-xs">Chưa dùng các khoản này để giao hàng hoặc cộng ví. Kiểm tra sao kê gốc trước khi xác nhận.</p>
      </div>
      <Button variant="toolbarSecondary" size="toolbar" onClick={() => { setOpen(true); query.refetch(); }}>Đối soát</Button>
    </div>
    <Dialog open={open} onOpenChange={next => {
      if (save.isPending) return;
      setOpen(next);
      setCursors([]);
      choose();
    }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto font-sans sm:max-w-3xl" showCloseButton={!save.isPending}>
        <DialogHeader>
          <DialogTitle>Đối soát giao dịch nghi trùng</DialogTitle>
          <DialogDescription>{account ? account.bankCode + ' · ' + account.accountNumber : 'Tất cả nguồn thu nội địa'} · Giờ Việt Nam (GMT+7)</DialogDescription>
        </DialogHeader>
        {query.isError && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
        {message && <p role="status" className="text-sm font-medium text-primary-600 dark:text-primary-300">{message}</p>}
        {!selected ? <>
          {query.isPending && <p role="status">Đang tải giao dịch…</p>}
          {data && !data.transactions.length && <p className="text-sm">Không còn giao dịch chờ đối soát ở trang này.</p>}
          <div className="divide-y divide-border">
            {data?.transactions.map(row => <div key={row.id} className="flex items-center gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">#{row.id} · {domesticMethods[row.provider]} · {formatVnd(row.amountVnd)}</p>
                <p className="truncate text-xs text-muted-foreground">{time.format(new Date(row.occurredAt))} · {row.transferContent}</p>
              </div>
              <Button size="toolbar" variant="toolbarSecondary" onClick={() => choose(row)}>So sánh</Button>
            </div>)}
          </div>
          {(cursor || data?.next) && <div className="flex justify-between">
            <Button size="toolbar" variant="ghost" disabled={!cursor || query.isFetching} onClick={() => setCursors(cursors.slice(0, -1))}><ChevronLeft />Trang trước</Button>
            <Button size="toolbar" variant="ghost" disabled={!data?.next || query.isFetching} onClick={() => { if (data?.next) setCursors([...cursors, data.next]); }}>Trang sau<ChevronRight /></Button>
          </div>}
        </> : <form className="grid min-w-0 gap-4 text-sm" onSubmit={event => {
          event.preventDefault();
          if (decision && reason.trim().length >= 10 && !save.isPending) save.mutate(selected.id);
        }}>
          <p className="text-amber-800 dark:text-amber-300">{selected.review.reason}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-2"><h3 className="font-medium">Khoản đang giữ</h3><Evidence receipt={selected} /></div>
            <div className="min-w-0 space-y-2"><h3 className="font-medium">Giao dịch liên quan</h3>
              {selected.review.candidates.map(row => <Evidence key={row.id} receipt={row} />)}
              {!selected.review.candidates.length && <p>Không có bản ghi để so sánh. Hãy kiểm tra sao kê ngân hàng.</p>}
            </div>
          </div>
          <Select value={decision} onValueChange={setDecision} disabled={save.isPending}>
            <SelectTrigger aria-label="Kết quả kiểm tra" className="w-full"><SelectValue placeholder="Chọn kết quả kiểm tra sao kê" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="DUPLICATE">Bản báo trùng của cùng một lần chuyển</SelectItem>
              <SelectItem value="INDEPENDENT">Khoản chuyển độc lập đã xác minh</SelectItem>
            </SelectContent>
          </Select>
          {decision === 'INDEPENDENT' && <p role="alert" className="text-amber-800 dark:text-amber-300">
            Chỉ xác nhận khi sao kê có khoản thu riêng. Hệ thống có thể lập tức giao hàng hoặc cộng ví.
          </p>}
          <label className="grid gap-1.5">Lý do và mã chứng từ (ít nhất 10 ký tự)
            <Textarea required minLength={10} maxLength={500} value={reason} disabled={save.isPending} onChange={event => setReason(event.target.value)} />
          </label>
          {save.isError && <p role="alert" className="text-destructive">{save.error.message}</p>}
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="ghost" size="toolbar" disabled={save.isPending} onClick={() => { choose(); query.refetch(); }}><ChevronLeft />Quay lại</Button>
            <Button variant="toolbarPrimary" size="toolbar" type="submit" disabled={save.isPending || !decision || reason.trim().length < 10}>
              {decision === 'INDEPENDENT' ? 'Xác nhận khoản độc lập' : decision === 'DUPLICATE' ? 'Đánh dấu bản trùng' : 'Ghi quyết định'}
            </Button>
          </div>
        </form>}
      </DialogContent>
    </Dialog>
  </>;
}
