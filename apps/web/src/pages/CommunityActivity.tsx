import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ExternalLink, Megaphone, PackageOpen, Radio } from 'lucide-react';
import { Button } from '../components/ui/button';
import { apiFetch } from '../lib/api';

export const panel = 'min-w-0 self-start rounded-xl border border-border bg-card px-5 py-5 sm:px-6';
const feedback = 'mt-3 text-xs leading-relaxed text-muted-foreground';
export type Product = { id: number | string; name: string; availableCount: number };

export function ConnectionCheck({ botId, chat }: { botId: string; chat: string }) {
  const check = useMutation({
    mutationFn: (channelChat: string) => apiFetch<{ title: string; id: string; isAdmin: boolean; canPost: boolean }>(
      `/admin/bots/${botId}/community/channel/check`, { method: 'POST', body: JSON.stringify({ channelChat }) }),
  });
  const result = check.variables === chat ? check.data : undefined;
  return <div>
    <Button type="button" variant="toolbarSecondary" size="toolbar" disabled={!chat || check.isPending} onClick={() => check.mutate(chat)}>
      <Radio aria-hidden="true" />{check.isPending ? 'Đang kiểm tra…' : 'Kiểm tra kết nối'}
    </Button>
    <div aria-live="polite">
      {result && <div className="mt-3 rounded-lg bg-muted p-3 text-sm">
        <strong>{result.title}</strong> <span className="text-muted-foreground">({result.id})</span>
        <p>{result.isAdmin ? 'Bot là quản trị viên.' : 'Cần thêm bot làm quản trị viên.'} {result.canPost ? 'Đã có quyền đăng bài.' : 'Chưa có quyền đăng bài.'}</p>
      </div>}
      {check.variables === chat && check.error && <p className={feedback}>{check.error.message}</p>}
    </div>
  </div>;
}

const postLabels = { PENDING: 'Chờ gửi', PROCESSING: 'Đang gửi', FAILED: 'Lỗi', RETRIED: 'Đã xếp hàng thử lại', POSTED: 'Đã đăng', SKIPPED: 'Đã bỏ qua', FINISHED: 'Đã xử lý' };
interface Post { id: string; title: string; time: string; status: keyof typeof postLabels; reason: string; link: string | null }

export function RecentPosts({ botId }: { botId: string }) {
  const qc = useQueryClient();
  const path = `/admin/bots/${botId}/community/channel/posts`;
  const key = ['channel-posts', botId];
  const posts = useQuery({ queryKey: key, queryFn: () => apiFetch<Post[]>(path), refetchInterval: 10_000 });
  const retry = useMutation({
    mutationFn: (id: string) => apiFetch(path + '/' + id + '/retry', { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  return <section className={panel}>
    <h2 className="flex items-center gap-2 text-sm font-semibold"><Megaphone size={18} /> Bài đăng gần đây</h2>
    {posts.error && <p role="alert" className={feedback}>{posts.error.message}</p>}
    {!posts.data && posts.isPending && <p className={feedback}>Đang tải bài đăng…</p>}
    {posts.data?.length === 0 && <p className={feedback}>Bài đăng đầu tiên sẽ xuất hiện ở đây khi bot gửi tin lên kênh.</p>}
    <ul className="mt-2 max-h-[34rem] divide-y divide-border overflow-y-auto">{posts.data?.map(p =>
      <li key={p.id} className="py-3 text-sm">
        <div className="flex items-baseline justify-between gap-3"><strong className="break-words font-medium">{p.title}</strong>
          <span className={'shrink-0 text-xs ' + (p.status === 'FAILED' ? 'text-destructive' : 'text-muted-foreground')}>{postLabels[p.status]}</span></div>
        <time className="text-xs text-muted-foreground">{new Date(p.time).toLocaleString('vi-VN')}</time>
        {p.reason && <p className="mt-1 break-words text-xs text-muted-foreground">{p.reason}</p>}
        {p.link && <div className="mt-2"><Button asChild size="toolbar" variant="toolbarSecondary">
          <a href={p.link} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" />Xem trên Telegram</a>
        </Button></div>}
        {p.status === 'FAILED' && <div className="mt-2"><Button type="button" size="toolbar" variant="toolbarSecondary" disabled={retry.isPending} onClick={() => retry.mutate(p.id)}>Thử lại</Button></div>}
      </li>)}</ul>
    {retry.error && <p role="alert" className={feedback}>{retry.error.message}</p>}
  </section>;
}

type RewardLeg = { product: Product | undefined; quantity: number };
export function RewardCapacity({ rewards }: { rewards: RewardLeg[] }) {
  const needs = new Map<string, { product: Product; quantity: number }>();
  for (const { product, quantity } of rewards) {
    if (!product || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) return null;
    const key = String(product.id);
    needs.set(key, { product, quantity: quantity + (needs.get(key)?.quantity ?? 0) });
  }
  const items = [...needs.values()];
  const capacity = Math.min(...items.map(({ product, quantity }) => Math.floor(product.availableCount / quantity)));
  return <div className="mb-4 rounded-lg bg-muted px-4 py-3 text-sm" aria-live="polite">
    <p className="font-semibold">Tồn hiện tại đủ quà cho {capacity} lượt mời</p>
    {items.map(({ product, quantity }) => <p key={product.id} className="mt-1 text-muted-foreground">{product.name} · còn {product.availableCount}, cần {quantity}/lượt, dư {product.availableCount - capacity * quantity} sau {capacity} lượt.</p>)}
  </div>;
}

type WaitingRow = {
  id: string | number; createdAt: string; inviterProductName: string; newcomerProductName: string; inviterQuantity: number; newcomerQuantity: number;
};
type Waiting = { rows: WaitingRow[]; stock: { productId: string | number; name: string; required: number; available: number; missing: number; canRestock: boolean }[] };
export function WaitingRewards({ botId }: { botId: string }) {
  const [limit, setLimit] = useState(8);
  const query = useQuery({ queryKey: ['waiting-rewards', botId], queryFn: () => apiFetch<Waiting>(`/admin/bots/${botId}/community/referrals/waiting`), refetchInterval: 15_000 });
  const data = query.data;
  return <section className={panel}>
    <h2 className="flex items-center gap-2 text-sm font-semibold"><PackageOpen size={18}/> Lượt mời đang chờ hàng{data && data.rows.length > 0 && ` (${data.rows.length})`}</h2>
    {query.error && <p role="alert" className={feedback}>{query.error.message}</p>}
    {query.isPending && <p className={feedback}>Đang kiểm tra kho quà…</p>}
    {data && (data.rows.length === 0 ? <p className={feedback}>Hiện chưa có lượt mời nào chờ phát quà.</p> : <>
      <ul className="mt-4 rounded-lg bg-muted px-3">{data.stock.map(p => <li key={p.productId} className="py-2 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <strong>{p.name} · {p.missing ? `Thiếu ${p.missing}` : 'Đủ hàng'}</strong>
          {p.missing > 0 && p.canRestock && <Button asChild size="toolbar" variant="toolbarSecondary">
            <Link to={`/admin/products/${p.productId}/accounts?bot_id=${botId}`}>Nhập kho</Link>
          </Button>}
        </div><span className="text-muted-foreground">Cần {p.required} cho các lượt chờ · Kho còn {p.available}</span>
      </li>)}</ul>
      <ol className="mt-3 divide-y divide-border">{data.rows.slice(0, limit).map(r => <li className="py-2 text-sm" key={r.id}>
        <div className="flex flex-wrap justify-between gap-2"><strong>REF-{String(r.id).padStart(5, '0')}</strong><time className="text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleString('vi-VN')}</time></div>
        <p>Người mời · {r.inviterQuantity} × {r.inviterProductName}</p><p>Bạn mới · {r.newcomerQuantity} × {r.newcomerProductName}</p>
      </li>)}</ol>
      {data.rows.length > limit && <Button size="toolbar" variant="toolbarSecondary" onClick={() => setLimit(limit + 20)}>Xem thêm</Button>}
    </>)}
  </section>;
}
