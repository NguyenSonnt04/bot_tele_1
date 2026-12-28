import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CircleCheck, Info, KeyRound, LoaderCircle, Pencil, PlugZap, ReceiptText, Save, ShieldCheck, Undo2, Wallet, X } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { botInput } from '../components/bot-control-styles';
import { QrTemplatePicker, type Template } from './QrTemplatePicker';
import { BinanceDepositReview } from './BinanceDepositReview';
import { Switch } from '../components/ui/switch';
import { PageHeader, SurfaceCard } from '../components/ui';
import { apiFetch } from '../lib/api';
import { domesticMethods, DomesticMethod } from './domestic-payment-methods';

type Section = 'general' | 'qr' | 'international';
const routeLabels = {
  UID: ['Binance ID', 'UID'], BSC: ['BEP20', 'BNB Smart Chain'],
  TRX: ['TRC20', 'TRON'], ETH: ['ERC20', 'Ethereum'],
};
type Route = { method: keyof typeof routeLabels; enabled: boolean; destination: string };
type Settings = {
  autoCreditPaused: boolean;
  vietQrEnabled: boolean;
  walletEnabled: boolean;
  binanceEnabled: boolean;
  binanceRoutes: Route[];
  binancePayId: string;
  binanceAccountName: string;
  invoiceMinutes: number;
  reserveStock: boolean;
  transferNote: string;
  usdtRateVnd: number | null;
  qrTemplate: Template;
};
type Data = {
  settings: Settings;
  binanceApiReady: boolean;
  binanceCanConfigure: boolean;
  channel: { provider: DomesticMethod; bankCode: string; accountNumber: string } | null;
};

const sections = {
  general: { title: 'Cấu hình thanh toán', subtitle: 'Chọn cách khách thanh toán và cách bot xử lý hóa đơn mới.' },
  qr: { title: 'Tùy chỉnh QR', subtitle: 'Chọn mẫu VietQR cho hóa đơn mới trên website.' },
  international: { title: 'Thanh toán quốc tế' },
};

const accent = 'text-primary-600 dark:text-primary-300';
const columns = 'grid min-w-0 divide-y divide-border @2xl:divide-x @2xl:divide-y-0';
const panel = 'min-w-0 p-4 sm:p-5 lg:p-6';
const hint = 'text-xs leading-relaxed text-muted-foreground';

const binanceLabel = 'grid min-w-0 gap-1.5 text-xs font-semibold';
const binancePanel = 'min-w-0 px-4 py-4 sm:px-5';

function Method({ icon, name, description, checked, onChange, children, compact = false }: {
  icon: ReactNode; name: string; description: string; checked: boolean;
  onChange?: (checked: boolean) => void; children?: ReactNode; compact?: boolean;
}) {
  return <div className="flex items-start gap-3">
    <div className={`grid shrink-0 place-items-center border border-border bg-background ${compact ? 'size-8 rounded-lg [&>img]:size-5' : 'size-10 rounded-xl'}`} aria-hidden="true">{icon}</div>
    <div className="min-w-0 flex-1">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold">{name}</span>
        <Switch checked={checked} onCheckedChange={onChange} disabled={!onChange} aria-label={name} />
      </div>
      <p className={compact ? 'mt-0.5 text-xs text-muted-foreground wrap-anywhere' : `mt-1 wrap-anywhere ${hint}`}>{description}</p>
      {children}
    </div>
  </div>;
}

function SettingsLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className={`inline-flex items-center gap-1 text-xs font-semibold underline-offset-4 hover:underline ${accent}`}>
    {children}<ArrowRight className="size-3.5" aria-hidden="true" />
  </Link>;
}

const binanceLogo = <img src="/logos/binance.svg" className="size-6" alt="" />;

function BinanceConnection({ botId, data }: { botId: string; data: Data }) {
  const qc = useQueryClient();
  const [replacing, setReplacing] = useState(false);
  const editing = !data.binanceApiReady || replacing;
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ error: boolean; message: string } | null>(null);
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const key = String(fields.get('key') ?? '').trim();
    const secret = String(fields.get('secret') ?? '').trim();
    if (editing && (!key || !secret)) {
      setResult({ error: true, message: 'Nhập đủ API Key và Secret Key để kết nối.' });
      return;
    }
    setPending(true);
    setResult(null);
    try {
      await apiFetch(`/admin/payments/binance/credentials?bot_id=${botId}`, {
        method: 'POST', body: JSON.stringify(key && secret ? { key, secret } : {}), cache: 'no-store',
      });
      qc.setQueryData<Data>(['payment-settings', botId], current => current && ({ ...current, binanceApiReady: true }));
      setReplacing(false);
      setResult({ error: false, message: key ? 'Đã kiểm tra quyền đọc và lưu khóa mới.' : 'Kết nối thành công. Khóa có quyền chỉ đọc.' });
    } catch (error) {
      setResult({ error: true, message: error instanceof Error ? error.message : 'Chưa kết nối được Binance.' });
    } finally {
      form.reset();
      setPending(false);
    }
  }
  return <section className="space-y-3 border-t border-border pt-3.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold"><KeyRound className="size-3.5 text-muted-foreground" aria-hidden="true" />Khóa Binance API</h2>
      <span className={`text-[11px] font-medium ${data.binanceApiReady ? accent : 'text-amber-700 dark:text-amber-300'}`}>
        {data.binanceApiReady ? 'Đã có khóa' : 'Chưa có khóa'}
      </span>
    </div>
    {data.binanceCanConfigure ? <form onSubmit={connect} autoComplete="off" className="space-y-3" onChange={() => setResult(null)}>
      {editing && <fieldset className="grid min-w-0 gap-3" disabled={pending}>
        <label className={binanceLabel}>API Key
          <Input className={botInput} name="key" type="password" autoComplete="new-password" required spellCheck={false} maxLength={256} placeholder="Nhập API Key" />
        </label>
        <label className={binanceLabel}>Secret Key
          <Input className={botInput} name="secret" type="password" autoComplete="new-password" required spellCheck={false} maxLength={256} placeholder="Nhập Secret Key" />
        </label>
        <p className="text-xs leading-[18px] text-muted-foreground">
          Dùng khóa HMAC chỉ đọc. Tắt quyền giao dịch, chuyển và rút tiền.
        </p>
      </fieldset>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending} aria-busy={pending} variant={editing ? 'toolbarPrimary' : 'toolbarSecondary'} size="toolbar">
          {pending ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <PlugZap aria-hidden="true" />}
          {pending ? 'Đang kiểm tra…' : editing ? 'Kiểm tra và lưu khóa' : 'Kiểm tra kết nối'}
        </Button>
        {data.binanceApiReady && <Button type="button" variant="toolbarSecondary" size="toolbar" disabled={pending} onClick={() => {
          setReplacing(!replacing);
          setResult(null);
        }}>
          {replacing ? <X aria-hidden="true" /> : <Pencil aria-hidden="true" />}
          {replacing ? 'Hủy đổi khóa' : 'Đổi khóa'}
        </Button>}
      </div>
      {result && <p role={result.error ? 'alert' : 'status'} className={result.error ? 'text-xs text-destructive' : `text-xs ${accent}`}>{result.message}</p>}
    </form> : <p className="text-xs text-muted-foreground">Chỉ chủ bot hoặc Super Admin có thể cấu hình khóa.</p>}
    <p className="flex items-start gap-1.5 text-xs leading-[18px] text-muted-foreground">
      <ShieldCheck className={`mt-0.5 size-3.5 shrink-0 ${accent}`} aria-hidden="true" />
      Bot kiểm tra giao dịch qua Binance API trước khi xác nhận đơn hoặc cộng ví.
    </p>
  </section>;
}

type Change = <K extends keyof Settings>(key: K, value: Settings[K]) => void;
type EditorProps = { botId: string; data: Data; draft: Settings; change: Change };

function GeneralSettings({ botId, data, draft, change }: EditorProps) {
  const { channel } = data;
  const domestic = `/admin/payments/domestic?bot_id=${botId}`;
  const international = `/admin/payments/international?bot_id=${botId}`;
  const routes = draft.binanceRoutes.filter(route => route.enabled).map(route => routeLabels[route.method][0]);
  const configured = data.binanceApiReady && !!draft.usdtRateVnd && !!routes.length;
  return <div className={`${columns} @2xl:grid-cols-2`}>
    <section className={panel}>
      <h2 className="text-sm font-semibold">Phương thức thanh toán</h2>
      <div className="divide-y divide-border">
        <div className="py-4 sm:py-5">
          <Method name="Chuyển khoản VietQR" checked={draft.vietQrEnabled} onChange={checked => change('vietQrEnabled', checked)}
            icon={<img src="/logos/vietqr-mark.svg" alt="" className="size-6" />}
            description={channel ? `${channel.bankCode} · ${channel.accountNumber} · ${domesticMethods[channel.provider]}` : 'Chưa chọn tài khoản nhận tiền.'}>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
              <SettingsLink to={domestic + (channel ? '&method=' + channel.provider : '')}>Tài khoản nhận</SettingsLink>
              <SettingsLink to={`/admin/payments/qr?bot_id=${botId}`}>Mẫu QR</SettingsLink>
            </div>
          </Method>
        </div>
        <div className="py-4 sm:py-5">
          <Method icon={<ShieldCheck className="size-5" />} name="Tạm dừng ghi có tự động"
            checked={draft.autoCreditPaused === true} onChange={checked => change('autoCreditPaused', checked)}
            description="Vẫn tiếp nhận giao dịch nội địa để đối soát. Tạm dừng tự cộng ví và ghép đơn, không thay đổi phát hành QR." />
        </div>
        <div className="py-4 sm:py-5">
          <Method icon={<Wallet className={`size-5 ${accent}`} />} name="Số dư tài khoản"
            description="Trừ tiền từ số dư của khách và giao hàng ngay."
            checked={draft.walletEnabled} onChange={checked => change('walletEnabled', checked)} />
        </div>
        <div className="pt-4 sm:pt-5">
          <Method icon={binanceLogo} name="Binance · USDT" checked={draft.binanceEnabled}
            onChange={configured || draft.binanceEnabled ? checked => change('binanceEnabled', checked) : undefined}
            description={!data.binanceApiReady ? 'Cần kết nối Binance API để nhận USDT.' : !configured
              ? 'Cần nhập tỷ giá và chọn cách nhận USDT.' : routes.join(' · ')}>
            <div className="mt-2"><SettingsLink to={international}>Cấu hình Binance</SettingsLink></div>
          </Method>
        </div>
      </div>
    </section>
    <section className={`${panel} space-y-4 sm:space-y-5`}>
      <h2 className="flex items-center gap-2 text-sm font-semibold"><ReceiptText className="size-4" aria-hidden="true" />Hóa đơn và giữ hàng</h2>
      <label className="flex flex-wrap items-center justify-between gap-3 text-xs font-semibold">
        <span>Thời hạn hóa đơn<span className="mt-1 block text-xs font-normal text-muted-foreground">Từ 1 đến 60 phút cho đơn mới.</span></span>
        <span className="relative">
          <Input className={`${botInput} w-28 pr-12`} type="number" min={1} max={60} required value={draft.invoiceMinutes || ''}
            onChange={event => change('invoiceMinutes', Number(event.target.value))} />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">phút</span>
        </span>
      </label>
      <div className="flex items-start justify-between gap-4 border-t border-border pt-5">
        <div>
          <label htmlFor="reserve-stock" className="block text-xs font-semibold">Giữ hàng khi tạo hóa đơn</label>
          <p className={`mt-1 ${hint}`}>{draft.reserveStock ? 'Giữ sản phẩm trong kho nội bộ khi chờ thanh toán.' : 'Chỉ cấp hàng từ kho khi nhận đủ tiền.'}</p>
        </div>
        <Switch id="reserve-stock" checked={draft.reserveStock} onCheckedChange={checked => change('reserveStock', checked)} />
      </div>
      <div className="space-y-2 border-t border-border pt-5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="transfer-note" className="text-xs font-semibold">Nội dung chuyển khoản bổ sung</label>
          <span className="text-xs text-muted-foreground">{draft.transferNote.length}/28</span>
        </div>
        <Input className={botInput} id="transfer-note" maxLength={28} pattern="[A-Za-z0-9 ]{0,28}" value={draft.transferNote}
          onChange={event => change('transferNote', event.target.value)} placeholder="VD: THANH TOAN DON HANG" />
        <p className="text-xs leading-relaxed text-muted-foreground">Chỉ dùng chữ không dấu, chữ số và khoảng trắng. Mã đơn luôn đứng đầu.</p>
        <p className="wrap-anywhere rounded-lg bg-muted/70 px-3 py-2.5 font-mono text-sm">
          <span className="mr-2 font-sans text-xs text-muted-foreground">Ví dụ</span>
          <span className={`font-semibold ${accent}`}>NT123456</span> {draft.transferNote.trim()}
        </p>
      </div>
    </section>
  </div>;
}

function InternationalSettings({ botId, data, draft, change, pending, submit }: EditorProps & {
  pending: boolean; submit: (event: FormEvent) => void;
}) {
  const enabled = draft.binanceRoutes.filter(route => route.enabled).length;
  const needsRoute = draft.binanceEnabled && !enabled;
  return <div className={`${columns} @2xl:grid-cols-[minmax(0,0.88fr)_minmax(0,1.12fr)]`}>
    <div className={`${binancePanel} space-y-3.5`}>
      <form id="payment-settings" onSubmit={submit}>
        <fieldset disabled={pending} className="min-w-0 space-y-3.5">
          <Method compact icon={binanceLogo} name="Nhận USDT qua Binance" checked={draft.binanceEnabled}
            onChange={data.binanceApiReady || draft.binanceEnabled ? checked => change('binanceEnabled', checked) : undefined}
            description={!data.binanceApiReady ? 'Kết nối API để bật thanh toán trên bot.' : draft.binanceEnabled
              ? 'Khách có thể chọn USDT khi thanh toán.' : 'Bot đang ẩn lựa chọn USDT.'} />
          <label className={binanceLabel}>Tỷ giá quy đổi
            <span className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center font-normal text-muted-foreground">1 USDT =</span>
              <Input type="number" min={1} max={1_000_000_000} step={1} value={draft.usdtRateVnd ?? ''} required={draft.binanceEnabled}
                placeholder="Nhập tỷ giá" className={`${botInput} pr-12 pl-18`} onChange={event => change('usdtRateVnd', event.target.value === '' ? null : Number(event.target.value))} />
              <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center font-normal text-muted-foreground">VND</span>
            </span>
          </label>
        </fieldset>
      </form>
      <BinanceConnection botId={botId} data={data} />
      <BinanceDepositReview botId={botId} />
    </div>
    <fieldset disabled={pending} className={binancePanel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Cách nhận USDT</h2>
        <span className={`text-xs font-medium ${needsRoute ? 'text-destructive' : 'text-muted-foreground'}`}>
          {needsRoute ? 'Chọn ít nhất một cách nhận' : `${enabled}/${draft.binanceRoutes.length} đã bật`}
        </span>
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">Nạp ví hỗ trợ Binance ID, BEP20 và TRC20. ERC20 chỉ dùng cho đơn hàng.</p>
      <div className="divide-y divide-border">
        {draft.binanceRoutes.map(route => {
          const update = (patch: Partial<Route>) => change('binanceRoutes', draft.binanceRoutes.map(r =>
            r.method === route.method ? { ...r, ...patch } : r));
          const uid = route.method === 'UID';
          const [name, network] = routeLabels[route.method];
          return <div key={route.method} className="space-y-1.5 py-3.5 last:pb-0">
            <div className="flex items-center justify-between gap-3">
              <label className="text-xs font-semibold" htmlFor={`usdt-${route.method}`}>
                {name} <span className="ml-1 font-normal text-muted-foreground">{network}</span>
              </label>
              <Switch checked={route.enabled} aria-label={`Bật ${name}`} onCheckedChange={value => update({ enabled: value })} />
            </div>
            {uid && draft.binancePayId && !route.destination && <p className="text-xs text-amber-700 dark:text-amber-300">
              Cấu hình cũ dùng Pay ID. Hãy nhập UID trong ứng dụng Binance.
            </p>}
            <div className={uid ? 'grid min-w-0 gap-2 @5xl:grid-cols-2' : ''}>
              <Input form="payment-settings" id={`usdt-${route.method}`} value={route.destination} required={route.enabled}
                autoComplete="off" spellCheck={false} maxLength={uid ? 20 : 42} inputMode={uid ? 'numeric' : 'text'}
                className={botInput}
                placeholder={uid ? 'Nhập UID dạng số' : route.method === 'TRX' ? 'Địa chỉ TRON bắt đầu bằng T' : 'Địa chỉ ' + name + ' bắt đầu bằng 0x'}
                onChange={event => update({ destination: event.target.value })} />
              {uid && <Input className={botInput} form="payment-settings" aria-label="Tên tài khoản Binance" maxLength={80} value={draft.binanceAccountName}
                onChange={event => change('binanceAccountName', event.target.value)} placeholder="Tên tài khoản (tùy chọn)" />}
            </div>
          </div>;
        })}
      </div>
    </fieldset>
  </div>;
}

function PaymentForm({ section, botId, data }: { section: Section; botId: string; data: Data }) {
  const [changes, setChanges] = useState<Partial<Settings>>({});
  const draft = { ...data.settings, ...changes };
  const dirty = Object.keys(changes).length > 0;
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: (body: Partial<Settings>) => apiFetch<Settings>(`/admin/payments/settings?bot_id=${botId}`, {
      method: 'PATCH', body: JSON.stringify(body),
    }),
    onSuccess: saved => {
      setChanges({});
      qc.setQueryData<Data>(['payment-settings', botId], current => ({ ...(current ?? data), settings: saved }));
      qc.invalidateQueries({ queryKey: ['shop-catalog', botId] });
    },
  });
  function change<K extends keyof Settings>(key: K, value: Settings[K]) {
    setChanges(current => {
      const next = { ...current, [key]: value };
      if (JSON.stringify(value) === JSON.stringify(data.settings[key])) delete next[key];
      return next;
    });
    mutation.reset();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (dirty && !mutation.isPending) mutation.mutate(changes);
  }
  const editor = { botId, data, draft, change };
  const international = section === 'international';
  return <SurfaceCard className="overflow-hidden">
    {section === 'international'
      ? <InternationalSettings {...editor} pending={mutation.isPending} submit={submit} />
      : <form id="payment-settings" onSubmit={submit}>
        <fieldset disabled={mutation.isPending} className="min-w-0">
          {section === 'general' ? <GeneralSettings {...editor} />
            : <QrTemplatePicker value={draft.qrTemplate} onChange={value => change('qrTemplate', value)} />}
        </fieldset>
      </form>}
    <div className={`flex flex-wrap items-center justify-end gap-x-4 gap-y-3 border-t border-border bg-muted/35 px-4 ${international ? 'py-3 sm:px-5' : 'py-4 sm:px-6'}`}>
      <div className={`mr-auto min-w-0 flex-1 basis-56 text-xs leading-relaxed text-muted-foreground ${international ? '[&>p]:text-xs [&_svg]:size-3.5' : ''}`} aria-live="polite">
        {mutation.isError ? <p className="text-sm text-destructive" role="alert">{mutation.error.message}</p>
          : mutation.isSuccess ? <p className={`flex items-center gap-1.5 text-sm ${accent}`}><CircleCheck className="size-4" />Đã lưu cài đặt.</p>
          : <p className="flex items-start gap-2"><Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {section === 'international' ? 'Telegram yêu cầu dùng Stars khi bán sản phẩm số trong bot.'
              : section === 'general' ? 'Khi tắt VietQR, các hóa đơn đã tạo vẫn được đối soát.'
              : 'Thay đổi chỉ áp dụng cho hóa đơn mới.'}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {dirty && <Button type="button" variant="toolbarSecondary" size="toolbar" disabled={mutation.isPending} onClick={() => {
          setChanges({});
          mutation.reset();
        }}><Undo2 aria-hidden="true" />Hoàn tác</Button>}
        <Button form="payment-settings" type="submit" variant="toolbarPrimary" size="toolbar" disabled={!dirty || mutation.isPending} aria-busy={mutation.isPending}>
          {mutation.isPending ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
          {mutation.isPending ? 'Đang lưu…' : 'Lưu cài đặt'}
        </Button>
      </div>
    </div>
  </SurfaceCard>;
}

export function PaymentSettingsPage({ section }: { section: Section }) {
  const [params] = useSearchParams();
  const botId = params.get('bot_id') ?? '';
  const query = useQuery({
    queryKey: ['payment-settings', botId],
    queryFn: () => apiFetch<Data>(`/admin/payments/settings?bot_id=${botId}`),
    enabled: !!botId, retry: false,
  });
  return <div className="@container mx-auto max-w-7xl space-y-5 font-sans text-foreground">
    <PageHeader {...sections[section]} />
    {!botId ? <p className="text-sm text-muted-foreground">Chọn bot để cài đặt thanh toán.</p>
      : query.isError ? <p role="alert" className="text-sm text-destructive">{query.error.message}</p>
        : query.data ? <PaymentForm key={`${botId}:${section}`} botId={botId} section={section} data={query.data} />
          : <div className="h-32 rounded-lg bg-muted motion-safe:animate-pulse" aria-label="Đang tải cài đặt thanh toán" />}
  </div>;
}
