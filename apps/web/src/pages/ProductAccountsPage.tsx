import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { botField, botInput } from '../components/bot-control-styles';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Button } from '../components/ui/button';
import { Switch } from '../components/ui/switch';
import { ImportDuplicateOptions } from '../components/ImportDuplicateOptions';
import { useRestockOptions, type RestockResult } from '../components/RestockOptions';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Checkbox } from 'radix-ui';
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  LockKeyhole,
  Minus,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import { defaultDuplicateOptions, duplicateConfigError, type AccountStatus, type PlanEntitlements } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  NoticeBanner,
  SurfaceCard,
} from '../components/ui';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../components/ui/dialog';

interface AccountsResponse {
  canViewSold: boolean;
  product: { id: number; botId: number; name: string; stockMode: string };
  summary: {
    available: number;
    reserved: number;
    sold: number;
    warrantyReplaced: number;
    defective: number;
    total: number;
  };
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  items: {
    id: number;
    status: AccountStatus;
    canReveal: boolean;
    canDelete: boolean;
    maskedCredential: string;
    orderId: number | null;
    orderCode: string | null;
    reservedUntil: string | null;
    defectReason: string | null;
    createdAt: string;
    soldAt: string | null;
  }[];
}

const STATUS_BADGE: Record<AccountStatus, string> = {
  AVAILABLE: 'bg-[#e8f7ef] text-[#24945f] dark:bg-emerald-500/15 dark:text-emerald-400',
  RESERVED: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  SOLD: 'bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-300',
  WARRANTY_REPLACED: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
  DEFECTIVE: 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400',
};

const STATUS_LABEL: Record<AccountStatus, string> = {
  AVAILABLE: 'Còn lại',
  RESERVED: 'Đang giữ',
  SOLD: 'Đã bán',
  WARRANTY_REPLACED: 'Đổi BH',
  DEFECTIVE: 'Lỗi / Cách ly',
};

type InventoryRow = AccountsResponse['items'][number];

function SelectionCheckbox({ label, checked, onChange }: {
  label: string;
  checked: boolean | 'indeterminate';
  onChange: (checked: boolean) => void;
}) {
  return (
    <Checkbox.Root
      aria-label={label}
      checked={checked}
      onCheckedChange={value => onChange(value === true)}
      className="grid size-4 cursor-pointer place-items-center rounded border border-input bg-background outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 data-[state=checked]:border-primary-500 data-[state=checked]:bg-primary-500 data-[state=indeterminate]:bg-primary-500"
    >
      <Checkbox.Indicator className="text-white">
        {checked === 'indeterminate' ? <Minus className="size-3" /> : <Check className="size-3" strokeWidth={3} />}
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}

export function ProductAccountsPage() {
  const { productId } = useParams();
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [removal, setRemoval] = useState<InventoryRow[]>([]);
  const [tableNotice, setTableNotice] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null);

  const [singleCred, setSingleCred] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [checkDuplicate, setCheckDuplicate] = useState(true);
  const [duplicateOptions, setDuplicateOptions] = useState(defaultDuplicateOptions);
  const restock = useRestockOptions(productId ?? '', 'import');

  const [revealed, setRevealed] = useState<Record<number, string>>({});
  const revealRequest = useRef<AbortController | null>(null);
  const [revealing, setRevealing] = useState(false);
  useEffect(() => {
    setRevealed({});
    setRevealing(false);
    setSelected([]);
    setRemoval([]);
    setTableNotice(null);
    return () => {
      revealRequest.current?.abort();
      revealRequest.current = null;
    };
  }, [botId, productId]);
  const [notice, setNotice] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const { data: me } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () =>
      apiFetch<{
        planCode?: string;
        planEntitlements?: PlanEntitlements;
      }>('/auth/me'),
  });
  const canCheckDuplicate = me?.planEntitlements?.duplicateCheck ?? true;

  const { data, isLoading, error } = useQuery({
    queryKey: ['product-accounts', productId, botId, statusFilter, search, page],
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({ page: String(page), pageSize: '50' });
      if (statusFilter) qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      const result = await apiFetch<AccountsResponse>(
        `/admin/products/${productId}/accounts?${qs.toString()}`, { signal },
      );
      if (String(result.product.botId) !== botId) throw new Error('Sản phẩm không thuộc bot đang chọn.');
      return result;
    },
    enabled: Boolean(productId && botId),
  });

  const duplicateEnabled = canCheckDuplicate && checkDuplicate;
  const restrictHistory = !data?.canViewSold &&
    (duplicateOptions.duplicateCriterion !== 'FULL' || !duplicateOptions.duplicateCaseSensitive);
  const effectiveOptions = (restrictHistory && duplicateOptions.duplicateScope === 'ALL') ||
    (!data?.canViewSold && duplicateOptions.duplicateScope === 'SOLD')
    ? { ...duplicateOptions, duplicateScope: 'UNSOLD' as const }
    : duplicateOptions;
  const configError = duplicateEnabled && duplicateConfigError(effectiveOptions);
  const { duplicateDelimiter, duplicateFieldIndex, duplicateJsonKey, duplicatePattern, ...baseOptions } = effectiveOptions;
  const importOptions = {
    checkDuplicate: duplicateEnabled,
    ...(duplicateEnabled && baseOptions),
    ...(duplicateEnabled && baseOptions.duplicateCriterion === 'FIELD' && { duplicateDelimiter, duplicateFieldIndex }),
    ...(duplicateEnabled && baseOptions.duplicateCriterion === 'JSON' && { duplicateJsonKey }),
    ...(duplicateEnabled && baseOptions.duplicateCriterion === 'REGEX' && { duplicatePattern }),
    ...restock.payload,
  };

  const addSingleMutation = useMutation({
    mutationFn: () =>
      apiFetch<RestockResult>(`/admin/products/${productId}/accounts`, {
        method: 'POST',
        body: JSON.stringify({
          credential: singleCred,
          ...importOptions,
        }),
      }),
    onSuccess: (res) => {
      setSingleCred('');
      setNotice({ msg: res.message, tone: res.warning ? 'info' : 'success' });
      qc.invalidateQueries({ queryKey: ['product-accounts', productId] });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi thêm', tone: 'error' }),
  });

  const bulkMutation = useMutation({
    mutationFn: () =>
      apiFetch<RestockResult>(`/admin/products/${productId}/accounts/bulk`, {
        method: 'POST',
        body: JSON.stringify({
          rawText: bulkText,
          ...importOptions,
        }),
      }),
    onSuccess: (res) => {
      setBulkText('');
      setNotice({ msg: res.message, tone: res.warning ? 'info' : 'success' });
      qc.invalidateQueries({ queryKey: ['product-accounts', productId] });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi nạp lô', tone: 'error' }),
  });

  const deleteMutation = useMutation({
    mutationFn: (ids: number[]) => apiFetch(`/admin/products/${productId}/accounts/bulk-delete`, {
      method: 'POST', body: JSON.stringify({ ids }),
    }),
    onSuccess: (_, ids) => {
      setRevealed(prev => {
        const next = { ...prev };
        for (const id of ids) delete next[id];
        return next;
      });
      setTableNotice({ msg: `Đã xóa ${ids.length} tài khoản khỏi kho.`, tone: 'success' });
      if (data && page > 1 && ids.length === data.items.length) setPage(page - 1);
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: err => setTableNotice({ msg: err instanceof Error ? err.message : 'Không thể xóa tài khoản.', tone: 'error' }),
    onSettled: () => {
      setRemoval([]);
      setSelected([]);
      qc.invalidateQueries({ queryKey: ['product-accounts', productId] });
    },
  });

  const toggleReveal = async (rows: InventoryRow[]) => {
    if (revealRequest.current) return;
    const ids = rows.filter(row => row.canReveal && !revealed[row.id]).map(row => row.id);
    if (!ids.length) {
      const next = { ...revealed };
      for (const row of rows) delete next[row.id];
      setRevealed(next);
      return;
    }
    const request = new AbortController();
    revealRequest.current = request;
    setRevealing(true);
    setTableNotice(null);
    try {
      const accounts = await apiFetch<{ id: number; credential: string }[]>(
        `/admin/products/${productId}/accounts/bulk-reveal`,
        { method: 'POST', body: JSON.stringify({ ids }), signal: request.signal, cache: 'no-store' },
      );
      if (request.signal.aborted) return;
      setRevealed(prev => ({ ...prev, ...Object.fromEntries(accounts.map(row => [row.id, row.credential])) }));
    } catch (err) {
      if (request.signal.aborted) return;
      setTableNotice({ msg: err instanceof Error ? err.message : 'Không thể giải mã', tone: 'error' });
      qc.invalidateQueries({ queryKey: ['product-accounts', productId] });
    } finally {
      if (revealRequest.current === request) {
        revealRequest.current = null;
        setRevealing(false);
      }
    }
  };

  const handleSingleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!configError && singleCred.trim()) addSingleMutation.mutate();
  };

  const handleBulkSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!configError && bulkText.trim()) bulkMutation.mutate();
  };

  if (error) return <p role="alert" className="text-destructive">{error.message}</p>;
  if (!data) return <p>Đang tải kho…</p>;
  const s = data.summary;
  const viewable = data.items.filter(row => row.canReveal);
  const allVisible = viewable.every(row => revealed[row.id]);
  const eligible = data.items.filter(row => row.canDelete);
  const chosen = eligible.filter(row => selected.includes(row.id));
  const showSelection = eligible.length > 0;
  const changePage = (next: number) => {
    revealRequest.current?.abort();
    revealRequest.current = null;
    setRevealing(false);
    setRevealed({});
    setPage(next);
    setSelected([]);
    setTableNotice(null);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <Link
          to={`/admin/products${botId ? `?bot_id=${botId}` : ''}`}
          className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-neutral-200 bg-white text-[#1c2220] transition hover:border-primary-300 hover:bg-primary-50 hover:text-primary-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:bg-primary-500/10"
          aria-label="Quay lại danh sách sản phẩm"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary-600 dark:text-primary-300">Sản phẩm & kho</div>
          <h1 className="mt-1 wrap-anywhere text-xl font-semibold tracking-[-0.025em] text-[#1c2220] sm:text-2xl dark:text-white">
            Kho tài khoản: {data.product.name}
          </h1>
          <p className="mt-1 text-xs text-[#64706c] dark:text-slate-400">
            Mã hóa AES-256-GCM · Mỗi lần xem rõ tài khoản đều được ghi vào nhật ký.
          </p>
        </div>
        <Dialog>
          <DialogTrigger asChild>
            <Button type="button" size="toolbar" variant="toolbarSecondary" className="col-start-2 justify-self-start sm:col-start-3 sm:self-center">
              <Settings2 aria-hidden="true" />
              Cấu hình nhập kho
            </Button>
          </DialogTrigger>
          <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-2xl border-border p-0 sm:max-w-[52rem]">
            <DialogHeader className="shrink-0 gap-1 border-b border-border px-5 py-4 pr-11 text-left">
              <DialogTitle className="text-base">Cấu hình nhập kho</DialogTitle>
              <DialogDescription>
                Áp dụng cho cả nhập lẻ và nhập hàng loạt trong lần mở trang này.
              </DialogDescription>
            </DialogHeader>
            <div className="thin-scroll min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 sm:px-5">
              <div className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <label id="duplicate-options-label" htmlFor="import-duplicates" className="block cursor-pointer text-sm font-semibold">
                    Kiểm tra tài khoản trùng trước khi thêm
                  </label>
                  <p id="import-duplicates-hint" className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Thời gian xử lý có thể lâu hơn khi kho có nhiều dữ liệu.
                    {!canCheckDuplicate && data.product.stockMode === 'ACCOUNT_POOL' && ' Kho bán riêng vẫn chặn tài khoản trùng dòng đầu.'}
                  </p>
                  {!canCheckDuplicate && (
                    <Link
                      to={`/admin/account/subscription?bot_id=${botId}`}
                      className="mt-1 inline-block text-xs font-medium text-primary-600 hover:underline dark:text-primary-300"
                    >
                      Cần gói BASIC trở lên
                    </Link>
                  )}
                </div>
                <Switch
                  id="import-duplicates"
                  aria-controls={canCheckDuplicate ? 'duplicate-options' : undefined}
                  aria-describedby="import-duplicates-hint"
                  checked={importOptions.checkDuplicate}
                  disabled={!canCheckDuplicate}
                  onCheckedChange={setCheckDuplicate}
                />
              </div>
              {canCheckDuplicate && (
                <ImportDuplicateOptions
                  enabled={duplicateEnabled}
                  value={effectiveOptions}
                  onChange={setDuplicateOptions}
                  restrictHistory={restrictHistory}
                  canViewSold={data.canViewSold}
                  privateStock={data.product.stockMode === 'ACCOUNT_POOL'}
                />
              )}
              <div className="border-t border-border">{restock.controls}</div>
            </div>
            <DialogFooter className="shrink-0 border-t border-border px-5 py-3">
              <DialogClose asChild>
                <Button type="button" size="toolbar" variant="toolbarPrimary" disabled={!!configError}>Xong</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
        {[
          { label: 'Còn lại', val: s.available, tone: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Đang giữ', val: s.reserved, tone: 'text-amber-600 dark:text-amber-400' },
          {
            label: 'Đã bán',
            val: s.sold,
            sub: s.warrantyReplaced > 0 || s.defective > 0 ? `Đổi BH: ${s.warrantyReplaced} · Lỗi: ${s.defective}` : undefined,
            tone: 'text-primary-600 dark:text-primary-400',
          },
          { label: 'Tổng cộng', val: s.total, tone: 'text-[#1c2220] dark:text-white' },
        ].map((card) => (
          <SurfaceCard key={card.label} className="p-4 sm:p-5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">{card.label}</div>
            <div className={`mt-1 text-2xl font-bold ${card.tone}`}>{card.val}</div>
            {card.sub && <div className="mt-1 text-[11px] text-[#64706c] dark:text-slate-400">{card.sub}</div>}
          </SurfaceCard>
        ))}
      </div>

      {notice && <NoticeBanner message={notice.msg} tone={notice.tone} onClose={() => setNotice(null)} />}
      {configError && <p role="alert" className="text-sm text-destructive">Mở Cấu hình nhập kho để sửa tùy chọn. {configError}</p>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SurfaceCard className="p-5">
          <form onSubmit={handleSingleSubmit} className="space-y-3">
            <div>
              <div className="text-sm font-semibold text-[#252b31] dark:text-white">Thêm 1 tài khoản</div>
              <p className="mt-1 text-xs text-[#64706c] dark:text-slate-400">Hỗ trợ nhiều dòng hoặc cookie trong một lần nhập.</p>
            </div>
            <Textarea
              rows={4}
              value={singleCred}
              onChange={(e) => setSingleCred(e.target.value)}
              placeholder="mail@domain.com:matkhau123"
              className={`${botField} field-sizing-fixed font-mono`}
            />
            <Button size="toolbar" variant="toolbarPrimary" type="submit" disabled={!!configError || addSingleMutation.isPending || !restock.ready}>
              {addSingleMutation.isPending ? 'Đang thêm...' : 'Thêm 1 tài khoản'}
            </Button>
          </form>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <form onSubmit={handleBulkSubmit} className="space-y-3">
            <div>
              <div className="text-sm font-semibold text-[#252b31] dark:text-white">Thêm tài khoản hàng loạt</div>
              <p className="mt-1 text-xs text-[#64706c] dark:text-slate-400">Mỗi dòng một tài khoản. Dòng trống sẽ được bỏ qua.</p>
            </div>
            <Textarea
              rows={4}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={'acc1@gmail.com:pass1\nacc2@gmail.com:pass2\nacc3@gmail.com:pass3'}
              className={`${botField} field-sizing-fixed font-mono`}
            />
            <Button size="toolbar" variant="toolbarPrimary" type="submit" disabled={!!configError || bulkMutation.isPending || !restock.ready}>
              {bulkMutation.isPending ? 'Đang nạp...' : 'Nạp hàng loạt'}
            </Button>
          </form>
        </SurfaceCard>
      </div>

      <Dialog open={removal.length > 0} onOpenChange={open => {
        if (!open && !deleteMutation.isPending) setRemoval([]);
      }}>
        <DialogContent className="rounded-2xl p-5 sm:max-w-md" showCloseButton={!deleteMutation.isPending}>
          <DialogHeader className="text-left">
            <DialogTitle className="pr-6 text-base">
              {removal.length === 1 ? `Xóa tài khoản #${removal[0].id}?` : `Xóa ${removal.length} tài khoản khỏi kho?`}
            </DialogTitle>
            <DialogDescription className="text-sm">
              Chỉ xóa tài khoản chưa bán của <strong>{data.product.name}</strong>. Thao tác này không thể hoàn tác.
            </DialogDescription>
          </DialogHeader>
          <div className="thin-scroll max-h-[35dvh] divide-y divide-border overflow-y-auto rounded-lg border border-border bg-muted/30 px-3">
            {removal.map(row => (
              <div key={row.id} className="flex items-center gap-3 py-2.5 text-xs">
                <span className="font-mono text-muted-foreground">#{row.id}</span>
                <span className="min-w-0 flex-1 truncate font-mono">{row.maskedCredential}</span>
                <span className="shrink-0 text-emerald-700 dark:text-emerald-400">Còn lại</span>
              </div>
            ))}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="toolbarSecondary" size="toolbar" disabled={deleteMutation.isPending}>Hủy</Button>
            </DialogClose>
            <Button type="button" variant="destructive" size="toolbar" className="cursor-pointer px-3 font-semibold"
              disabled={deleteMutation.isPending || !removal.length}
              onClick={() => deleteMutation.mutate(removal.map(row => row.id))}>
              <Trash2 />{deleteMutation.isPending ? 'Đang xóa…' : `Xóa ${removal.length} tài khoản`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {tableNotice && <NoticeBanner message={tableNotice.msg} tone={tableNotice.tone} onClose={() => setTableNotice(null)} />}
      <SurfaceCard className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2.5 border-b border-neutral-200 bg-neutral-50/70 p-3.5 dark:border-white/[0.07] dark:bg-white/[0.02]">
          <Select value={statusFilter || 'all'} onValueChange={value => {
            setStatusFilter(value === 'all' ? '' : value);
            changePage(1);
          }}>
            <SelectTrigger size="sm" aria-label="Trạng thái tài khoản" className="sm:w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả trạng thái</SelectItem>
              <SelectItem value="AVAILABLE">Còn lại (AVAILABLE)</SelectItem>
              <SelectItem value="RESERVED">Đang giữ (RESERVED)</SelectItem>
              <SelectItem value="SOLD">Đã bán (SOLD)</SelectItem>
              <SelectItem value="WARRANTY_REPLACED">Đổi bảo hành</SelectItem>
              <SelectItem value="DEFECTIVE">Lỗi / Cách ly</SelectItem>
            </SelectContent>
          </Select>
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa39f]" />
            <Input
              value={search}
              onChange={(e) => { setSearch(e.target.value); changePage(1); }}
              placeholder="Tìm theo email / username..."
              className={`${botInput} pl-8.5`}
            />
          </div>
          {viewable.length > 0 && (
            <Button type="button" size="toolbar" variant="toolbarSecondary" disabled={revealing}
              title={allVisible ? 'Ẩn nội dung tài khoản trên trang này' : `Hiện ${viewable.length} tài khoản được phép xem trên trang này và ghi nhật ký`}
              onClick={() => toggleReveal(viewable)}>
              {allVisible ? <EyeOff /> : <Eye />}
              {allVisible ? 'Ẩn tất cả' : 'Hiện tất cả'}
            </Button>
          )}
          {chosen.length > 0 ? (
            <>
              <Button type="button" size="toolbar" variant="toolbarSecondary" onClick={() => setSelected([])}>Bỏ chọn</Button>
              <Button type="button" size="toolbar" variant="destructive" className="cursor-pointer px-3 font-semibold"
                onClick={() => setRemoval(chosen)}>
                <Trash2 /> Xóa đã chọn ({chosen.length})
              </Button>
            </>
          ) : (
            <span className="text-xs text-[#64706c] dark:text-slate-400">50 / trang · Tổng {data.pagination.total}</span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                {showSelection && (
                  <th className="w-10 py-3 pl-4">
                    <SelectionCheckbox label="Chọn tất cả tài khoản có thể xóa trên trang này"
                      checked={chosen.length === eligible.length || (chosen.length ? 'indeterminate' : false)}
                      onChange={checked => setSelected(checked ? eligible.map(row => row.id) : [])} />
                  </th>
                )}
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3">Tài khoản</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Đơn hàng</th>
                <th className="px-4 py-3">Ngày thêm / bán</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">Đang tải kho...</td></tr>
              ) : data.items.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">Chưa có dòng tài khoản nào.</td></tr>
              ) : (
                data.items.map((acc) => (
                  <tr key={acc.id} className="border-t border-neutral-100 transition hover:bg-neutral-50 dark:border-white/[0.06] dark:hover:bg-white/[0.02]">
                    {showSelection && (
                      <td className="py-3 pl-4">
                        {acc.canDelete && <SelectionCheckbox label={`Chọn tài khoản #${acc.id}`}
                          checked={selected.includes(acc.id)}
                          onChange={checked => setSelected(prev => checked ? [...prev, acc.id] : prev.filter(id => id !== acc.id))} />}
                      </td>
                    )}
                    <td className="px-4 py-3 font-mono text-xs text-[#64706c]">#{acc.id}</td>
                    <td className="max-w-md break-all px-4 py-3 font-mono text-xs text-[#1c2220] dark:text-slate-200">{(acc.canReveal && revealed[acc.id]) || acc.maskedCredential}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[acc.status]}`}>{STATUS_LABEL[acc.status]}</span>
                      {acc.defectReason && <div className="mt-0.5 text-[11px] text-red-500">{acc.defectReason}</div>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#64706c]">{acc.orderCode ?? '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-[#64706c]">
                      <div>Thêm: {new Date(acc.createdAt).toLocaleString('vi-VN')}</div>
                      {acc.soldAt && <div className="text-primary-600 dark:text-primary-400">Bán: {new Date(acc.soldAt).toLocaleString('vi-VN')}</div>}
                    </td>
                    <td className="space-x-1 whitespace-nowrap px-4 py-3 text-right">
                      {acc.canReveal && <Button type="button" variant="toolbarSecondary" size="icon-sm" disabled={revealing}
                        onClick={() => toggleReveal([acc])} className="text-[#64706c] hover:text-[#1c2220] dark:text-slate-300"
                        aria-label={`${revealed[acc.id] ? 'Ẩn' : 'Hiện'} tài khoản #${acc.id}`}
                        title={revealed[acc.id] ? 'Ẩn' : 'Xem rõ (ghi log)'}>{revealed[acc.id] ? <EyeOff /> : <Eye />}</Button>}
                      {acc.canReveal && revealed[acc.id] && <Button size="icon-sm" variant="toolbarSecondary" onClick={() => { void navigator.clipboard.writeText(revealed[acc.id]); setNotice({ msg: `Đã sao chép tài khoản #${acc.id}`, tone: 'info' }); }} className="text-[#64706c] hover:text-[#1c2220] dark:text-slate-300" title="Sao chép"><Copy className="h-3.5 w-3.5" /></Button>}
                      {acc.canDelete ? (
                        <Button type="button" size="icon-sm" variant="toolbarSecondary" onClick={() => setRemoval([acc])}
                          className="text-red-600 hover:border-red-200 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                          aria-label={`Xóa tài khoản #${acc.id}`} title="Xóa khỏi kho"><Trash2 /></Button>
                      ) : (
                        <span role="img" aria-label={`Khóa xóa tài khoản #${acc.id}`}
                          title={acc.status === 'AVAILABLE' ? 'Tài khoản đã gắn với đơn hàng, không thể xóa' : `${STATUS_LABEL[acc.status]} · Không thể xóa`}
                          className="inline-flex size-8 cursor-not-allowed items-center justify-center rounded-lg border border-border bg-muted/40 align-middle text-muted-foreground">
                          <LockKeyhole className="size-3.5" />
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {(data.pagination.totalPages ?? 1) > 1 && (
          <div className="flex items-center justify-between border-t border-neutral-200 px-4 py-3 text-xs text-[#64706c] dark:border-white/[0.07]">
            <span>Trang {data.pagination.page} / {data.pagination.totalPages}</span>
            <div className="space-x-1.5">
              <Button size="toolbar" variant="toolbarSecondary" disabled={page <= 1} onClick={() => changePage(page - 1)}>Trước</Button>
              <Button size="toolbar" variant="toolbarSecondary" disabled={page >= data.pagination.totalPages} onClick={() => changePage(page + 1)}>Sau</Button>
            </div>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
