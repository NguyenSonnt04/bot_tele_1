import { FormEvent, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, Eye, EyeOff, Trash2 } from 'lucide-react';
import { AccountStatus } from '@bot/shared';
import { apiFetch } from '../lib/api';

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
    searchHint: string;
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
  AVAILABLE: 'bg-emerald-100 text-emerald-700',
  RESERVED: 'bg-amber-100 text-amber-700',
  SOLD: 'bg-indigo-100 text-indigo-700',
  WARRANTY_REPLACED: 'bg-purple-100 text-purple-700',
  DEFECTIVE: 'bg-red-100 text-red-700',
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
  const [notifyRestock, setNotifyRestock] = useState(false);

  const [revealed, setRevealed] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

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
      apiFetch(`/admin/products/${productId}/accounts`, {
        method: 'POST',
        body: JSON.stringify({
          credential: singleCred,
          checkDuplicate,
          notifyRestock,
        }),
      }),
    onSuccess: () => {
      setSingleCred('');
      setNotice('Đã thêm 1 tài khoản mới vào kho.');
      qc.invalidateQueries({ queryKey: ['product-accounts', productId] });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Lỗi thêm'),
  });

  const bulkMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ message: string }>(`/admin/products/${productId}/accounts/bulk`, {
        method: 'POST',
        body: JSON.stringify({
          rawText: bulkText,
          checkDuplicate,
          notifyRestock,
        }),
      }),
    onSuccess: (res) => {
      setBulkText('');
      setNotice(res.message);
      qc.invalidateQueries({ queryKey: ['product-accounts', productId] });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Lỗi nạp lô'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/admin/accounts/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product-accounts', productId] });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Không thể xoá'),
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
      setNotice(err instanceof Error ? err.message : 'Không thể giải mã');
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
          className="p-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50"
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Kho tài khoản: {data?.product.name ?? `#${productId}`}
          </h1>
          <p className="text-sm text-slate-500">
            Mã hóa AES-256-GCM · Kiểm tra trùng HMAC-SHA256 · Xem rõ ghi nhật ký Audit
          </p>
        </div>
      </div>

      {/* 4 realtime stock KPI cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-emerald-200 p-4">
          <div className="text-xs text-emerald-700 font-medium">Còn lại (AVAILABLE)</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{s?.available ?? 0}</div>
        </div>
        <div className="bg-white rounded-xl border border-amber-200 p-4">
          <div className="text-xs text-amber-700 font-medium">Đang giữ (RESERVED)</div>
          <div className="text-2xl font-bold text-amber-700 mt-1">{s?.reserved ?? 0}</div>
        </div>
        <div className="bg-white rounded-xl border border-indigo-200 p-4">
          <div className="text-xs text-indigo-700 font-medium">Đã bán (SOLD)</div>
          <div className="text-2xl font-bold text-indigo-700 mt-1">{s?.sold ?? 0}</div>
          {((s?.warrantyReplaced ?? 0) > 0 || (s?.defective ?? 0) > 0) && (
            <div className="text-[11px] text-slate-500 mt-1">
              Đổi BH: {s?.warrantyReplaced ?? 0} · Lỗi: {s?.defective ?? 0}
            </div>
          )}
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-medium">Tổng cộng</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{s?.total ?? 0}</div>
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 text-sm flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="text-xs underline cursor-pointer">
            Đóng
          </button>
        </div>
      )}

      {/* Import forms */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={handleSingleSubmit}
          className="bg-white rounded-xl border border-slate-200 p-4 space-y-3"
        >
          <div className="font-semibold text-sm text-slate-900">
            Thêm 1 tài khoản (hỗ trợ nhiều dòng / cookie)
          </div>
          <textarea
            rows={4}
            value={singleCred}
            onChange={(e) => setSingleCred(e.target.value)}
            placeholder="mail@domain.com:matkhau123"
            className="w-full rounded-lg border border-slate-300 p-2.5 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={addSingleMutation.isPending}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
          >
            Thêm 1 tài khoản
          </button>
        </form>

        <form
          onSubmit={handleBulkSubmit}
          className="bg-white rounded-xl border border-slate-200 p-4 space-y-3"
        >
          <div className="font-semibold text-sm text-slate-900">
            Thêm tài khoản hàng loạt (mỗi dòng 1 tài khoản)
          </div>
          <textarea
            rows={4}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={'acc1@gmail.com:pass1\nacc2@gmail.com:pass2\nacc3@gmail.com:pass3'}
            className="w-full rounded-lg border border-slate-300 p-2.5 text-xs font-mono"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1 text-xs text-slate-700">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checkDuplicate}
                  onChange={(e) => setCheckDuplicate(e.target.checked)}
                />
                Kiểm tra tài khoản trùng trước khi thêm
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyRestock}
                  onChange={(e) => setNotifyRestock(e.target.checked)}
                />
                Gửi thông báo hàng về cho khách khi thêm tài khoản
              </label>
            </div>
            <button
              type="submit"
              disabled={bulkMutation.isPending}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
            >
              {bulkMutation.isPending ? 'Đang nạp...' : 'Nạp hàng loạt'}
            </button>
          </div>
        </form>
      </div>

      {/* Filter & table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm bg-white"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="AVAILABLE">Còn lại (AVAILABLE)</option>
            <option value="RESERVED">Đang giữ (RESERVED)</option>
            <option value="SOLD">Đã bán (SOLD)</option>
            <option value="WARRANTY_REPLACED">Đổi bảo hành</option>
            <option value="DEFECTIVE">Lỗi / Cách ly</option>
          </select>
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm theo email / username..."
            className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />
          <span className="text-xs text-slate-500">
            50 / trang · Tổng {data?.pagination.total ?? 0} dòng
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3">Tài khoản (che mặc định)</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Đơn hàng</th>
                <th className="px-4 py-3">Ngày thêm / bán</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                    Đang tải kho...
                  </td>
                </tr>
              ) : (data?.items.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                    Chưa có dòng tài khoản nào.
                  </td>
                </tr>
              ) : (
                data?.items.map((acc) => (
                  <tr key={acc.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-4 py-2.5 text-xs text-slate-500">#{acc.id}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-800 max-w-md break-all">
                      {revealed[acc.id] ?? acc.maskedCredential}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_BADGE[acc.status]}`}
                      >
                        {STATUS_LABEL[acc.status]}
                      </span>
                      {acc.defectReason && (
                        <div className="text-[11px] text-red-600 mt-0.5">
                          {acc.defectReason}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {acc.orderCode ?? '—'}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">
                      <div>Thêm: {new Date(acc.createdAt).toLocaleString('vi-VN')}</div>
                      {acc.soldAt && (
                        <div className="text-indigo-600">
                          Bán: {new Date(acc.soldAt).toLocaleString('vi-VN')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                      <button
                        onClick={() => handleReveal(acc.id)}
                        className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                        title={revealed[acc.id] ? 'Ẩn mật khẩu' : 'Xem rõ (ghi Audit log)'}
                      >
                        {revealed[acc.id] ? (
                          <EyeOff className="w-3.5 h-3.5 inline" />
                        ) : (
                          <Eye className="w-3.5 h-3.5 inline" />
                        )}
                      </button>
                      {revealed[acc.id] && (
                        <button
                          onClick={() => {
                            void navigator.clipboard.writeText(revealed[acc.id]);
                            setNotice(`Đã sao chép tài khoản #${acc.id}`);
                          }}
                          className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                          title="Sao chép"
                        >
                          <Copy className="w-3.5 h-3.5 inline" />
                        </button>
                      )}
                      {acc.status === 'AVAILABLE' && (
                        <button
                          onClick={() => {
                            if (window.confirm(`Xoá tài khoản #${acc.id} khỏi kho?`)) {
                              deleteMutation.mutate(acc.id);
                            }
                          }}
                          className="p-1.5 rounded text-red-600 hover:bg-red-50 cursor-pointer"
                          title="Xoá khỏi kho"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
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
          <div className="p-3 border-t border-slate-200 flex items-center justify-between text-xs">
            <span>
              Trang {data?.pagination.page} / {data?.pagination.totalPages}
            </span>
            <div className="space-x-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1 rounded border border-slate-300 disabled:opacity-40 cursor-pointer"
              >
                Trước
              </button>
              <button
                disabled={page >= (data?.pagination.totalPages ?? 1)}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 rounded border border-slate-300 disabled:opacity-40 cursor-pointer"
              >
                Sau
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
