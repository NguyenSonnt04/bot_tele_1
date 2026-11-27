import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, KeyRound, Plus, Star, Trash2 } from 'lucide-react';
import { StockMode, formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';

interface CategoryOption {
  id: number;
  name: string;
  iconEmoji: string | null;
}

interface ProductItem {
  id: number;
  categoryId: number;
  name: string;
  description: string | null;
  priceVnd: number;
  stockMode: StockMode;
  warrantyCode: string | null;
  warrantyHours: number;
  maxQuantityPerOrder: number;
  isFeatured: boolean;
  isActive: boolean;
  sortOrder: number;
  availableCount: number;
  reservedCount: number;
  soldCount: number;
  category: { id: number; name: string; iconEmoji: string | null };
  _count?: { restockSubscriptions: number };
}

export function ProductsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const categoryIdFilter = searchParams.get('category_id') ?? '';
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [form, setForm] = useState({
    categoryId: categoryIdFilter,
    name: '',
    description: '',
    priceVnd: '45000',
    stockMode: 'ACCOUNT_POOL' as StockMode,
    infiniteContent: '',
    warrantyCode: 'BH2D',
    warrantyHours: '48',
    isFeatured: false,
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['categories', botId],
    queryFn: () =>
      apiFetch<CategoryOption[]>(`/admin/categories?bot_id=${botId}`),
    enabled: Boolean(botId),
  });

  const { data: products = [], isLoading } = useQuery({
    queryKey: ['products', botId, categoryIdFilter, statusFilter, search],
    queryFn: () => {
      const qs = new URLSearchParams({ bot_id: botId });
      if (categoryIdFilter) qs.set('category_id', categoryIdFilter);
      if (statusFilter) qs.set('is_active', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<ProductItem[]>(`/admin/products?${qs.toString()}`);
    },
    enabled: Boolean(botId),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        botId: Number(botId),
        categoryId: Number(form.categoryId || categories[0]?.id),
        name: form.name,
        description: form.description || null,
        priceVnd: Number(form.priceVnd),
        stockMode: form.stockMode,
        infiniteContent:
          form.stockMode === 'INFINITE' ? form.infiniteContent : null,
        warrantyCode: form.warrantyCode || null,
        warrantyHours: Number(form.warrantyHours) || 0,
        isFeatured: form.isFeatured,
      };
      if (editingId) {
        return apiFetch(`/admin/products/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch('/admin/products', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] });
      setShowForm(false);
      setEditingId(null);
      setNotice('Đã lưu sản phẩm.');
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Lỗi lưu'),
  });

  const patchMutation = useMutation({
    mutationFn: (p: { id: number; body: Record<string, unknown> }) =>
      apiFetch(`/admin/products/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify(p.body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });

  const restockMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ message: string }>(`/admin/products/${id}/notify-restock`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['products'] });
      setNotice(res.message);
    },
    onError: (err) =>
      setNotice(err instanceof Error ? err.message : 'Không thể gửi báo hàng'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/admin/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] });
      setNotice('Đã xoá / lưu trữ sản phẩm.');
    },
  });

  const setCategoryFilter = (val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set('category_id', val);
    else next.delete('category_id');
    setSearchParams(next);
  };

  const openEdit = (p: ProductItem) => {
    setEditingId(p.id);
    setForm({
      categoryId: String(p.categoryId),
      name: p.name,
      description: p.description ?? '',
      priceVnd: String(p.priceVnd),
      stockMode: p.stockMode,
      infiniteContent: '',
      warrantyCode: p.warrantyCode ?? '',
      warrantyHours: String(p.warrantyHours),
      isFeatured: p.isFeatured,
    });
    setShowForm(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMutation.mutate();
  };

  if (!botId) {
    return <div className="text-sm text-slate-500">Chọn Bot để xem Sản phẩm.</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Quản lý Sản phẩm</h1>
          <p className="text-sm text-slate-500">
            Ghim ★ để hiện trên Menu chính Bot, bấm Tài khoản để nạp kho user:pass.
          </p>
        </div>
        <button
          onClick={() => {
            setEditingId(null);
            setForm({
              categoryId: categoryIdFilter || String(categories[0]?.id ?? ''),
              name: '',
              description: '',
              priceVnd: '45000',
              stockMode: 'ACCOUNT_POOL',
              infiniteContent: '',
              warrantyCode: 'BH2D',
              warrantyHours: '48',
              isFeatured: false,
            });
            setShowForm(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Thêm sản phẩm
        </button>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 text-sm flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="text-xs underline cursor-pointer">
            Đóng
          </button>
        </div>
      )}

      {/* Filter bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center gap-3">
        <select
          value={categoryIdFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="">Tất cả danh mục</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.iconEmoji} {c.name}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="">Mọi trạng thái</option>
          <option value="true">Đang bật bán</option>
          <option value="false">Đang tắt</option>
        </select>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm theo tên sản phẩm..."
          className="flex-1 min-w-[200px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-xl border border-indigo-200 p-5 grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          <div>
            <label className="text-xs font-medium text-slate-600">Danh mục *</label>
            <select
              required
              value={form.categoryId}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.iconEmoji} {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="text-xs font-medium text-slate-600">Tên sản phẩm *</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Ví dụ: ChatGPT Business Offer Gmail BH2D"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Giá (VND) *</label>
            <input
              required
              type="number"
              min={1}
              value={form.priceVnd}
              onChange={(e) => setForm({ ...form, priceVnd: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Chế độ kho</label>
            <select
              value={form.stockMode}
              onChange={(e) =>
                setForm({ ...form, stockMode: e.target.value as StockMode })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="ACCOUNT_POOL">Kho tài khoản 1-1 (user:pass)</option>
              <option value="INFINITE">Kho vô hạn (∞ — giao nội dung cố định)</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-medium text-slate-600">Mã BH</label>
              <input
                value={form.warrantyCode}
                onChange={(e) => setForm({ ...form, warrantyCode: e.target.value })}
                placeholder="BH2D / BHF"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">Số giờ BH</label>
              <input
                type="number"
                min={0}
                value={form.warrantyHours}
                onChange={(e) => setForm({ ...form, warrantyHours: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="md:col-span-3">
            <label className="text-xs font-medium text-slate-600">Mô tả sản phẩm</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"
            />
          </div>
          {form.stockMode === 'INFINITE' && (
            <div className="md:col-span-3">
              <label className="text-xs font-medium text-slate-600">
                Nội dung giao hàng cho kho vô hạn (∞)
              </label>
              <textarea
                rows={3}
                value={form.infiniteContent}
                onChange={(e) =>
                  setForm({ ...form, infiniteContent: e.target.value })
                }
                placeholder="Link tải / Key bản quyền / Hướng dẫn..."
                className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm font-mono text-xs"
              />
            </div>
          )}
          <div className="md:col-span-3 flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isFeatured}
                onChange={(e) =>
                  setForm({ ...form, isFeatured: e.target.checked })
                }
              />
              Ghim nổi bật ★ ra Menu chính Bot
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="submit"
                disabled={saveMutation.isPending}
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium cursor-pointer"
              >
                {editingId ? 'Cập nhật' : 'Tạo sản phẩm'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Sản phẩm</th>
              <th className="px-4 py-3">Giá VND</th>
              <th className="px-4 py-3">Kho hàng (Còn / Đã bán)</th>
              <th className="px-4 py-3 text-center">Ghim ★</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                  Đang tải...
                </td>
              </tr>
            ) : products.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                  Chưa có sản phẩm nào.
                </td>
              </tr>
            ) : (
              products.map((p) => (
                <tr key={p.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <div className="font-medium text-sm text-slate-900">
                      #{p.id} · {p.name}
                    </div>
                    <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                      <span>
                        {p.category.iconEmoji} {p.category.name}
                      </span>
                      {p.warrantyCode && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                          {p.warrantyCode} ({p.warrantyHours}h)
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-slate-900 whitespace-nowrap">
                    {formatVnd(p.priceVnd)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {p.stockMode === 'INFINITE' ? (
                      <span className="px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700 text-xs font-semibold">
                        Kho vô hạn ∞
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <span
                          className={`px-2 py-0.5 rounded-full ${
                            p.availableCount > 0
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          Còn {p.availableCount}
                        </span>
                        {p.reservedCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
                            Giữ {p.reservedCount}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                          Đã bán {p.soldCount}
                        </span>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <button
                      onClick={() =>
                        patchMutation.mutate({
                          id: p.id,
                          body: { isFeatured: !p.isFeatured },
                        })
                      }
                      className="cursor-pointer"
                      title="Ghim ra menu chính"
                    >
                      <Star
                        className={`w-4 h-4 inline ${
                          p.isFeatured
                            ? 'fill-amber-400 text-amber-400'
                            : 'text-slate-300'
                        }`}
                      />
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() =>
                        patchMutation.mutate({
                          id: p.id,
                          body: { isActive: !p.isActive },
                        })
                      }
                      className={`px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer ${
                        p.isActive
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {p.isActive ? 'Bật' : 'Tắt'}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      onClick={() => {
                        const waitCnt = p._count?.restockSubscriptions ?? 0;
                        if (
                          window.confirm(
                            `Gửi thông báo hàng về cho ${waitCnt} khách đang đăng ký chờ sản phẩm "${p.name}"?`,
                          )
                        ) {
                          restockMutation.mutate(p.id);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 text-amber-700 hover:bg-amber-100 text-xs font-medium cursor-pointer"
                      title="Gửi báo hàng về"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      {p._count?.restockSubscriptions ?? 0}
                    </button>
                    {p.stockMode === 'ACCOUNT_POOL' && (
                      <Link
                        to={`/admin/products/${p.id}/accounts?bot_id=${botId}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-medium"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        Tài khoản
                      </Link>
                    )}
                    <button
                      onClick={() => openEdit(p)}
                      className="px-2.5 py-1 rounded-md border border-slate-300 hover:bg-slate-100 text-xs cursor-pointer"
                    >
                      Sửa
                    </button>
                    <button
                      onClick={() => {
                        if (window.confirm(`Xoá sản phẩm "${p.name}"?`)) {
                          deleteMutation.mutate(p.id);
                        }
                      }}
                      className="px-2 py-1 rounded-md text-red-600 hover:bg-red-50 text-xs cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 inline" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
