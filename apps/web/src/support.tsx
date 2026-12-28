import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, Plus, RefreshCw, Search, Send, UserRound } from 'lucide-react';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select';
import './index.css';

const app = (window as Window & { Telegram?: { WebApp?: {
  initData: string; ready(): void; expand(): void;
} } }).Telegram?.WebApp;
const params = new URLSearchParams(location.search);
const bot = params.get('bot');
const english = params.get('lang') === 'en';
const tr = (vi: string, en: string) => english ? en : vi;
const locale = english ? 'en-GB' : 'vi-VN';
document.documentElement.lang = english ? 'en' : 'vi';
document.title = tr('Hỗ trợ', 'Support');
const labels = english ? { NEED_REPLY: 'Open', WAITING_CUSTOMER: 'New reply', CLOSED: 'Closed' } : { NEED_REPLY: 'Đang mở', WAITING_CUSTOMER: 'Tin mới', CLOSED: 'Đã đóng' };
const filters = ['ALL', 'WAITING_CUSTOMER', 'NEED_REPLY', 'CLOSED'] as const;
type Ticket = {
  id: string; subject: string; status: keyof typeof labels; order: { orderCode: string };
};
type List = {
  name: string;
  tickets: (Ticket & { preview: string; updatedAt: string })[];
  orders: { id: string; orderCode: string; product: { name: string } }[];
};
type Detail = Ticket & {
  messages: { senderType: 'ADMIN' | 'CUSTOMER'; content: string; createdAt: string }[];
};

async function request<T>(path: string, data = {}): Promise<T> {
  if (!app?.initData || !bot || !/^\d+$/.test(bot))
    throw new Error(tr('Hãy mở mục Báo lỗi & Bảo hành trong cuộc trò chuyện với bot Telegram.', 'Open Report & Warranty in your Telegram chat with the bot.'));
  const response = await fetch('/api/support/' + bot + '/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, initData: app.initData }),
  }).catch(() => null);
  if (!response || response.status >= 500) throw new Error(tr('Không thể kết nối. Vui lòng thử lại.', 'Unable to connect. Please try again.'));
  const result = await response.json();
  if (!response.ok) {
    if (!english) throw new Error(result.message || 'Không thể xử lý yêu cầu.');
    if (response.status === 401) throw new Error('Reopen the support center from Telegram.');
    if (response.status === 404) throw new Error('The ticket or order could not be found.');
    if (path.endsWith('/reply')) throw new Error('This ticket is closed or unavailable.');
    throw new Error('Check the details and try again.');
  }
  return result;
}

const primary = 'h-11 rounded-full bg-[#3657f5] text-white font-semibold hover:bg-blue-700';
const code = (id: string) => 'TKT-' + id.padStart(6, '0');

function Support() {
  const [list, setList] = useState<List>();
  const [detail, setDetail] = useState<Detail>();
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<typeof filters[number]>('ALL');
  const [search, setSearch] = useState('');
  const [orderId, setOrderId] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : tr('Vui lòng thử lại.', 'Please try again.')); }
    finally { setBusy(false); }
  }

  async function refresh() {
    if (detail) setDetail(await request<Detail>(detail.id + '/messages'));
    else setList(await request<List>('list'));
  }

  useEffect(() => {
    app?.ready();
    app?.expand();
    void run(refresh);
  }, []);

  function back() {
    setDetail(undefined);
    setCreating(false);
    setMessage('');
    setSubject('');
    setOrderId('');
    void run(async () => setList(await request<List>('list')));
  }

  async function send() {
    const { id } = detail
      ? await request<{ id: string }>(detail.id + '/reply', { message })
      : await request<{ id: string }>('create', { orderId, subject, message });
    setMessage('');
    setSubject('');
    setOrderId('');
    setCreating(false);
    setSearch('');
    setFilter('ALL');
    setDetail(await request<Detail>(id + '/messages'));
  }

  const tickets = list?.tickets ?? [];
  const visible = tickets.filter(t =>
    (filter === 'ALL' || t.status === filter) &&
    [code(t.id), t.subject, t.preview, t.order.orderCode].join(' ').toLowerCase().includes(search.trim().toLowerCase())
  );
  const home = !creating && !detail;

  return <main className="mx-auto max-w-xl px-4 py-5 text-sm [overflow-wrap:anywhere]">
    <header className="mb-4 flex items-center gap-2">
      {!home && <Button variant="ghost" size="icon" aria-label={tr('Quay lại', 'Back')} disabled={busy} onClick={back}><ArrowLeft /></Button>}
      <div className="min-w-0 flex-1">
        <h1 className="text-[26px] font-bold leading-tight tracking-tight">{creating ? tr('Tạo yêu cầu', 'New ticket') : detail ? code(detail.id) : tr('Hỗ trợ', 'Support')}</h1>
        <p className="truncate text-slate-500 dark:text-slate-300">{list?.name}</p>
      </div>
      {!creating && <Button variant="ghost" size="icon" aria-label={tr('Làm mới', 'Refresh')} disabled={busy} onClick={() => run(refresh)}>
        <RefreshCw className={busy ? 'motion-safe:animate-spin' : 'text-slate-500'} />
      </Button>}
      {home && <Button className={primary} disabled={!list || busy} onClick={() => { setCreating(true); setError(''); }}>
        <Plus className="size-5" /> {tr('Tạo mới', 'New ticket')}
      </Button>}
    </header>
    {home && list && <>
      <div className="relative">
        <Search className="absolute left-3.5 top-3 size-[19px] text-slate-500" />
        <Input type="search" aria-label={tr('Tìm yêu cầu hỗ trợ', 'Search tickets')} placeholder={tr('Tìm yêu cầu hỗ trợ', 'Search tickets')} value={search}
          onChange={e => setSearch(e.target.value)} className="h-11 rounded-full border-0 bg-[#edf0f4] pl-10 shadow-none" />
      </div>
      <nav className="mt-2 flex justify-between gap-2 overflow-x-auto border-b border-border">
        {filters.map(f => <Button key={f} variant="ghost" aria-pressed={filter === f}
          onClick={() => setFilter(f)}
          className="h-11 rounded-none border-b-2 border-transparent px-0 text-[13px] text-slate-500 aria-pressed:border-blue-600 aria-pressed:text-blue-600 dark:text-slate-300 dark:aria-pressed:text-blue-400">
          {f === 'ALL' ? tr('Tất cả', 'All') : labels[f] + ' ' + tickets.filter(t => t.status === f).length}
        </Button>)}
      </nav>
      {visible.map(t => <Button key={t.id} variant="ghost" disabled={busy}
        onClick={() => run(async () => setDetail(await request<Detail>(t.id + '/messages')))}
        className="h-auto w-full justify-start gap-2.5 rounded-none border-b border-border px-0 py-4 text-left font-normal last:border-0">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-600"><UserRound className="size-[22px]" /></span>
        <span className="min-w-0 flex-1 space-y-1 text-slate-500 dark:text-slate-300">
          <span className="flex items-center gap-2">
            <strong className="flex-1 truncate text-base font-semibold text-foreground">{t.subject}</strong>
            <span className="text-xs">{new Date(t.updatedAt).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })}</span>
          </span>
          <span className="block truncate">{t.preview}</span>
          <span className="block text-xs">{code(t.id)} · <span className={t.status === 'WAITING_CUSTOMER' ? 'font-bold text-blue-600' : ''}>{labels[t.status]}</span></span>
        </span>
      </Button>)}
      {!visible.length && <p className="py-12 text-center text-muted-foreground">{tickets.length ? tr('Không có yêu cầu phù hợp.', 'No matching tickets.') : tr('Bạn chưa có yêu cầu hỗ trợ.', 'You have no support tickets yet.')}</p>}
    </>}
    {detail && <section className="space-y-3">
      <h2 className="text-lg font-semibold">{detail.subject}</h2>
      <p className="border-b border-border pb-3 text-muted-foreground">{tr('Đơn', 'Order')} {detail.order.orderCode} · {labels[detail.status]}</p>
      {detail.messages.map((m, i) => <article key={i} className={'w-fit max-w-[88%] rounded-2xl px-4 py-2.5 ' +
        (m.senderType === 'CUSTOMER' ? 'ml-auto bg-blue-600 text-white' : 'bg-muted')}>
        <p className="whitespace-pre-wrap">{m.content}</p>
        <small className="mt-1 block opacity-80">{m.senderType === 'CUSTOMER' ? tr('Bạn', 'You') : 'Shop'} · {new Date(m.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}</small>
      </article>)}
    </section>}
    {creating && !list?.orders.length ? <p>{tr('Bạn chưa có đơn hàng để gửi yêu cầu bảo hành.', 'You have no orders to request warranty service for.')}</p>
      : !home && detail?.status !== 'CLOSED' && <form className="mt-5 space-y-4" onSubmit={e => { e.preventDefault(); void run(send); }}>
        {creating && <>
          <Select value={orderId} onValueChange={setOrderId} disabled={busy}>
            <SelectTrigger aria-label={tr('Đơn hàng', 'Order')}><SelectValue placeholder={tr('Chọn đơn hàng', 'Select an order')} /></SelectTrigger>
            <SelectContent>
              {list?.orders.map(o => <SelectItem key={o.id} value={o.id}>{o.orderCode} · {o.product.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input aria-label={tr('Tiêu đề', 'Subject')} placeholder={tr('Tiêu đề', 'Subject')} maxLength={120} value={subject} disabled={busy} onChange={e => setSubject(e.target.value)} />
        </>}
        <Textarea aria-label={tr('Nội dung', 'Message')} placeholder={creating ? tr('Mô tả vấn đề bạn gặp phải', 'Describe the issue') : tr('Nhập phản hồi', 'Type your reply')} className="min-h-24"
          maxLength={3000} disabled={busy} value={message} onChange={e => setMessage(e.target.value)} />
        <Button className={primary + ' w-full'} disabled={busy || !message.trim() || (creating && (!orderId || !subject.trim()))}>
          <Send />{creating ? tr('Gửi yêu cầu', 'Submit ticket') : tr('Gửi phản hồi', 'Send reply')}
        </Button>
      </form>}
    {error && <p role="alert" className="mt-4 text-red-600">{error}</p>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<Support />);
