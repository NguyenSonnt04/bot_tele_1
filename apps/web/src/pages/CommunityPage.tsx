import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../components/ui/button';
import { History, Save } from 'lucide-react';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { PageHeader, ToggleSwitch } from '../components/ui';
import { apiFetch } from '../lib/api';

import { ConnectionCheck, RecentPosts, RewardCapacity, WaitingRewards, type Product } from './CommunityActivity';

import { botInput, botMenu, botOption, botSelect } from '../components/bot-control-styles';

type Section = 'channel' | 'referrals';
interface Settings {
  channelChat: string; channelUrl: string; requireMembership: boolean; postRestocks: boolean;
  enableReferrals: boolean; postReferrals: boolean;
  inviterProductId: number | string | null; newcomerProductId: number | string | null;
  inviterQuantity: number; newcomerQuantity: number;
}
const statuses = { WAITING_STOCK: 'Chờ quà', DELIVERING: 'Đang gửi', COMPLETED: 'Đã phát quà' };
interface Community {
  settings: Settings;
  products: Product[];
  history: { id: number; status: keyof typeof statuses; createdAt: string; inviter: { telegramUserId: number }; newcomer: { telegramUserId: number };
    inviterQuantity: number; inviterProductName: string; newcomerQuantity: number; newcomerProductName: string }[];
}

function Toggle({ label, hint, checked, change }: { label: string; hint: string; checked: boolean; change: (on: boolean) => void }) {
  return <label className="flex cursor-pointer items-center justify-between gap-6 border-b border-border py-4">
    <span><span className="block text-xs font-semibold">{label}</span><span className="text-xs leading-relaxed text-muted-foreground">{hint}</span></span>
    <ToggleSwitch label={label} checked={checked} onChange={() => change(!checked)} />
  </label>;
}

function Editor({ botId, section, data }: { botId: string; section: Section; data: Community }) {
  const [draft, setDraft] = useState(data.settings);
  const [notice, setNotice] = useState('');
  const qc = useQueryClient();
  const channel = section === 'channel';
  function field<K extends keyof Settings>(key: K, value: Settings[K]) {
    setDraft(d => ({ ...d, [key]: value }));
    setNotice('');
  }
  const save = useMutation({
    mutationFn: () => {
      const body = channel ? {
        channelChat: draft.channelChat.trim(), channelUrl: draft.channelUrl.trim(),
        requireMembership: draft.requireMembership, postRestocks: draft.postRestocks,
      } : {
        enableReferrals: draft.enableReferrals, postReferrals: draft.postReferrals,
        inviterProductId: String(draft.inviterProductId ?? ''), newcomerProductId: String(draft.newcomerProductId ?? ''),
        inviterQuantity: draft.inviterQuantity, newcomerQuantity: draft.newcomerQuantity,
      };
      return apiFetch('/admin/bots/' + botId + '/community/' + section, { method: 'PATCH', body: JSON.stringify(body) });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['community', botId] });
      await qc.invalidateQueries({ queryKey: ['bots'] });
      setNotice('Đã lưu cài đặt.');
    },
    onError: (err: Error) => setNotice(err.message),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }

  return <div className="w-full max-w-[96rem] space-y-6">
    <PageHeader title={channel ? 'Kênh thông báo' : 'Mời bạn & phần thưởng'} />
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
    <form onSubmit={submit} className="min-w-0 rounded-xl border border-border bg-card px-5 py-2 sm:px-6">
      <fieldset disabled={save.isPending} className="min-w-0">
        {channel ? <>
          <h2 className="mt-4 text-sm font-semibold">Kết nối kênh Telegram</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Thêm bot làm quản trị viên của kênh và cấp quyền đăng tin.</p>
          <div className="my-5 grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-xs font-semibold"><span>Username hoặc ID kênh</span>
              <Input className={botInput} placeholder="@kenh_shop hoặc -100…" value={draft.channelChat} onChange={e => field('channelChat', e.target.value)} /></label>
            <label className="space-y-2 text-xs font-semibold"><span>Link tham gia kênh</span>
              <Input className={botInput} type="url" placeholder="https://t.me/…" value={draft.channelUrl} onChange={e => field('channelUrl', e.target.value)} /></label>
          </div>
          <ConnectionCheck botId={botId} chat={draft.channelChat.trim()} />
          <Toggle label="Bắt buộc tham gia kênh" hint="Khách xác nhận thành viên trước khi vào shop." checked={draft.requireMembership} change={v => field('requireMembership', v)} />
          <Toggle label="Tự đăng khi nhập hàng" hint="Bật sẵn tùy chọn đăng lên kênh khi nhập kho. Bạn có thể thay đổi cho từng lần nhập." checked={draft.postRestocks} change={v => field('postRestocks', v)} />
        </> : <>
          <Toggle label="Bật chương trình mời bạn" hint="Mỗi bạn mới đủ điều kiện được tính một lần qua link mời cá nhân." checked={draft.enableReferrals} change={v => field('enableReferrals', v)} />
          {(['inviter', 'newcomer'] as const).map(side => {
            const product = `${side}ProductId` as const;
            const quantity = `${side}Quantity` as const;
            return <fieldset key={side} className="my-5">
              <legend className="mb-2 text-sm font-semibold">{side === 'inviter' ? 'Quà người mời' : 'Quà chào mừng bạn mới'}</legend>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-40 flex-1"><label htmlFor={product} className="text-xs font-semibold">Sản phẩm trong kho</label>
                  <Select value={String(draft[product] ?? '')} onValueChange={v => field(product, v)} required={draft.enableReferrals}>
                    <SelectTrigger id={product} size="sm" className={`${botSelect} mt-1`}><SelectValue placeholder="Chọn sản phẩm" /></SelectTrigger>
                    <SelectContent position="popper" align="start" className={botMenu}>
                      {data.products.map(p => <SelectItem key={p.id} value={String(p.id)} className={botOption}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <label className="w-24 text-xs font-semibold">Số lượng<Input className={`${botInput} mt-1`} type="number" required min="1" max="100" value={draft[quantity] || ''} onChange={e => field(quantity, Number(e.target.value))} /></label>
              </div>
            </fieldset>;
          })}
          <RewardCapacity rewards={(['inviter', 'newcomer'] as const).map(side => ({
            product: data.products.find(p => String(p.id) === String(draft[`${side}ProductId`])),
            quantity: draft[`${side}Quantity`],
          }))} />
          <Toggle label="Đăng lượt mời thành công lên kênh" hint="Bot che ID và đăng tin khi cả hai bên đã nhận quà." checked={draft.postReferrals} change={v => field('postReferrals', v)} />
        </>}
        <div className="flex items-center gap-4 py-4">
          <Button type="submit" size="toolbar" variant="toolbarPrimary" disabled={save.isPending}>
            <Save aria-hidden="true" />{save.isPending ? 'Đang lưu…' : 'Lưu cài đặt'}
          </Button>
          <span role="status" className="text-sm">{notice}</span>
        </div>
      </fieldset>
    </form>
    {channel ? <RecentPosts botId={botId} /> : <WaitingRewards botId={botId} />}
    </div>
    {!channel && <section aria-labelledby="recent-referrals" className="overflow-hidden rounded-xl border border-border bg-card">
      <h2 id="recent-referrals" className="flex items-center gap-2 border-b border-border bg-primary-50/75 px-5 py-3.5 text-sm font-semibold sm:px-6 dark:bg-primary-500/10">
        <History aria-hidden="true" className="size-4 text-primary-600 dark:text-primary-300" />
        Lượt mời gần đây
      </h2>
      {!data.history.length ? <p className="px-5 py-4 text-xs leading-relaxed text-muted-foreground sm:px-6">Chưa có lượt mời đủ điều kiện.</p> :
        <div className="overflow-x-auto px-3 py-2 sm:px-4"><table className="w-full text-left text-sm">
          <thead><tr>{['Thời gian', 'Người mời', 'Bạn mới', 'Trạng thái'].map(t => <th key={t} className="border-b p-2">{t}</th>)}</tr></thead>
          <tbody>{data.history.map(r => <tr key={r.id}><td className="border-b p-2">{new Date(r.createdAt).toLocaleString('vi-VN')}</td>
            <td className="border-b p-2">{r.inviter.telegramUserId}<br/>{r.inviterQuantity} × {r.inviterProductName}</td>
            <td className="border-b p-2">{r.newcomer.telegramUserId}<br/>{r.newcomerQuantity} × {r.newcomerProductName}</td>
            <td className="border-b p-2">{statuses[r.status]}</td></tr>)}</tbody>
        </table></div>}
    </section>}
  </div>;
}

export function CommunityPage({ section }: { section: Section }) {
  const [params] = useSearchParams();
  const botId = params.get('bot_id') ?? '';
  const query = useQuery({
    queryKey: ['community', botId], enabled: !!botId, refetchInterval: section === 'referrals' ? 30_000 : false,
    queryFn: () => apiFetch<Community>('/admin/bots/' + botId + '/community'),
  });
  if (!botId) return <p>Chọn bot để cấu hình.</p>;
  if (!query.data) return <p role="status">{query.error?.message ?? 'Đang tải cài đặt…'}</p>;
  return <Editor key={section + botId} botId={botId} section={section} data={query.data} />;
}
