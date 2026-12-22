import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Minus, Plus, Wallet } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { WalletDialog, type Adjustment } from './WalletDialog';
import { ActionLabel, ConfirmAction, type Action } from './PartnerActions';
import { Activity, dateTime, displayName, Identity, money, Pager, StatusBadge, type Money, type PartnerDetail, type Row, type Tab } from './partner-ui';

type Entry = {
  id: number; source: 'adjustment' | 'api' | 'deposit' | 'telegram' | 'customer'; amountVnd: Money;
  balanceAfterVnd: Money | null; orderCode: string | null; note: string | null; createdAt: string;
};
type Order = {
  orderCode: string; status: string; createdAt: string; sku: string; quantity: number;
  unitPriceVnd: Money; totalVnd: Money; customerReference: string | null; product: { name: string };
};
type History = { orders?: Order[]; entries?: Entry[]; hasMore: boolean };

function Transaction({ entry }: { entry: Entry }) {
  const credit = BigInt(entry.amountVnd) > 0n;
  const labels = {
    adjustment: credit ? 'Cộng tiền' : 'Trừ tiền', customer: 'Điều chỉnh từ trang khách hàng',
    api: 'Đơn API', telegram: 'Đơn Telegram', deposit: 'Nạp ví Telegram',
  };
  return <li className="flex flex-wrap items-start justify-between gap-2 py-3">
    <div className="min-w-0 flex-1 basis-40">
      <p className="break-words text-sm font-medium">{labels[entry.source]} {entry.orderCode}</p>
      {entry.note && <p className="mt-1 break-words text-xs text-muted-foreground">{entry.note}</p>}
      <p className="mt-1 text-xs text-muted-foreground">{dateTime(entry.createdAt)}</p>
    </div>
    <div className="text-right tabular-nums">
      <p className={`text-sm font-semibold ${credit ? 'text-primary-600 dark:text-primary-300' : 'text-destructive'}`}>{credit && '+'}{money(entry.amountVnd)}</p>
      <p className="mt-1 text-xs text-muted-foreground">Số dư sau · {entry.balanceAfterVnd === null ? '—' : money(entry.balanceAfterVnd)}</p>
    </div>
  </li>;
}

function PartnerHistory({ botId, id, tab }: { botId: string; id: number; tab: 'orders' | 'transactions' }) {
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useQuery({
    queryKey: ['partner-api', botId, id, tab, page],
    queryFn: () => apiFetch<History>(`/admin/partner-api/${id}/history?bot_id=${botId}&tab=${tab}&page=${page}`),
    retry: false, staleTime: 0,
  });
  if (error) return <p role="alert" className="text-sm text-destructive">{error.message} <button className="cursor-pointer underline" onClick={() => void refetch()}>Thử lại</button></p>;
  if (!data) return <p role="status" className="text-sm text-muted-foreground">Đang tải…</p>;
  return <>
    <ul className="divide-y divide-border">
      {data.entries?.map(entry => <Transaction key={entry.source + entry.id} entry={entry} />)}
      {data.orders?.map(order => <li key={order.orderCode} className="space-y-1.5 py-3 text-xs text-muted-foreground">
        <div className="flex flex-wrap justify-between gap-1 font-medium text-foreground">
          <span className="break-all">{order.orderCode}</span>
          <span className="text-primary-600 dark:text-primary-300">{order.status === 'COMPLETED' ? 'Hoàn tất' : order.status}</span>
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold text-foreground">
          <span className="min-w-0 flex-1 basis-40 break-words">{order.product.name}</span><span>{money(order.totalVnd)}</span>
        </div>
        <p className="break-words">SKU {order.sku} · {order.quantity} × {money(order.unitPriceVnd)}</p>
        {order.customerReference && <p className="break-words">Mã tham chiếu · {order.customerReference}</p>}
        <p>{dateTime(order.createdAt)}</p>
      </li>)}
    </ul>
    {!data.entries?.length && !data.orders?.length && <p className="py-8 text-center text-sm text-muted-foreground">
      {tab === 'orders' ? 'Chưa có đơn hàng qua API.' : 'Chưa có giao dịch ví.'}
    </p>}
    {(page > 1 || data.hasMore) && <div className="flex justify-end border-t border-border pt-3">
      <Pager page={page} more={data.hasMore} onPage={setPage}/>
    </div>}
  </>;
}

const fields = 'divide-y divide-border text-sm [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&>div]:py-3 [&_dt]:shrink-0 [&_dt]:text-muted-foreground [&_dd]:min-w-0 [&_dd]:break-words [&_dd]:text-right [&_dd]:font-medium';

export function PartnerDetails({ botId, id, initialTab, onClose }: {
  botId: string; id: number; initialTab: Tab; onClose: () => void;
}) {
  const [selection, setSelection] = useState<Adjustment | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState('');
  const { data: partner, isFetching, error, refetch } = useQuery({
    queryKey: ['partner-api', botId, id],
    queryFn: () => apiFetch<PartnerDetail>(`/admin/partner-api/${id}?bot_id=${botId}`),
    retry: false, refetchOnMount: 'always',
  });
  const telegram = partner?.telegram;
  const token = partner?.tokens[0];
  const expired = token?.expiresAt && Date.parse(token.expiresAt) <= Date.now();
  const row: Row | undefined = partner && {
    ...partner, telegramId: telegram?.id ?? null, fullName: telegram?.fullName ?? null, username: telegram?.username ?? null,
    status: !partner.isActive ? 'disabled' : telegram?.adminBlocked ? 'blocked' : !partner.botActive ? 'paused'
      : !token || expired ? 'no_key' : 'active',
  };
  const disabled = !partner?.isActive || telegram?.adminBlocked || isFetching || !!error;
  function openWallet(direction: Adjustment['direction']) {
    if (!row || disabled) return;
    setNotice('');
    setSelection({ partner: { ...row, name: displayName(row) }, direction, botId });
  }
  return <Dialog open onOpenChange={open => { if (!open && !selection && !action) onClose(); }}>
    <DialogContent className="top-0 right-0 left-auto flex h-dvh max-w-full translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 sm:max-w-[510px]">
      <DialogHeader className="border-b border-border px-5 py-4 pr-12 text-left">
        <DialogTitle className="text-base">Chi tiết đối tác</DialogTitle>
        <DialogDescription className="sr-only">Thông tin và quản lý ví đối tác #{id}</DialogDescription>
      </DialogHeader>
      <div className="thin-scroll min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
        {error ? <p role="alert" className="text-sm text-destructive">{error.message} <button className="cursor-pointer underline" onClick={() => void refetch()}>Thử lại</button></p>
          : !partner || !row ? <p role="status" className="text-sm text-muted-foreground">Đang tải thông tin đối tác…</p> : <>
          <div className="flex items-center justify-between gap-2"><Identity row={row} /><StatusBadge status={row.status} /></div>
          <section className="space-y-3 rounded-xl border border-primary-500/15 bg-primary-50 p-4 dark:bg-primary-500/10">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-medium text-primary-700 dark:text-primary-300"><Wallet className="size-4" />Số dư khả dụng</p>
              <p className="mt-1 break-words text-2xl font-semibold tabular-nums">{money(partner.walletBalanceVnd)}</p>
              <p className="mt-1 text-xs text-muted-foreground">{partner.sharedWallet ? 'Ví chung với Telegram' : 'Ví riêng của đối tác'}</p>
              {partner.sharedWallet && BigInt(partner.legacyBalanceVnd) !== 0n && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                Ví cũ chưa gộp · {money(partner.legacyBalanceVnd)}
              </p>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="toolbarPrimary" onClick={() => openWallet('CREDIT')} disabled={disabled}><Plus /> Cộng tiền</Button>
              <Button variant="toolbarSecondary" onClick={() => openWallet('DEBIT')} disabled={disabled || BigInt(partner.walletBalanceVnd) <= 0n}>
                <Minus className="text-destructive" /> Trừ tiền
              </Button>
            </div>
            {(!partner.isActive || telegram?.adminBlocked) && <p className="text-xs text-muted-foreground">
              {telegram?.adminBlocked ? 'Tài khoản Telegram đang bị chặn.' : 'Bật lại API để điều chỉnh ví.'}
            </p>}
          </section>
          {notice && <p role="status" className="flex items-start gap-2 text-sm text-primary-700 dark:text-primary-300">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" /><span className="min-w-0 break-words">{notice}</span>
          </p>}
          <Tabs defaultValue={initialTab} className="gap-3">
            <TabsList variant="line" className="w-full gap-0 border-b border-border px-0">
              {Object.entries({ overview: 'Tổng quan', orders: 'Đơn hàng', transactions: 'Giao dịch', api: 'API' }).map(([value, label]) =>
                <TabsTrigger key={value} value={value} className="min-w-0 px-1 data-[state=active]:text-primary-600 dark:data-[state=active]:text-primary-300 after:bg-primary-500">{label}</TabsTrigger>)}
            </TabsList>
            <TabsContent value="overview">
              <dl className={fields}>
                <div><dt>Mã đối tác</dt><dd>#{partner.id}</dd></div>
                <div><dt>Telegram ID</dt><dd>{telegram?.id ?? 'Không liên kết'}</dd></div>
                {telegram && <div><dt>Tên người dùng</dt><dd>{telegram.username ? '@' + telegram.username : 'Chưa đặt'}</dd></div>}
                <div><dt>Ngày tham gia</dt><dd>{dateTime(partner.createdAt)}</dd></div>
                <div><dt>Tổng đơn API</dt><dd>{partner.orderCount.toLocaleString('vi-VN')}</dd></div>
                <div><dt>Tổng chi tiêu API</dt><dd>{money(partner.spentVnd)}</dd></div>
                <div><dt>Lần cuối dùng API</dt><dd><Activity value={partner.lastUsedAt} /></dd></div>
              </dl>
            </TabsContent>
            <TabsContent value="orders"><PartnerHistory botId={botId} id={id} tab="orders" /></TabsContent>
            <TabsContent value="transactions"><PartnerHistory botId={botId} id={id} tab="transactions" /></TabsContent>
            <TabsContent value="api">
              <dl className={fields}>
                <div><dt>API key</dt><dd>{token ? <code className="text-xs">{token.tokenPrefix}••••</code> : 'Chưa có key'}</dd></div>
                {token && <>
                  <div><dt>Ngày cấp</dt><dd>{dateTime(token.createdAt)}</dd></div>
                  <div><dt>Hết hạn</dt><dd>{token.expiresAt ? dateTime(token.expiresAt) : 'Không thời hạn'}</dd></div>
                  <div><dt>Lần cuối dùng key</dt><dd>{token.lastUsedAt ? dateTime(token.lastUsedAt) : 'Chưa sử dụng'}</dd></div>
                </>}
              </dl>
              {partner.sharedWallet && <p className="my-3 text-xs leading-relaxed text-muted-foreground">Đối tác có thể lấy key trong chat riêng bằng nút API trên bot Telegram.</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="toolbarSecondary" disabled={disabled} onClick={() => setAction({ row, kind: 'key' })}><ActionLabel row={row} kind="key" /></Button>
                <Button variant="toolbarSecondary" className={row.isActive ? 'text-destructive' : ''} disabled={isFetching} onClick={() => setAction({ row, kind: 'access' })}><ActionLabel row={row} kind="access" /></Button>
              </div>
            </TabsContent>
          </Tabs>
        </>}
      </div>
      {selection && <WalletDialog selection={selection} onClose={() => setSelection(null)}
        onSuccess={message => { setSelection(null); setNotice(message); }} />}
      {action && <ConfirmAction botId={botId} action={action} onClose={() => setAction(null)} />}
    </DialogContent>
  </Dialog>;
}
