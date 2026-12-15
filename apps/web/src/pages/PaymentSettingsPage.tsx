import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QrCode } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Switch } from '../components/ui/switch';
import { PageHeader, SurfaceCard } from '../components/ui';
import { apiFetch } from '../lib/api';
import { domesticMethods, DomesticMethod } from './domestic-payment-methods';

type Section = 'general' | 'qr' | 'international';
type Template = 'qronly' | 'compact' | 'standard';
type Settings = {
  vietQrEnabled: boolean;
  walletEnabled: boolean;
  binanceEnabled: boolean;
  binancePayId: string;
  binanceAccountName: string;
  binanceWalletAddress: string;
  binanceNetwork: string;
  invoiceMinutes: number;
  reserveStock: boolean;
  transferNote: string;
  usdtRateVnd: number | null;
  qrTemplate: Template;
};
type Data = {
  settings: Settings;
  channel: { provider: DomesticMethod; bankCode: string; accountNumber: string } | null;
};

const sections: Record<Section, { title: string; subtitle: string }> = {
  general: { title: 'Cài đặt chung', subtitle: 'Phương thức thanh toán, thời hạn hóa đơn và đối soát theo bot.' },
  qr: { title: 'Tùy chỉnh QR', subtitle: 'Chọn bố cục VietQR cho hóa đơn mới trên website.' },
  international: { title: 'Thanh toán quốc tế', subtitle: 'Thiết lập tỷ giá tham chiếu và xem trạng thái các cổng USDT.' },
};
const templates: Record<Template, string> = {
  qronly: 'Chỉ mã QR',
  compact: 'Gọn kèm logo ngân hàng',
  standard: 'Bố cục tiêu chuẩn',
};

function SettingGroup({ title, children }: { title: string; children: ReactNode }) {
  return <fieldset className="min-w-0">
    <legend className="mb-2 text-sm font-semibold">{title}</legend>
    <div className="divide-y divide-border rounded-lg border border-border">{children}</div>
  </fieldset>;
}

function Method({ name, description, checked, onChange }: {
  name: string; description?: string; checked?: boolean; onChange?: (checked: boolean) => void;
}) {
  return <label className="flex min-h-14 items-center justify-between gap-4 p-3">
    <span>
      <span className="block text-sm font-medium">{name}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground">{description ?? 'Chưa tích hợp'}</span>
    </span>
    <Switch checked={checked ?? false} onCheckedChange={onChange} disabled={!onChange} aria-label={name} />
  </label>;
}

function ProviderSummary({ title, names, children }: { title: string; names: string[]; children?: ReactNode }) {
  return <div className="space-y-3">
    <h3 className="text-sm font-semibold">{title}</h3>
    <dl className="divide-y divide-border">
      {children}
      {names.map(name => <div key={name} className="flex items-center justify-between gap-3 py-2.5 text-sm">
        <dt>{name}</dt><dd className="text-xs text-muted-foreground">Chưa tích hợp</dd>
      </div>)}
    </dl>
  </div>;
}

function PaymentForm({ section, botId, data }: { section: Section; botId: string; data: Data }) {
  const [draft, setDraft] = useState(data.settings);
  const [minutes, setMinutes] = useState(String(data.settings.invoiceMinutes));
  const [rate, setRate] = useState(String(data.settings.usdtRateVnd ?? ''));
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: (body: Partial<Settings>) => apiFetch<Settings>(`/admin/payments/settings?bot_id=${botId}`, {
      method: 'PATCH', body: JSON.stringify(body),
    }),
    onSuccess: saved => {
      setDraft(saved);
      setMinutes(String(saved.invoiceMinutes));
      setRate(String(saved.usdtRateVnd ?? ''));
      qc.setQueryData<Data>(['payment-settings', botId], current => ({ channel: current?.channel ?? data.channel, settings: saved }));
      qc.invalidateQueries({ queryKey: ['shop-catalog', botId] });
    },
  });
  function change<K extends keyof Settings>(key: K, value: Settings[K]) {
    setDraft(current => ({ ...current, [key]: value }));
    mutation.reset();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const usdtRateVnd = rate === '' ? null : Number(rate);
    if (section === 'qr') mutation.mutate({ qrTemplate: draft.qrTemplate });
    else if (section === 'international') mutation.mutate({
      binanceEnabled: draft.binanceEnabled,
      binancePayId: draft.binancePayId.trim(),
      binanceAccountName: draft.binanceAccountName.trim(),
      binanceWalletAddress: draft.binanceWalletAddress.trim(),
      binanceNetwork: draft.binanceNetwork.trim() || 'TRC20',
      usdtRateVnd,
    });
    else mutation.mutate({
      vietQrEnabled: draft.vietQrEnabled,
      walletEnabled: draft.walletEnabled,
      binanceEnabled: draft.binanceEnabled,
      binancePayId: draft.binancePayId.trim(),
      binanceAccountName: draft.binanceAccountName.trim(),
      binanceWalletAddress: draft.binanceWalletAddress.trim(),
      binanceNetwork: draft.binanceNetwork.trim() || 'TRC20',
      reserveStock: draft.reserveStock,
      invoiceMinutes: Number(minutes), transferNote: draft.transferNote.trim(), usdtRateVnd,
    });
  }
  const domestic = `/admin/payments/domestic?bot_id=${botId}`;
  const methods = Object.keys(domesticMethods) as DomesticMethod[];
  const international = `/admin/payments/international?bot_id=${botId}`;
  const rateField = <label className="grid gap-1.5 text-sm font-medium">Tỷ giá tham chiếu · 1 USD bằng bao nhiêu VND
    <Input type="number" min={1} max={1_000_000_000} step={1} value={rate} onChange={event => {
      setRate(event.target.value);
      mutation.reset();
    }} />
    <span className="text-xs font-normal text-muted-foreground">Dùng để quy đổi số tiền USDT khi khách chọn thanh toán Binance.</span>
  </label>;
  const binanceConfigured = Boolean(rate && Number(rate) > 0 && (draft.binancePayId.trim() || draft.binanceWalletAddress.trim()));
  const binanceFields = <div className="grid gap-3 sm:grid-cols-2">
    <label className="grid gap-1.5 text-sm font-medium">Binance Pay ID / UID
      <Input maxLength={80} value={draft.binancePayId} onChange={event => change('binancePayId', event.target.value)} placeholder="VD: 123456789" />
    </label>
    <label className="grid gap-1.5 text-sm font-medium">Tên tài khoản Binance
      <Input maxLength={80} value={draft.binanceAccountName} onChange={event => change('binanceAccountName', event.target.value)} placeholder="VD: SHOP_ADMIN" />
    </label>
    <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">Địa chỉ ví USDT (tuỳ chọn)
      <Input maxLength={160} value={draft.binanceWalletAddress} onChange={event => change('binanceWalletAddress', event.target.value)} placeholder="VD: T..." />
    </label>
    <label className="grid gap-1.5 text-sm font-medium">Mạng lưới
      <Input maxLength={32} value={draft.binanceNetwork} onChange={event => change('binanceNetwork', event.target.value)} placeholder="TRC20" />
    </label>
  </div>;

  return <form className="space-y-4" onSubmit={submit}>
    <fieldset disabled={mutation.isPending} className="space-y-4">
      {section === 'general' && <>
        <SurfaceCard className="space-y-4 p-4 sm:p-5">
          <div>
            <h2 className="font-semibold">Phương thức và hóa đơn</h2>
            <p className="mt-1 text-sm text-muted-foreground">Tắt VietQR sẽ dừng tạo hóa đơn mới. Các đơn đã tạo vẫn được đối soát.</p>
          </div>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-[1fr_1fr_0.85fr]">
            <SettingGroup title="Mua hàng">
              <Method name="QR Code / VND" description={data.channel ? 'Thanh toán VietQR trên Telegram & website' : 'Cần chọn tài khoản nhận tiền'}
                checked={draft.vietQrEnabled} onChange={checked => change('vietQrEnabled', checked)} />
              <Method name="Số dư tài khoản" description="Trừ trực tiếp số dư của khách và giao hàng ngay"
                checked={draft.walletEnabled} onChange={checked => change('walletEnabled', checked)} />
              <Method name="USDT / Binance" description={binanceConfigured ? 'Thanh toán USDT qua Binance Pay / ví' : 'Cần nhập tỷ giá USDT và Binance Pay ID hoặc địa chỉ ví'}
                checked={draft.binanceEnabled} onChange={checked => change('binanceEnabled', checked)} />
              <Method name="USDT / Bybit" />
            </SettingGroup>
            <SettingGroup title="Nạp tiền">
              <Method name="Nạp VND qua QR" />
              <Method name="Nạp USDT / Binance" />
              <Method name="Nạp USDT / Bybit" />
            </SettingGroup>
            <div className="space-y-4 rounded-lg bg-muted/50 p-4 md:col-span-2 xl:col-span-1">
              <h3 className="text-sm font-semibold">Thời hạn và giữ hàng</h3>
              <label className="grid gap-1.5 text-sm font-medium">Thời hạn hóa đơn
                <span className="flex items-center gap-2"><Input className="w-24" type="number" min={1} max={60} required value={minutes}
                  onChange={event => { setMinutes(event.target.value); mutation.reset(); }} /> phút</span>
                <span className="text-xs font-normal text-muted-foreground">Từ 1 đến 60 phút, áp dụng cho đơn mới.</span>
              </label>
              <div className="border-t border-border pt-1">
                <Method name="Giữ hàng khi tạo hóa đơn" description={draft.reserveStock ? 'Áp dụng cho sản phẩm giao từ kho nội bộ.' : 'Kho nội bộ được cấp khi đơn nhận đủ tiền.'}
                  checked={draft.reserveStock} onChange={checked => change('reserveStock', checked)} />
              </div>
            </div>
          </div>
        </SurfaceCard>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <SurfaceCard className="space-y-4 p-4 sm:p-5">
            <h2 className="font-semibold">Thanh toán QR / VND</h2>
            <label className="grid gap-1.5 text-sm font-medium">Nội dung chuyển khoản bổ sung
              <Input maxLength={28} pattern="[A-Za-z0-9 ]{0,28}" value={draft.transferNote}
                onChange={event => change('transferNote', event.target.value)} placeholder="VD: THANH TOAN DON HANG" />
              <span className="text-xs font-normal text-muted-foreground">Tối đa 28 ký tự không dấu. Hệ thống đặt mã đơn ở đầu nội dung.</span>
            </label>
            <ProviderSummary title="Nguồn đối soát" names={[]}>
              {methods.map(method => {
                const current = data.channel?.provider === method ? data.channel : null;
                return <div key={method} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <dt>{domesticMethods[method]} {current && <span className="ml-1 text-xs font-medium text-primary">· Đang dùng</span>}</dt>
                  <dd><Link className="text-sm font-medium text-primary underline-offset-4 hover:underline" to={domestic + '&method=' + method}>
                    {current ? `${current.bankCode} · ${current.accountNumber}` : 'Cấu hình'}
                  </Link></dd>
                </div>;
              })}
            </ProviderSummary>
          </SurfaceCard>
          <SurfaceCard className="space-y-4 p-4 sm:p-5">
            <h2 className="font-semibold">Thanh toán USDT / Binance</h2>
            {rateField}
            {binanceFields}
            <Link to={international} className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline">Xem thanh toán quốc tế</Link>
          </SurfaceCard>
        </div>
      </>}
      {section === 'qr' && <SurfaceCard className="grid gap-6 p-4 sm:grid-cols-[1fr_auto] sm:p-5">
        <div className="space-y-4">
          <h2 className="font-semibold">Hiển thị mã VietQR</h2>
          <div className="grid max-w-sm gap-1.5">
            <label htmlFor="payment-qr-template" className="text-sm font-medium">Bố cục</label>
            <Select value={draft.qrTemplate} onValueChange={value => change('qrTemplate', value as Template)}>
              <SelectTrigger id="payment-qr-template" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(templates).map(([value, label]) =>
                <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <p className="text-sm text-muted-foreground">Mỗi mã QR điền sẵn tài khoản nhận, số tiền và nội dung của hóa đơn.</p>
        </div>
        <figure className="grid min-w-44 justify-items-center gap-3 rounded-lg bg-muted/50 p-5">
          <div aria-hidden="true" className="grid justify-items-center gap-2 rounded-md bg-background p-3">
            {draft.qrTemplate !== 'qronly' && <span className="text-xs font-semibold">VietQR</span>}
            <QrCode className="size-20 text-foreground" />
            {draft.qrTemplate === 'standard' && <span className="text-xs text-muted-foreground">Ngân hàng</span>}
          </div>
          <figcaption className="text-center text-sm text-muted-foreground">{templates[draft.qrTemplate]}</figcaption>
        </figure>
      </SurfaceCard>}
      {section === 'international' && <SurfaceCard className="max-w-2xl space-y-5 p-4 sm:p-5">
        <SettingGroup title="Cổng thanh toán USDT">
          <Method name="USDT / Binance" description={binanceConfigured ? 'Đang bật thanh toán USDT thủ công trên bot' : 'Cần nhập tỷ giá USDT và Binance Pay ID hoặc địa chỉ ví'}
            checked={draft.binanceEnabled} onChange={checked => change('binanceEnabled', checked)} />
          <Method name="USDT / Bybit" />
        </SettingGroup>
        {rateField}
        {binanceFields}
      </SurfaceCard>}
    </fieldset>
    <div className="flex flex-wrap items-center justify-end gap-3">
      {mutation.isSuccess && <p className="text-sm text-muted-foreground" role="status">Đã lưu cài đặt.</p>}
      {mutation.isError && <p className="text-sm text-destructive" role="alert">{mutation.error.message}</p>}
      <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? 'Đang lưu…' : 'Lưu cài đặt'}</Button>
    </div>
  </form>;
}

export function PaymentSettingsPage({ section }: { section: Section }) {
  const [params] = useSearchParams();
  const botId = params.get('bot_id') ?? '';
  const query = useQuery({
    queryKey: ['payment-settings', botId],
    queryFn: () => apiFetch<Data>(`/admin/payments/settings?bot_id=${botId}`),
    enabled: !!botId, retry: false,
  });
  return <div className="space-y-4">
    <PageHeader {...sections[section]} />
    {!botId ? <p className="text-sm text-muted-foreground">Chọn bot để cài đặt thanh toán.</p>
      : query.isError ? <p role="alert" className="text-sm text-destructive">{query.error.message}</p>
        : query.data ? <PaymentForm key={`${botId}:${section}`} botId={botId} section={section} data={query.data} />
          : <div className="h-32 rounded-lg bg-muted motion-safe:animate-pulse" aria-label="Đang tải cài đặt thanh toán" />}
  </div>;
}
