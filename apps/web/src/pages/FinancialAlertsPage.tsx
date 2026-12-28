import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { PageHeader, SurfaceCard } from '../components/ui';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { apiFetch } from '../lib/api';

const stateNames = { OPEN: 'Cần kiểm tra', INVESTIGATING: 'Đang xử lý', REVIEWED: 'Đã đối chiếu' };
const tones = {
  P0: 'text-red-700 dark:text-red-300', P1: 'text-orange-700 dark:text-orange-300', P2: 'text-yellow-700 dark:text-yellow-300',
};
type Event = { version: string; at: string; actor: string; state: keyof typeof stateNames; caseRef: string };
type History = { key: string; events: Event[] };
type Finding = History & { ref: string; code: string; cause: string; remedy: string; amount: string | null; at: string; severity: keyof typeof tones };
type Report = { botId: string; checkedAt: string; checks: number; items: Finding[]; archived: History[] };
const time = (at: string) => new Date(at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const targets: Record<string,string> = { U:'Ví khách',P:'Ví đối tác',PDT:'Sản phẩm',O:'Đơn',T:'Biên lai',D:'Yêu cầu nạp',A:'Nhật ký',J:'Tác vụ',C:'Kênh',L:'Bút toán' };
function reference(ref: string) {
  const prefix = ref.replace(/\d/g, '');
  return (targets[prefix] ?? prefix) + ' #' + ref.slice(prefix.length);
}
function Events({ events }: { events: Event[] }) {
  return <ol className="space-y-1 text-xs text-muted-foreground">{events.map(e =>
    <li key={e.version}>{time(e.at)} · Admin #{e.actor} · {stateNames[e.state]} · {e.caseRef}</li>)}</ol>;
}

function AlertRow({ item, botId, path }: { item: Finding; botId: string; path: string }) {
  const [open,setOpen] = useState(false);
  const [state,setState] = useState('INVESTIGATING');
  const [caseRef,setCaseRef] = useState('');
  const qc = useQueryClient();
  const last = item.events[0];
  const update = useMutation({
    retry: false, mutationFn: () => apiFetch(path, {method:'POST',body:JSON.stringify({
      key:item.key, version:last?.version ?? '0', state, caseRef:caseRef.trim(),
    })}),
    onSuccess: async () => {
      setCaseRef('');
      await qc.invalidateQueries({queryKey:['financial-alerts',botId]});
    },
  });
  return <li className="py-3">
    <div className="flex items-start gap-3">
      <span className={'pt-1 text-sm font-bold '+tones[item.severity]}>{item.severity}</span>
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="text-sm font-semibold">{item.cause}</h3>
        <p className="text-xs text-muted-foreground wrap-anywhere">{reference(item.ref)} · {time(item.at)} · {item.code}</p>
        <p className="text-xs">{stateNames[last?.state ?? 'OPEN']}{last && ' · Admin #'+last.actor}</p>
        {item.amount !== null && <p className="text-sm font-medium tabular-nums sm:hidden">{BigInt(item.amount).toLocaleString('vi-VN')} đ</p>}
      </div>
      <span className="hidden text-sm font-semibold tabular-nums sm:block">{item.amount === null ? '—' : BigInt(item.amount).toLocaleString('vi-VN')+' đ'}</span>
      <Button variant="ghost" size="icon-sm" aria-label={'Xử lý '+item.key} aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDown className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </Button>
    </div>
    {open && <div className="mt-3 space-y-3 rounded-lg bg-muted/40 p-3 text-sm">
      <p>{item.remedy}</p>
      <Events events={item.events} />
      <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); if (!update.isPending) update.mutate(); }}>
        <Select value={state} onValueChange={setState} disabled={update.isPending}>
          <SelectTrigger aria-label="Trạng thái xử lý"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(stateNames).map(([k,v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
        </Select>
        <Input required disabled={update.isPending} className="min-w-36 flex-1" value={caseRef} maxLength={80} minLength={3}
          aria-label="Mã hồ sơ" placeholder="Mã hồ sơ, không nhập bí mật" onChange={e => setCaseRef(e.target.value)} />
        <Button variant="toolbarPrimary" size="toolbar" disabled={update.isPending || !/^[a-zA-Z0-9._/-]{3,80}$/.test(caseRef.trim())}>Lưu xử lý</Button>
      </form>
      <p className="text-xs text-muted-foreground">Cảnh báo vẫn hiển thị khi dữ liệu còn bất thường.</p>
      {update.error && <p role="alert" className="text-destructive">{update.error.message}</p>}
    </div>}
  </li>;
}

export default function FinancialAlertsPage() {
  const [params] = useSearchParams();
  const botId = params.get('bot_id') ?? '';
  const [filter,setFilter] = useState('ALL');
  const path = '/admin/financial-alerts?bot_id='+encodeURIComponent(botId);
  const query = useQuery({queryKey:['financial-alerts',botId], enabled:!!botId, gcTime:0, staleTime:0,
    retry:false, queryFn:({signal}) => apiFetch<Report>(path,{signal}), refetchInterval:60000});
  const data = query.data;
  const items = data?.items.filter(i => filter === 'ALL' || i.severity === filter) ?? [];
  return <div className="space-y-4">
    <PageHeader title="Cảnh báo hệ thống" actions={<Button variant="toolbarSecondary" size="toolbar"
      disabled={!botId || query.isFetching} onClick={() => void query.refetch()}>
      <RefreshCw className={query.isFetching ? 'animate-spin' : ''}/>Kiểm tra lại</Button>} />
    {!botId ? <p>Chọn bot để kiểm tra.</p> : query.isError || data && data.botId !== botId ?
      <p role="alert" className="text-destructive">{query.error?.message || 'Không xác minh được bot.'}</p> :
      !data ? <p role="status">Đang đối chiếu…</p> : <SurfaceCard>
        <div className="space-y-3 p-4 sm:p-5">
          <p className="text-xs text-muted-foreground">Bot #{botId} · {data.checks} kiểm tra · {time(data.checkedAt)} (UTC+7)</p>
          {!data.items.length ? <p role="status" className="font-semibold text-emerald-700 dark:text-emerald-300">OK · Các kiểm tra đã chạy chưa phát hiện bất thường.</p> : <>
            <div className="flex flex-wrap gap-2">{['ALL','P0','P1','P2'].map(level =>
              <Button key={level} variant={filter===level ? 'toolbarPrimary':'toolbarSecondary'} size="toolbar"
                aria-pressed={filter===level} onClick={() => setFilter(level)}>{level==='ALL'?'Tất cả':level}
                {' · '}{data.items.filter(i => level==='ALL'||i.severity===level).length}</Button>)}</div>
            <ul className="divide-y divide-border">{items.map(item =>
              <AlertRow key={botId+item.key} botId={botId} item={item} path={path} />)}</ul>
            {!items.length && <p>Không có cảnh báo trong mức này.</p>}
          </>}
          {!!data.archived.length && <details className="border-t pt-3 text-sm"><summary className="cursor-pointer font-semibold">
            Lịch sử cảnh báo không còn phát hiện ({data.archived.length})</summary>
            {data.archived.map(row => <div key={row.key} className="mt-3 wrap-anywhere">{row.key}<Events events={row.events} /></div>)}
          </details>}
        </div>
      </SurfaceCard>}
  </div>;
}
