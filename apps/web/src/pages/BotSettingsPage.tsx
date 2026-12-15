import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Boxes, Save, Send, Settings2 } from 'lucide-react';
import { BotUiConfig, mergeBotUiConfig } from '@bot/shared';
import { apiFetch } from '../lib/api';
import { PageHeader, SurfaceCard } from '../components/ui';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { botField, botInput, botMenu, botOption, botSelect, botSwitch } from '../components/bot-control-styles';
import { Switch } from '../components/ui/switch';
import { BrowserSettings } from '../components/BrowserTicketNotices';
import { TelegramRecipients } from './TelegramRecipients';

interface Bot { id: string; name: string; uiConfigJson: Partial<BotUiConfig> }
interface Admin { id: string; isSuperAdmin: boolean; permissions: {botId: string; role: string}[]; planEntitlements?: { botUiCustomization: boolean } }

const tabs = [
  { key: 'general', title: 'Cài đặt chung', icon: Settings2 },
  { key: 'inventory', title: 'Sản phẩm & Kho', icon: Boxes },
  { key: 'telegram', title: 'Thông báo Telegram', icon: Send },
  { key: 'browser', title: 'Thông báo trình duyệt', icon: Bell },
];
const field = 'grid min-w-0 content-start gap-1.5 text-xs font-semibold';

function ShopForm({ bot, inventory, editable }: { bot: Bot; inventory: boolean; editable: boolean }) {
  const client = useQueryClient();
  const ui = mergeBotUiConfig(bot.uiConfigJson);
  const [draft, setDraft] = useState<Partial<BotUiConfig>>({});
  const config = { ...ui, ...draft };
  const save = useMutation({
    mutationFn: () => {
      const changes = inventory ? draft : { ...draft, shopName: (draft.shopName ?? (ui.shopName || bot.name)).trim() };
      if (!inventory && !changes.shopName) throw new Error('Hãy nhập tên shop.');
      return apiFetch<Bot>('/admin/bots/' + bot.id, { method: 'PATCH', body: JSON.stringify({ uiConfigJson: changes }) });
    },
    onSuccess: async saved => {
      client.setQueryData<Bot[]>(['bots'], rows => rows?.map(row => String(row.id) === String(saved.id) ? { ...row, ...saved } : row));
      setDraft({});
      await client.invalidateQueries({ queryKey: ['bots'] });
    },
  });
  function set<K extends keyof BotUiConfig>(key: K, value: BotUiConfig[K]) {
    save.reset();
    setDraft(previous => ({ ...previous, [key]: value }));
  }
  function submit(e: FormEvent) { e.preventDefault(); if (editable && !save.isPending) save.mutate(); }
  return <form onSubmit={submit}>
    <h2 className="mb-5 border-b border-border pb-4 text-sm font-semibold">{inventory ? 'Hiển thị sản phẩm trên bot' : 'Thông tin cửa hàng & bot'}</h2>
    <fieldset disabled={!editable || save.isPending} className="min-w-0">
      {inventory ? <div className="space-y-4">
        {([{ key: 'hideOutOfStock', label: 'Ẩn sản phẩm hết hàng' }, { key: 'showFeaturedOnMain', label: 'Hiện sản phẩm nổi bật ở menu chính' }] as const).map(({ key, label }) =>
          <div key={key} className="flex items-center justify-between gap-4 border-b border-border pb-4">
            <label htmlFor={key} className="text-sm font-medium">{label}</label>
            <Switch className={botSwitch} id={key} disabled={!editable || save.isPending} checked={config[key]} onCheckedChange={value => set(key, value)} />
          </div>)}
      </div> : <div className="grid gap-5 md:grid-cols-2">
        <label className={field}>Tên shop<Input className={botInput} required maxLength={120} value={draft.shopName ?? (ui.shopName || bot.name)} onChange={e => set('shopName', e.target.value)} /></label>
        <label className={field}>Lời chào tiếng Việt<Textarea className={`${botField} min-h-20 resize-y`} required maxLength={3500} value={config.welcomeMessage} onChange={e => set('welcomeMessage', e.target.value)} /></label>
        <label className={field}>Liên hệ hỗ trợ<Textarea className={`${botField} min-h-20 resize-y`} required maxLength={1000} value={config.supportContact} onChange={e => set('supportContact', e.target.value)} /></label>
        <label className={field}>Lời chào tiếng Anh<Textarea className={`${botField} min-h-20 resize-y`} maxLength={3500} value={config.welcomeMessageEn} placeholder="Nhập lời chào tiếng Anh…" onChange={e => set('welcomeMessageEn', e.target.value)} />
          <span className="text-xs font-normal text-muted-foreground">Khách có thể đổi ngôn ngữ lời chào ở menu chính. Nếu để trống, bot dùng lời chào tiếng Việt.</span></label>
        <div className={field}><label htmlFor="currency">Đơn vị hiển thị giá</label>
          <Select disabled={!editable || save.isPending} value={config.currencyLabel} onValueChange={value => set('currencyLabel', value as BotUiConfig['currencyLabel'])}>
            <SelectTrigger size="sm" id="currency" className={botSelect}><SelectValue /></SelectTrigger>
            <SelectContent position="popper" align="start" className={botMenu}>{['đ','VNĐ','VND'].map(value => <SelectItem className={botOption} key={value} value={value}>{value}</SelectItem>)}</SelectContent>
          </Select></div>
      </div>}
      <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
        {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
        {save.isSuccess && <p role="status" className="text-xs text-muted-foreground">Đã lưu cài đặt.</p>}
        <Button type="submit" variant="toolbarPrimary" size="toolbar" disabled={!Object.keys(draft).length || save.isPending || !editable}><Save />{save.isPending ? 'Đang lưu…' : 'Lưu cài đặt'}</Button>
      </div>
    </fieldset>
  </form>;
}

export function BotSettingsPage() {
  const [params] = useSearchParams();
  const id = params.get('bot_id') || '';
  const bots = useQuery({ queryKey: ['bots'], queryFn: () => apiFetch<Bot[]>('/admin/bots') });
  const me = useQuery({ queryKey: ['auth-me'], queryFn: () => apiFetch<Admin>('/auth/me') });
  const bot = bots.data?.find(row => String(row.id) === id);
  const owner = !!(me.data?.isSuperAdmin || me.data?.permissions?.some(p => String(p.botId) === id && p.role === 'OWNER'));
  const editable = owner && !!me.data?.planEntitlements?.botUiCustomization;
  return <div className="w-full min-w-0 max-w-[96rem] space-y-5">
    <PageHeader title="Cài đặt shop và bot" subtitle={bot?.name} />
    {!bot || !me.data ? <SurfaceCard className="p-5 text-sm">
      {bots.error?.message || me.error?.message || (bots.isPending || me.isPending ? 'Đang tải cài đặt…' : 'Chọn bot để cấu hình.')}
      {!bots.isPending && !bots.data?.length && <Button asChild variant="link"><Link to="/admin/bots">Quản lý bot</Link></Button>}
    </SurfaceCard> : <Tabs key={id} defaultValue="general" className="gap-4">
      <TabsList aria-label="Cài đặt shop và bot" className="grid w-full grid-cols-2 gap-1 rounded-xl bg-neutral-100 p-1 group-data-[orientation=horizontal]/tabs:h-auto sm:flex sm:w-fit sm:flex-wrap dark:bg-white/[0.06]">{tabs.map(({ key, title, icon: Icon }) =>
        <TabsTrigger key={key} value={key} className="h-auto min-w-0 cursor-pointer justify-start whitespace-normal rounded-lg border-0 px-3 py-1.5 text-left text-xs font-semibold text-[#64706c] data-[state=active]:bg-white data-[state=active]:text-[#1c2220] sm:flex-none sm:justify-center sm:whitespace-nowrap dark:text-slate-400 dark:data-[state=active]:bg-[#1d2724] dark:data-[state=active]:text-white"><Icon className="size-3.5" />{title}</TabsTrigger>)}</TabsList>
      {tabs.map(({ key, title }) => <TabsContent key={key} value={key} forceMount className="data-[state=inactive]:hidden">
        <section className="min-w-0 rounded-xl border border-border bg-card p-5 sm:px-6">
          {key === 'browser' ? <><h2 className="mb-5 border-b border-border pb-4 text-sm font-semibold">{title}</h2><BrowserSettings botId={id} adminId={String(me.data.id)} /></> :
           key === 'telegram' ? owner ? <TelegramRecipients botId={id} /> : <p className="text-sm">Chủ bot quản lý nơi nhận thông báo.</p> :
           <>{!editable && <p className="mb-4 text-sm text-muted-foreground">{owner ? 'Gói hiện tại chưa hỗ trợ tùy chỉnh giao diện bot.' : 'Chỉ chủ bot có thể sửa cấu hình.'}</p>}
             <ShopForm bot={bot} inventory={key === 'inventory'} editable={editable} /></>}
        </section>
      </TabsContent>)}
    </Tabs>}
  </div>;
}
