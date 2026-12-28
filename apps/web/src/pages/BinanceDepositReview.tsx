import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@bot/shared';
import { ChevronLeft, ChevronRight, LoaderCircle, RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { botInput } from '../components/bot-control-styles';
import { ApiError, apiFetch } from '../lib/api';

type Id = string | number;
type Deposit = {
  id: Id; amountVnd: Id; createdAt: string; expiresAt: string; reference: string;
  user: { telegramUserId: Id; username: string | null };
  binanceJson: { network: string; usdtAmount: string; payId: string; walletAddress: string };
};
const time = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium',
});

export function BinanceDepositReview({ botId }: { botId: string }) {
  const client = useQueryClient();
  const [cursors, setCursors] = useState<Id[]>([]);
  const [selected, setSelected] = useState<Deposit>();
  const [telegramId, setTelegramId] = useState('');
  const [senderEvidence, setSenderEvidence] = useState('');
  const [ambiguous, setAmbiguous] = useState(false);
  const [reviewedId, setReviewedId] = useState('');
  const valid = selected && telegramId.trim() === String(selected.user.telegramUserId)
    && senderEvidence.trim().length >= 10 && (!ambiguous || reviewedId.trim() === String(selected.id));
  const cursor = cursors.at(-1);
  const path = '/admin/payments/binance/deposits';
  const key = ['binance-deposits', botId];
  const query = useQuery({
    queryKey: [...key, cursor],
    queryFn: ({ signal }) => apiFetch<{ items: Deposit[]; hasMore: boolean }>(
      path + '?bot_id=' + botId + (cursor ? '&before=' + cursor : ''), { signal }),
    refetchInterval: selected ? false : 30000, retry: false,
  });
  const confirm = useMutation({
    mutationFn: (row: Deposit) => apiFetch(path + '/' + row.id + '/confirm?bot_id=' + botId, {
      method: 'POST', body: JSON.stringify({ telegramUserId: telegramId.trim(), reference: row.reference,
        senderEvidence: senderEvidence.trim(), reviewedDepositId: ambiguous ? reviewedId.trim() : undefined }),
    }),
    onError: error => {
      if (error instanceof ApiError && error.code === 'BINANCE_AMBIGUOUS_RECEIPT') setAmbiguous(true);
    },
    onSuccess: () => {
      setSelected(undefined);
      setCursors([]);
      for (const queryKey of [key, ['users'], ['user-detail'], ['partner-api', botId], ['dashboard']]) {
        client.invalidateQueries({ queryKey });
      }
    },
  });
  const rows = query.data?.items ?? [];
  const next = query.data?.hasMore && rows.at(-1)?.id;
  return <section className="border-t border-border px-4 py-3 text-xs sm:px-5">
    <div className="flex items-center gap-2">
      <h2 className="text-sm font-semibold">Nạp ví USDT chờ đối soát</h2>
      {!selected && <Button variant="ghost" size="icon-sm" aria-label="Làm mới yêu cầu nạp ví"
        disabled={query.isFetching} onClick={() => query.refetch()}>
        <RefreshCw className={query.isFetching ? 'motion-safe:animate-spin' : ''} />
      </Button>}
    </div>
    {query.isError && <p role="alert" className="py-2 text-destructive">{query.error.message}</p>}
    {confirm.isSuccess && <p role="status" className="py-2 font-medium text-primary-600 dark:text-primary-300">
      Đã cộng {formatVnd(confirm.variables.amountVnd)} vào ví Telegram {confirm.variables.user.telegramUserId}.
    </p>}
    {!selected ? <>
      {query.isSuccess && !rows.length && <p className="py-1 text-muted-foreground">Chưa có mã giao dịch cần kiểm tra.</p>}
      <ul className="divide-y divide-border">
        {rows.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0 space-y-1 wrap-anywhere">
            <p className="font-semibold">#{row.id} · {row.binanceJson.network} · {row.binanceJson.usdtAmount} USDT → {formatVnd(row.amountVnd)}</p>
            <p className="text-muted-foreground">Telegram {row.user.telegramUserId} {row.user.username && '· @' + row.user.username} · {time.format(new Date(row.createdAt))}</p>
          </div>
          <Button size="toolbar" variant="toolbarSecondary" onClick={() => {
            confirm.reset(); setTelegramId(''); setSenderEvidence(''); setReviewedId(''); setAmbiguous(false); setSelected(row);
          }}>Đối soát</Button>
        </li>)}
      </ul>
      {(cursor || next) && <div className="flex justify-between">
        <Button size="toolbar" variant="ghost" disabled={!cursor} onClick={() => setCursors(cursors.slice(0, -1))}><ChevronLeft />Trang trước</Button>
        <Button size="toolbar" variant="ghost" disabled={!next} onClick={() => next && setCursors([...cursors, next])}>Trang sau<ChevronRight /></Button>
      </div>}
    </> : <form className="mt-3 grid min-w-0 gap-3 leading-5 wrap-anywhere" onSubmit={event => {
      event.preventDefault();
      if (!confirm.isPending && valid) confirm.mutate(selected);
    }}>
      <div>
        <p className="font-semibold">#{selected.id} · Telegram {selected.user.telegramUserId} · {selected.binanceJson.usdtAmount} USDT → {formatVnd(selected.amountVnd)}</p>
        <p>{selected.binanceJson.network} · <code>{selected.binanceJson.payId || selected.binanceJson.walletAddress}</code></p>
        <p>Mã giao dịch · <code className="select-all">{selected.reference}</code></p>
        <p className="text-muted-foreground">{time.format(new Date(selected.createdAt))} – {time.format(new Date(selected.expiresAt))} (GMT+7)</p>
      </div>
      <p>Đối chiếu người chuyển với khách trước khi cộng ví. Mã giao dịch công khai có thể do người khác gửi.</p>
      <label className="grid min-w-0 gap-1 font-semibold">Mã chứng từ xác minh người chuyển
        <Input value={senderEvidence} className={botInput} autoComplete="off" required minLength={10} maxLength={300}
          placeholder="Mã hồ sơ độc lập, không nhập khóa hoặc mật khẩu"
          disabled={confirm.isPending} onChange={e => setSenderEvidence(e.target.value)} />
      </label>
      {ambiguous && <label className="grid min-w-0 gap-1 font-semibold">Mã yêu cầu nạp đã đối chiếu
        <Input value={reviewedId} className={botInput} inputMode="numeric" autoComplete="off" required
          disabled={confirm.isPending} onChange={e => setReviewedId(e.target.value)} />
      </label>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 gap-1 font-semibold">Nhập lại ID Telegram đã xác minh
          <Input value={telegramId} className={botInput} inputMode="numeric" autoComplete="off" required
            disabled={confirm.isPending} onChange={e => setTelegramId(e.target.value)} />
        </label>
        <Button size="toolbar" variant="toolbarPrimary" type="submit"
          disabled={confirm.isPending || !valid}>
          {confirm.isPending && <LoaderCircle className="motion-safe:animate-spin" />}Kiểm tra Binance và cộng ví
        </Button>
        <Button type="button" variant="ghost" size="toolbar" disabled={confirm.isPending}
          onClick={() => { setSelected(undefined); confirm.reset(); query.refetch(); }}>Quay lại</Button>
      </div>
      {confirm.isError && <p role="alert" className="text-destructive">{confirm.error.message}</p>}
    </form>}
  </section>;
}
