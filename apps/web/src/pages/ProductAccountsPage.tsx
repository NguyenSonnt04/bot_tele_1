import { Button } from '../components/ui/button';
import { useRestockOptions, type RestockResult } from '../components/RestockOptions';
import { FormEvent, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Eye, EyeOff, Search, Trash2 } from 'lucide-react';
import { AccountStatus, PlanEntitlements } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  INPUT_CLS,
  NoticeBanner,
  SELECT_CLS,
  SurfaceCard,
} from '../components/ui';

interface AccountsResponse {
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

export function ProductAccountsPage() {
  const { productId } = useParams();
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [singleCred, setSingleCred] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [checkDuplicate, setCheckDuplicate] = useState(true);
  const restock = useRestockOptions(productId ?? '', 'import');

  const [revealed, setRevealed] = useState<Record<number, string>>({});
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

  const { data, isLoading } = useQuery({
    queryKey: ['product-accounts', productId, statusFilter, search, page],
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), pageSize: '50' });
      if (statusFilter) qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<AccountsResponse>(
        `/admin/products/${productId}/accounts?${qs.toString()}`,
      );
    },
    enabled: Boolean(productId),
  });

  const addSingleMutation = useMutation({
    mutationFn: () =>
      apiFetch<RestockResult>(`/admin/products/${productId}/accounts`, {
        method: 'POST',
        body: JSON.stringify({
          credential: singleCred,
          checkDuplicate,
          ...restock.payload,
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
          checkDuplicate,
          ...restock.payload,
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
    mutationFn: (id: number) =>
      apiFetch(`/admin/accounts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product-accounts', productId] });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Không thể xoá', tone: 'error' }),
  });

  const handleReveal = async (id: number) => {
    if (revealed[id]) {
      const next = { ...revealed };
      delete next[id];
      setRevealed(next);
      return;
    }
    try {
      const res = await apiFetch<{ credential: string }>(
        `/admin/accounts/${id}/reveal`,
      );
      setRevealed((prev) => ({ ...prev, [id]: res.credential }));
    } catch (err) {
      setNotice({ msg: err instanceof Error ? err.message : 'Không thể giải mã', tone: 'error' });
    }
  };

  const handleSingleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (singleCred.trim()) addSingleMutation.mutate();
  };

  const handleBulkSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (bulkText.trim()) bulkMutation.mutate();
  };

  const s = data?.summary;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Link
          to={`/admin/products${botId ? `?bot_id=${botId}` : ''}`}
          className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg border border-neutral-200 bg-white text-[#1c2220] transition hover:bg-neutral-100 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#1c2220] dark:text-white">
            Kho tài khoản: {data?.product.name ?? `#${productId}`}
          </h1>
          <p className="text-xs text-[#64706c] dark:text-slate-400">
            Mã hóa AES-256-GCM · Kiểm tra trùng HMAC-SHA256 · Xem rõ ghi Audit log
          </p>
        </div>
      </div>

      {/* 4 Stock KPI Cards */}
      <div className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
        {[
          { label: 'Còn lại', val: s?.available ?? 0, tone: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Đang giữ', val: s?.reserved ?? 0, tone: 'text-amber-600 dark:text-amber-400' },
          {
            label: 'Đã bán',
            val: s?.sold ?? 0,
            sub:
              (s?.warrantyReplaced ?? 0) > 0 || (s?.defective ?? 0) > 0
                ? `Đổi BH: ${s?.warrantyReplaced ?? 0} · Lỗi: ${s?.defective ?? 0}`
                : undefined,
            tone: 'text-primary-600 dark:text-primary-400',
          },
          { label: 'Tổng cộng', val: s?.total ?? 0, tone: 'text-[#1c2220] dark:text-white' },
        ].map((card) => (
          <SurfaceCard key={card.label} className="p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              {card.label}
            </div>
            <div className={`mt-1 text-2xl font-bold ${card.tone}`}>
              {card.val}
            </div>
            {card.sub && (
              <div className="mt-1 text-[11px] text-[#64706c]">{card.sub}</div>
            )}
          </SurfaceCard>
        ))}
      </div>

      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      <SurfaceCard className="space-y-3 p-5">
        <h2 className="text-sm font-semibold">Báo hàng về khi thêm một hoặc nhiều tài khoản</h2>
        {restock.controls}
      </SurfaceCard>

      {/* Single & Bulk Import */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SurfaceCard className="p-5">
          <form onSubmit={handleSingleSubmit} className="space-y-3">
            <div className="text-sm font-semibold text-[#252b31] dark:text-white">
              Thêm 1 tài khoản (hỗ trợ nhiều dòng / cookie)
            </div>
            <textarea
              rows={4}
              value={singleCred}
              onChange={(e) => setSingleCred(e.target.value)}
              placeholder="mail@domain.com:matkhau123"
              className={`${INPUT_CLS} font-mono text-xs`}
            />
            <Button size="toolbar" variant="toolbarPrimary"
              type="submit"
              disabled={addSingleMutation.isPending || !restock.ready}
            >
              Thêm 1 tài khoản
            </Button>
          </form>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <form onSubmit={handleBulkSubmit} className="space-y-3">
            <div className="text-sm font-semibold text-[#252b31] dark:text-white">
              Thêm tài khoản hàng loạt (mỗi dòng 1 tài khoản)
            </div>
            <textarea
              rows={4}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={'acc1@gmail.com:pass1\nacc2@gmail.com:pass2\nacc3@gmail.com:pass3'}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 text-xs text-[#6d7878] dark:text-slate-300">
                <label
                  className={`flex items-center gap-2 ${
                    canCheckDuplicate
                      ? 'cursor-pointer'
                      : 'cursor-not-allowed opacity-60'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={canCheckDuplicate ? checkDuplicate : false}
                    disabled={!canCheckDuplicate}
                    onChange={(e) => setCheckDuplicate(e.target.checked)}
                    className="accent-primary-500"
                  />
                  <span>Kiểm tra trùng trước khi thêm</span>
                  {!canCheckDuplicate && (
                    <Link
                      to={`/admin/account/subscription${botId ? `?bot_id=${botId}` : ''}`}
                      className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:underline dark:bg-amber-500/20 dark:text-amber-300"
                    >
                      Cần gói BASIC+
                    </Link>
                  )}
                </label>
              </div>
              <Button size="toolbar" variant="toolbarPrimary"
                type="submit"
                disabled={bulkMutation.isPending || !restock.ready}
              >
                {bulkMutation.isPending ? 'Đang nạp...' : 'Nạp hàng loạt'}
              </Button>
            </div>
          </form>
        </SurfaceCard>
      </div>

      {/* Table */}
      <SurfaceCard className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2.5 border-b border-neutral-200 p-3.5 dark:border-white/[0.07]">
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className={SELECT_CLS}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="AVAILABLE">Còn lại (AVAILABLE)</option>
            <option value="RESERVED">Đang giữ (RESERVED)</option>
            <option value="SOLD">Đã bán (SOLD)</option>
            <option value="WARRANTY_REPLACED">Đổi bảo hành</option>
            <option value="DEFECTIVE">Lỗi / Cách ly</option>
          </select>
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa39f]" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm theo email / username..."
              className={`${INPUT_CLS} h-8.5 pl-8.5`}
            />
          </div>
          <span className="text-xs text-[#64706c]">
            50 / trang · Tổng {data?.pagination.total ?? 0}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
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
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Đang tải kho...
                  </td>
                </tr>
              ) : (data?.items.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Chưa có dòng tài khoản nào.
                  </td>
                </tr>
              ) : (
                data?.items.map((acc) => (
                  <tr
                    key={acc.id}
                    className="border-t border-neutral-100 transition hover:bg-neutral-50 dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-[#64706c]">
                      #{acc.id}
                    </td>
                    <td className="max-w-md break-all px-4 py-3 font-mono text-xs text-[#1c2220] dark:text-slate-200">
                      {(acc.canReveal && revealed[acc.id]) || acc.maskedCredential}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[acc.status]}`}
                      >
                        {STATUS_LABEL[acc.status]}
                      </span>
                      {acc.defectReason && (
                        <div className="mt-0.5 text-[11px] text-red-500">
                          {acc.defectReason}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#64706c]">
                      {acc.orderCode ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                      <div>Thêm: {new Date(acc.createdAt).toLocaleString('vi-VN')}</div>
                      {acc.soldAt && (
                        <div className="text-primary-600 dark:text-primary-400">
                          Bán: {new Date(acc.soldAt).toLocaleString('vi-VN')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                      {acc.canReveal && <Button type="button" variant="outline" size="icon"
                        onClick={() => handleReveal(acc.id)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 bg-white text-[#64706c] transition hover:bg-neutral-100 hover:text-[#1c2220] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 cursor-pointer"
                        title={revealed[acc.id] ? 'Ẩn' : 'Xem rõ (ghi log)'}
                      >
                        {revealed[acc.id] ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </Button>}
                      {acc.canReveal && revealed[acc.id] && (
                        <button
                          onClick={() => {
                            void navigator.clipboard.writeText(revealed[acc.id]);
                            setNotice({ msg: `Đã sao chép tài khoản #${acc.id}`, tone: 'info' });
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 bg-white text-[#64706c] transition hover:bg-neutral-100 hover:text-[#1c2220] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 cursor-pointer"
                          title="Sao chép"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {acc.status === 'AVAILABLE' && (
                        <button
                          onClick={() => {
                            if (window.confirm(`Xoá tài khoản #${acc.id} khỏi kho?`)) {
                              deleteMutation.mutate(acc.id);
                            }
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#8b9490] transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
                          title="Xoá khỏi kho"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {(data?.pagination.totalPages ?? 1) > 1 && (
          <div className="flex items-center justify-between border-t border-neutral-200 px-4 py-3 text-xs text-[#64706c] dark:border-white/[0.07]">
            <span>
              Trang {data?.pagination.page} / {data?.pagination.totalPages}
            </span>
            <div className="space-x-1.5">
              <Button size="toolbar" variant="toolbarSecondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Trước
              </Button>
              <Button size="toolbar" variant="toolbarSecondary"
                disabled={page >= (data?.pagination.totalPages ?? 1)}
                onClick={() => setPage((p) => p + 1)}
              >
                Sau
              </Button>
            </div>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
