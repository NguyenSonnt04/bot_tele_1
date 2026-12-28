import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Hash, Plus, Radio, RefreshCw, Send, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NoticeBanner } from '../components/ui';
import { botInput } from '../components/bot-control-styles';
import { Switch } from '../components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';

const topics = [
  ['newOrders', 'Đơn hàng mới', 'Ngay khi tạo đơn, kể cả đơn đang chờ thanh toán.'],
  ['financialAlerts', 'Cảnh báo tài chính', 'Chỉ báo số lượng P0 và P1. Bật cho nhóm quản trị tin cậy.'],
  ['deposits', 'Nạp tiền thành công', 'Gồm số tiền nạp và số dư ví của khách trước và sau khi nạp.'],
  ['orders', 'Đơn hàng và vận hành', 'Khi bot giao hàng xong hoặc có giao dịch cần kiểm tra.'],
  ['forms', 'Khách hoàn tất biểu mẫu', 'Khi khách gửi thông tin nhận hàng.'],
  ['includeFormAnswer', 'Kèm câu trả lời của khách', 'Chỉ bật cho nơi nhận tin cậy. Mọi người trong nhóm sẽ thấy nội dung khách gửi.'],
  ['restocks', 'Báo hàng về', 'Khi shop nhập thêm hàng vào kho.'],
] as const;
type Flags = Record<typeof topics[number][0], boolean>;
interface Recipient extends Flags { id: string; chatId: string; threadId: number; threadName: string | null; title: string; chatType: string; testedAt: string | null }
interface GroupThreads { chatId: string; isForum: boolean; threads: { threadId: number; name: string | null }[] }

function threadLabel(id: number, name: string | null) {
  return name ? name + ' (#' + id + ')' : 'Chủ đề #' + id;
}

function ThreadPicker({ group, value, onChange, refresh, loading, error, disabled, base, queryKey }: {
  group?: GroupThreads; value: number; onChange: (id: number) => void; refresh: () => void; loading: boolean; error?: string; disabled: boolean;
  base: string; queryKey: string[];
}) {
  const label = useId();
  const client = useQueryClient();
  const [link, setLink] = useState('');
  const addLink = useMutation({
    mutationFn: () => apiFetch<GroupThreads['threads'][number]>(base + '/threads/import', {
      method: 'POST', body: JSON.stringify({ address: group?.chatId, link: link.trim() }),
    }),
  });
  function importLink() {
    if (!link.trim() || addLink.isPending) return;
    addLink.mutate(undefined, { onSuccess: thread => {
      client.setQueryData<GroupThreads>(queryKey, old => {
        if (!old || !thread.threadId || old.threads.some(t => t.threadId === thread.threadId)) return old;
        return { ...old, threads: [...old.threads, thread].sort((a, b) => a.threadId - b.threadId) };
      });
      setLink('');
      onChange(thread.threadId);
    } });
  }
  if (error) return <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">{error}<Button type="button" size="toolbar" variant="toolbarSecondary" onClick={refresh}>Thử lại</Button></div>;
  if (!group) return loading && <p role="status" className="text-xs text-muted-foreground">Đang kiểm tra nơi nhận…</p>;
  if (!group.isForum) return null;
  return <div className="grid gap-2">
    <label htmlFor={label} className="text-xs font-semibold">Chủ đề nhận thông báo</label>
    <div className="flex flex-wrap items-center gap-2">
      <Select value={String(value)} onValueChange={id => { addLink.reset(); onChange(Number(id)); }} disabled={disabled || loading || addLink.isPending}>
        <SelectTrigger size="sm" id={label} className="sm:w-80"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="0">Chủ đề chung (General)</SelectItem>
          {group.threads.map(t => <SelectItem key={t.threadId} value={String(t.threadId)}>{threadLabel(t.threadId, t.name)}</SelectItem>)}
          <SelectItem value="-1">Dán liên kết chủ đề…</SelectItem>
        </SelectContent>
      </Select>
      <Button type="button" size="toolbar" variant="toolbarSecondary" disabled={disabled || loading} onClick={refresh}><RefreshCw />Tải lại chủ đề</Button>
    </div>
    {value === -1 ? <div className="grid gap-2">
      <label className="grid gap-1.5 text-xs font-semibold">Liên kết chủ đề
        <Input className={botInput} autoFocus value={link} maxLength={500} placeholder="https://t.me/…" disabled={addLink.isPending}
          onChange={e => { setLink(e.target.value); addLink.reset(); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); importLink(); } }} />
      </label>
      <Button className="w-fit" type="button" size="toolbar" variant="toolbarSecondary" disabled={!link.trim() || addLink.isPending} onClick={importLink}>
        {addLink.isPending ? 'Đang kiểm tra…' : 'Dùng chủ đề này'}
      </Button>
      {addLink.error && <p role="alert" className="text-sm text-destructive">{addLink.error.message}</p>}
    </div> : <p className="text-xs text-muted-foreground">
      {group.threads.length ? 'Danh sách gồm các chủ đề bot đã ghi nhận.' : 'Bot chưa ghi nhận chủ đề nào ngoài General.'}
      {' '}Chọn “Dán liên kết chủ đề…” hoặc gửi <code>/chat_id</code> trong chủ đề rồi tải lại.
    </p>}
  </div>;
}

function topicChange(key: keyof Flags, value: boolean): Partial<Flags> {
  return key === 'forms' && !value ? { forms: false, includeFormAnswer: false } : { [key]: value };
}

function TopicSwitches({ flags, disabled, onChange }: { flags: Flags; disabled: boolean; onChange: (key: keyof Flags, value: boolean) => void }) {
  return <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{topics.map(([key, label, hint]) =>
    <label key={key} className="flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded-lg border border-border px-3 py-3">
      <span className="text-xs font-semibold">{label}<span className="mt-1 block text-xs font-normal leading-relaxed text-muted-foreground">{hint}</span></span>
      <Switch checked={flags[key] && (key !== 'includeFormAnswer' || flags.forms)} disabled={disabled || (key === 'includeFormAnswer' && !flags.forms)} onCheckedChange={value => onChange(key, value)} aria-label={label} />
    </label>)}</div>;
}

export function TelegramRecipients({ botId }: { botId: string }) {
  const client = useQueryClient();
  const base = '/admin/bots/' + botId + '/recipients';
  const key = ['shop-recipients', botId];
  const rows = useQuery({ queryKey: key, queryFn: () => apiFetch<Recipient[]>(base) });
  const [adding, setAdding] = useState(false);
  const [address, setAddress] = useState('');
  const [editing, setEditing] = useState<Recipient | null>(null);
  const [threadId, setThreadId] = useState(0);
  const inputAddress = editing?.chatId || (adding ? address.trim() : '');
  const [lookup, setLookup] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setLookup(inputAddress), 450);
    return () => window.clearTimeout(timer);
  }, [inputAddress]);
  const ready = !!inputAddress && inputAddress === lookup;
  const group = useQuery({
    queryKey: ['telegram-threads', botId, inputAddress],
    queryFn: () => apiFetch<GroupThreads>(base + '/threads', { method: 'POST', body: JSON.stringify({ address: inputAddress }) }),
    enabled: ready, retry: false,
  });
  const defaults = { financialAlerts: false, newOrders: false, deposits: false, orders: true, forms: true, includeFormAnswer: false, restocks: false };
  const [flags, setFlags] = useState<Flags>(defaults);
  const [confirm, setConfirm] = useState('');
  const [feedback, setFeedback] = useState('');
  const action = useMutation({
    mutationFn: (req: { method: string; path?: string; body?: object; success: string }) =>
      apiFetch(base + (req.path || ''), { method: req.method, body: req.body && JSON.stringify(req.body) }),
    onMutate: () => setFeedback(''),
    onSuccess: async (_, req) => {
      if (!req.path) { setAddress(''); setFlags(defaults); setAdding(false); }
      if (req.path?.endsWith('/thread')) setEditing(null);
      setConfirm(''); setFeedback(req.success);
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const busy = action.isPending;
  const canSave = ready && !!group.data && threadId >= 0 && !group.isError && !group.isFetching && !busy;
  const picker = <ThreadPicker key={inputAddress + ':' + (editing?.id ?? 'new')} group={ready ? group.data : undefined} value={threadId} onChange={setThreadId}
    base={base} queryKey={['telegram-threads', botId, inputAddress]}
    refresh={() => group.refetch()} loading={group.isFetching} error={ready ? group.error?.message : undefined} disabled={busy} />;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Send className="size-4 text-primary-600 dark:text-primary-300" />Nơi nhận thông báo Telegram</h2>
      <div className="flex flex-wrap gap-2">
        <Button size="toolbar" variant="toolbarPrimary" disabled={adding || busy} onClick={() => { setEditing(null); setAddress(''); setFlags(defaults); setThreadId(0); setAdding(true); action.reset(); setFeedback(''); }}><Plus />Thêm nơi nhận</Button>
        <Button size="toolbar" variant="toolbarSecondary" disabled={rows.isFetching || busy} onClick={() => rows.refetch()}><RefreshCw />Tải lại danh sách</Button>
      </div>
    </div>
    <div className="space-y-1 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
      <p>Với nhóm, thêm bot vào nhóm rồi nhập Chat ID, @username hoặc link t.me công khai. Với chat cá nhân, mở bot, bấm Start rồi nhập User ID.</p>
      <p>Với nhóm có nhiều chủ đề, bạn có thể thêm cùng một nhóm nhiều lần để chọn chủ đề riêng cho từng loại thông báo.</p>
    </div>
    {adding && <form className="space-y-4 rounded-xl border border-border p-4" onSubmit={e => { e.preventDefault(); if (canSave) action.mutate({ method: 'POST', body: { address: group.data!.chatId, threadId, ...flags }, success: 'Đã xác thực và thêm nơi nhận.' }); }}>
      <label className="grid gap-1.5 text-xs font-semibold">Địa chỉ Telegram
        <Input className={botInput} autoFocus required value={address} disabled={busy} onChange={e => {
          if (address.trim() && e.target.value.trim() !== address.trim()) setFlags(defaults);
          setAddress(e.target.value);
          setThreadId(0);
        }} placeholder="Chat ID, @username hoặc link t.me" />
      </label>
      {picker}
      <TopicSwitches flags={flags} disabled={busy} onChange={(key, value) => setFlags(old => ({ ...old, ...topicChange(key, value) }))} />
      <div className="flex gap-2"><Button size="toolbar" variant="toolbarPrimary" disabled={!canSave}>{busy ? 'Đang xử lý…' : 'Xác thực và lưu'}</Button>
        <Button type="button" size="toolbar" variant="toolbarSecondary" disabled={busy} onClick={() => setAdding(false)}>Hủy</Button></div>
    </form>}
    {action.error && <p role="alert" className="text-sm text-destructive">{action.error.message}</p>}
    {feedback && <NoticeBanner tone="success" message={feedback} onClose={() => setFeedback('')} />}
    {rows.error && <p role="alert" className="text-sm text-destructive">{rows.error.message}</p>}
    {rows.isPending && <p role="status" className="text-sm">Đang tải nơi nhận…</p>}
    {rows.data?.length === 0 && <p className="text-sm text-muted-foreground">Chưa có nơi nhận thông báo cho bot này.</p>}
    {rows.data?.map(row => {
      const path = '/' + row.id;
      return <section key={row.id} aria-label={row.title} className="space-y-4 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0"><h3 className="break-words text-sm font-semibold">{row.title}{row.threadId > 0 && ' · ' + threadLabel(row.threadId, row.threadName)}</h3><p className="text-xs text-muted-foreground">{row.chatType === 'private' ? 'Cá nhân' : 'Nhóm'} · {row.chatId}{row.testedAt && ' · Đã gửi thử ' + new Date(row.testedAt).toLocaleString('vi-VN')}</p></div>
          <div className="flex flex-wrap gap-2">
            {row.chatType === 'supergroup' && <Button size="toolbar" variant="toolbarSecondary" disabled={busy || adding} onClick={() => { setEditing(row); setThreadId(row.threadId); action.reset(); setFeedback(''); }}><Hash />Chọn chủ đề</Button>}
            <Button size="toolbar" variant="toolbarSecondary" disabled={busy} onClick={() => action.mutate({ path: path + '/check', method: 'POST', success: 'Đã xác thực ' + row.title + '.' })}><Radio />Kiểm tra lại</Button>
            <Button size="toolbar" variant="toolbarSecondary" disabled={busy} onClick={() => action.mutate({ path: path + '/test', method: 'POST', success: 'Đã gửi tin nhắn thử đến ' + row.title + '.' })}><Send />Gửi thử</Button>
            <Button size="toolbar" variant="toolbarSecondary" className="text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10" disabled={busy} onClick={() => confirm === String(row.id) ? action.mutate({ path, method: 'DELETE', success: 'Đã xóa nơi nhận.' }) : setConfirm(String(row.id))}><Trash2 />{confirm === String(row.id) ? 'Xác nhận xóa' : 'Xóa'}</Button>
            {confirm === String(row.id) && <Button size="toolbar" variant="toolbarSecondary" onClick={() => setConfirm('')}>Hủy</Button>}
          </div>
        </div>
        {editing?.id === row.id && <div className="space-y-3 border-y border-border py-4">
          {picker}
          {row.includeFormAnswer && <p className="text-sm text-muted-foreground">
            Đổi chủ đề sẽ tắt gửi câu trả lời của khách. Chỉ bật lại sau khi kiểm tra ai có thể xem chủ đề mới.
          </p>}
          {ready && group.data && !group.data.isForum && <p className="text-sm text-muted-foreground">Nhóm này chưa bật chủ đề.</p>}
          <div className="flex gap-2">
            <Button size="toolbar" variant="toolbarPrimary" disabled={!canSave || !group.data?.isForum || threadId === row.threadId} onClick={() => action.mutate({ method: 'PATCH', path: path + '/thread', body: { threadId }, success: row.includeFormAnswer
              ? 'Đã đổi chủ đề và tắt gửi câu trả lời của khách. Bạn có thể bật lại cho chủ đề mới nếu cần.'
              : 'Đã đổi chủ đề nhận thông báo.' })}>Lưu chủ đề</Button>
            <Button size="toolbar" variant="toolbarSecondary" disabled={busy} onClick={() => setEditing(null)}>Hủy</Button>
          </div>
        </div>}
        <TopicSwitches flags={row} disabled={busy} onChange={(topic, value) => action.mutate({ method: 'PATCH', path, body: topicChange(topic, value), success: 'Đã cập nhật thông báo cho ' + row.title + '.' })} />
      </section>;
    })}
  </div>;
}
