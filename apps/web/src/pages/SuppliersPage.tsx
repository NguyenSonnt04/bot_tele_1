import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, RefreshCw } from 'lucide-react';
import { formatVnd } from '@bot/shared';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Switch } from '../components/ui/switch';
import { PageHeader, SurfaceCard } from '../components/ui';
import { apiFetch } from '../lib/api';

type Supplier = { id: number; name: string; endpoint: string; lowBalanceVnd: number; isActive: boolean };
type Data = { suppliers: Supplier[]; endpoints: Record<string, string> };

function WalletBalance({ supplier }: { supplier: Supplier }) {
  const balance = useQuery({
    queryKey: ['supplier-balance', supplier.id],
    queryFn: () => apiFetch<{ balanceVnd: number | string; low: boolean }>(`/admin/suppliers/${supplier.id}/balance`),
    refetchInterval: supplier.isActive ? 60_000 : false,
    retry: false,
  });
  return (
    <div className="flex items-center gap-2">
      <div aria-live="polite">
        {balance.isError ? <span className="text-destructive">Không đọc được số dư</span>
          : balance.data ? <>
            <span className="font-medium tabular-nums">{formatVnd(BigInt(balance.data.balanceVnd))}</span>
            {balance.data.low && <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">Số dư thấp</p>}
          </> : <span className="text-muted-foreground">Đang đọc số dư…</span>}
      </div>
      <Button type="button" variant="ghost" size="icon" title="Kiểm tra số dư" aria-label={`Kiểm tra số dư của ${supplier.name}`}
        disabled={balance.isFetching} onClick={() => balance.refetch()}>
        <RefreshCw className="size-4" />
      </Button>
    </div>
  );
}

function SupplierForm({ current, endpoints, botId, onClose }: {
  current: Supplier | null; endpoints: Record<string, string>; botId: string; onClose: () => void;
}) {
  const [connection, setConnection] = useState('');
  const custom = connection === 'custom';
  const [active, setActive] = useState(current?.isActive ?? true);
  const fixedWallet = current?.endpoint === 'https://nastele.online/api/partner';
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (form: FormData) => {
      const key = String(form.get('apiKey') ?? '').trim();
      const url = current ? `/admin/suppliers/${current.id}` : `/admin/suppliers?bot_id=${botId}`;
      return apiFetch<Supplier>(url, {
        method: current ? 'PATCH' : 'POST',
        body: JSON.stringify({
          name: String(form.get('name') ?? '').trim(), lowBalanceVnd: Number(form.get('lowBalance')),
          isActive: active, ...(key ? { apiKey: key } : {}),
          ...(!current && (custom
            ? { endpointUrl: String(form.get('endpointUrl') ?? '').trim() }
            : { endpointName: connection.slice('preset:'.length) })),
        }),
      });
    },
    onSuccess: supplier => {
      qc.invalidateQueries({ queryKey: ['suppliers', botId] });
      qc.invalidateQueries({ queryKey: ['supplier-choices', botId] });
      qc.invalidateQueries({ queryKey: ['supplier-balance', supplier.id] });
      onClose();
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(new FormData(event.currentTarget));
  }
  return <SurfaceCard className="p-4 sm:p-5">
    <form onSubmit={submit} className="space-y-4">
      <h2 className="text-base font-semibold">{current ? `Sửa kết nối ${current.name}` : 'Thêm kết nối'}</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1.5 text-sm">Tên shop<Input name="name" maxLength={100} required defaultValue={current?.name} /></label>
        <div className="grid gap-1.5 text-sm">
          <label htmlFor="supplier-endpoint">{current ? 'Địa chỉ API' : 'Kết nối API'}</label>
          {current ? <Input id="supplier-endpoint" value={current.endpoint} readOnly /> :
            <Select value={connection} onValueChange={setConnection}>
              <SelectTrigger id="supplier-endpoint" className="w-full"><SelectValue placeholder="Chọn shop hoặc nhập URL" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="custom">Shop khác · Nhập URL API</SelectItem>
                {Object.entries(endpoints).map(([name, url]) =>
                  <SelectItem value={'preset:' + name} key={name}>{name} · {new URL(url).hostname}</SelectItem>)}
              </SelectContent>
            </Select>}
        </div>
        {!current && custom && <label className="grid gap-1.5 text-sm md:col-span-2">URL gốc của API
          <Input name="endpointUrl" type="url" required maxLength={500} placeholder="https://shop.example/api" />
          <span className="text-xs text-muted-foreground">Dùng URL HTTPS của shop hỗ trợ API chung. Nếu shop dùng định dạng riêng, cần tích hợp theo tài liệu của shop.</span>
        </label>}
        <label className="grid gap-1.5 text-sm">API key
          <Input name="apiKey" type="password" autoComplete="new-password" maxLength={2000} required={!current} disabled={fixedWallet}
            placeholder={current ? 'Để trống để giữ key hiện tại' : undefined} />
          {fixedWallet && <span className="text-xs text-muted-foreground">Thêm kết nối Nastele mới nếu cần đổi API key.</span>}
        </label>
        <label className="grid gap-1.5 text-sm">Cảnh báo khi số dư dưới (₫)
          <Input name="lowBalance" min={0} max={Number.MAX_SAFE_INTEGER} type="number" required defaultValue={current?.lowBalanceVnd ?? 0} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={active} onCheckedChange={setActive} /> Cho phép đặt hàng</label>
      {save.isError && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="toolbarSecondary" size="toolbar" type="button" disabled={save.isPending} onClick={onClose}>Huỷ</Button>
        <Button variant="toolbarPrimary" size="toolbar" type="submit" disabled={save.isPending || (!current && !connection)}>
          {save.isPending ? 'Đang lưu…' : current ? 'Lưu thay đổi' : 'Kiểm tra và lưu'}
        </Button>
      </div>
    </form>
  </SurfaceCard>;
}

export function SuppliersPage() {
  const [params] = useSearchParams();
  const botId = params.get('bot_id') ?? '';
  return <SuppliersForBot key={botId} botId={botId} />;
}

function SuppliersForBot({ botId }: { botId: string }) {
  const [editing, setEditing] = useState<Supplier | null | undefined>(undefined);
  const { data, isPending, error } = useQuery({
    queryKey: ['suppliers', botId],
    queryFn: () => apiFetch<Data>(`/admin/suppliers?bot_id=${botId}`),
    enabled: Boolean(botId),
    retry: false,
  });

  return (
    <div className="space-y-4">
      <PageHeader title="Nguồn hàng API" subtitle="Nạp ví tại shop nguồn. Bot dùng số dư này để mua hàng sau khi xác nhận tiền khách."
        actions={data && editing === undefined ? <Button variant="toolbarPrimary" size="toolbar" onClick={() => setEditing(null)}>
          <Plus className="size-4" /> Thêm kết nối
        </Button> : undefined} />
      {!botId ? <p className="text-sm text-muted-foreground">Chọn bot để quản lý nguồn hàng.</p>
        : error ? <p role="alert" className="text-sm text-destructive">{error.message}</p>
        : isPending ? <div className="h-20 rounded-xl bg-muted motion-safe:animate-pulse" aria-label="Đang tải shop nguồn" />
        : data && <>
          {editing !== undefined && <SupplierForm key={editing?.id ?? 'new'} current={editing} endpoints={data.endpoints} botId={botId} onClose={() => setEditing(undefined)} />}
          {data.suppliers.length > 0 && <SurfaceCard className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Shop nguồn</th>
                  <th scope="col" className="px-4 py-3 font-medium">Số dư ví</th>
                  <th scope="col" className="px-4 py-3 font-medium">Ngưỡng cảnh báo</th>
                  <th scope="col" className="px-4 py-3 font-medium">Đặt hàng</th>
                  <th scope="col" className="px-4 py-3"><span className="sr-only">Thao tác</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.suppliers.map(shop => <tr key={shop.id}>
                  <td className="px-4 py-3"><div className="font-medium">{shop.name}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">{new URL(shop.endpoint).hostname}</div></td>
                  <td className="px-4 py-3"><WalletBalance supplier={shop} /></td>
                  <td className="px-4 py-3 tabular-nums">{shop.lowBalanceVnd ? formatVnd(shop.lowBalanceVnd) : 'Tắt'}</td>
                  <td className="px-4 py-3">{shop.isActive ? 'Đang bật' : 'Tạm dừng'}</td>
                  <td className="px-4 py-3 text-right"><Button variant="toolbarSecondary" size="toolbar" aria-label={`Sửa ${shop.name}`}
                    disabled={editing !== undefined} onClick={() => setEditing(shop)}><Pencil className="size-3.5" /> Sửa</Button></td>
                </tr>)}
              </tbody>
            </table>
          </SurfaceCard>}
          {!data.suppliers.length && editing === undefined &&
            <p className="text-sm text-muted-foreground">Thêm một shop nguồn để gắn mã hàng trong Sản phẩm &amp; kho.</p>}
        </>}
    </div>
  );
}
