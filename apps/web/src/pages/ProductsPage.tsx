import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, KeyRound, PackagePlus, Pencil, Plus, Search, Star, Trash2, X } from 'lucide-react';
import { StockMode, formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  BTN_PRIMARY,
  INPUT_CLS,
  Modal,
  NoticeBanner,
  PageHeader,
  SELECT_CLS,
  SurfaceCard,
  ToggleSwitch,
} from '../components/ui';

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
  const [notice, setNotice] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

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

  const activeCategory = categories.find(
    (c) => String(c.id) === categoryIdFilter,
  );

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
      setNotice({ msg: 'Đã lưu sản phẩm thành công.', tone: 'success' });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi lưu', tone: 'error' }),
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
      setNotice({ msg: res.message, tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Không thể gửi báo hàng',
        tone: 'error',
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/admin/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] });
      setNotice({ msg: 'Đã xoá / lưu trữ sản phẩm.', tone: 'info' });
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
    return (
      <SurfaceCard className="p-8 text-center text-sm text-slate-500">
        Chọn Bot để quản lý Sản phẩm.
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quản lý Sản phẩm"
        subtitle="Ghim ★ để hiện trên Menu chính Bot, bấm Tài khoản để nạp kho user:pass tự động."
        actions={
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
            className={BTN_PRIMARY}
          >
            <Plus className="h-4 w-4" />
            Thêm sản phẩm
          </button>
        }
      />

      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      {/* Filter Bar */}
      <SurfaceCard className="p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={categoryIdFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className={SELECT_CLS}
          >
            <option value="">Tất cả danh mục</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.iconEmoji ? `${c.iconEmoji} ` : ''}{c.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={SELECT_CLS}
          >
            <option value="">Mọi trạng thái</option>
            <option value="true">Đang bật bán</option>
            <option value="false">Đang tắt</option>
          </select>

          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa39f]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo tên sản phẩm..."
              className={`${INPUT_CLS} h-8.5 pl-8.5`}
            />
          </div>
        </div>

        {activeCategory && (
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
              Danh mục: {activeCategory.iconEmoji ? `${activeCategory.iconEmoji} ` : ''}{activeCategory.name}
              <button
                onClick={() => setCategoryFilter('')}
                className="rounded-full p-0.5 hover:bg-primary-200/60 cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          </div>
        )}
      </SurfaceCard>

      {/* Create / Edit Modal */}
      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title={editingId ? 'Chỉnh sửa sản phẩm' : 'Thêm sản phẩm mới'}
        subtitle="Thiết lập giá bán, chế độ kho tài khoản 1-1 hoặc kho vô hạn và chính sách bảo hành."
        icon={<PackagePlus className="h-4.5 w-4.5" />}
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1c2220] dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isFeatured}
                onChange={(e) =>
                  setForm({ ...form, isFeatured: e.target.checked })
                }
                className="h-4 w-4 rounded accent-primary-500"
              />
              Ghim nổi bật ★ ra Menu chính Bot
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="inline-flex h-8.5 items-center rounded-lg border border-[#e3e1db] bg-white px-3.5 text-xs font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="submit"
                form="product-modal-form"
                disabled={saveMutation.isPending}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-primary-500 px-4 text-xs font-semibold text-white transition hover:bg-primary-600 disabled:opacity-50 cursor-pointer"
              >
                {editingId ? 'Cập nhật' : 'Tạo sản phẩm'}
              </button>
            </div>
          </>
        }
      >
        <form
          id="product-modal-form"
          onSubmit={handleSubmit}
          className="grid grid-cols-1 gap-3.5 md:grid-cols-3"
        >
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
              Danh mục <span className="text-red-500">*</span>
            </label>
            <select
              required
              value={form.categoryId}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
              className={`${SELECT_CLS} w-full`}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.iconEmoji} {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
              Tên sản phẩm <span className="text-red-500">*</span>
            </label>
            <input
              required
              autoFocus
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="VD: ChatGPT Business Offer Gmail BH2D"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
              Giá bán (VND) <span className="text-red-500">*</span>
            </label>
            <input
              required
              type="number"
              min={1}
              value={form.priceVnd}
              onChange={(e) => setForm({ ...form, priceVnd: e.target.value })}
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
              Chế độ kho
            </label>
            <select
              value={form.stockMode}
              onChange={(e) =>
                setForm({ ...form, stockMode: e.target.value as StockMode })
              }
              className={`${SELECT_CLS} w-full`}
            >
              <option value="ACCOUNT_POOL">Kho tài khoản 1-1 (user:pass)</option>
              <option value="INFINITE">Kho vô hạn (∞ — nội dung cố định)</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Mã BH
              </label>
              <input
                value={form.warrantyCode}
                onChange={(e) => setForm({ ...form, warrantyCode: e.target.value })}
                placeholder="BH2D / BHF"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Số giờ BH
              </label>
              <input
                type="number"
                min={0}
                value={form.warrantyHours}
                onChange={(e) => setForm({ ...form, warrantyHours: e.target.value })}
                className={INPUT_CLS}
              />
            </div>
          </div>
          <div className="md:col-span-3">
            <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
              Mô tả sản phẩm
            </label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className={INPUT_CLS}
            />
          </div>
          {form.stockMode === 'INFINITE' && (
            <div className="md:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Nội dung giao cho kho vô hạn (∞)
              </label>
              <textarea
                rows={3}
                value={form.infiniteContent}
                onChange={(e) =>
                  setForm({ ...form, infiniteContent: e.target.value })
                }
                placeholder="Link tải / Key bản quyền / Hướng dẫn..."
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </div>
          )}
        </form>
      </Modal>

      {/* Products Table */}
      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-[#eceae4] bg-[#faf9f6] text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Sản phẩm</th>
                <th className="px-4 py-3">Giá VND</th>
                <th className="px-4 py-3">Kho hàng (Còn / Đã bán)</th>
                <th className="px-4 py-3 text-center">Nổi bật</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Đang tải sản phẩm...
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Chưa có sản phẩm nào phù hợp bộ lọc.
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr
                    key={p.id}
                    className="border-t border-[#f0eee9] transition hover:bg-[#faf9f6] dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[13px] text-[#1c2220] dark:text-white">
                        <span className="mr-1.5 font-mono text-[11px] text-[#8b9490]">
                          #{p.id}
                        </span>
                        {p.name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[#64706c] dark:text-slate-400">
                        <span>
                          {p.category.iconEmoji ? `${p.category.iconEmoji} ` : ''}{p.category.name}
                        </span>
                        {p.warrantyCode && (
                          <span className="rounded bg-[#f3f2ed] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#55615d] dark:bg-white/[0.07] dark:text-slate-300">
                            {p.warrantyCode} · {p.warrantyHours}h
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[13px] font-bold text-[#1c2220] dark:text-white whitespace-nowrap">
                      {formatVnd(p.priceVnd)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {p.stockMode === 'INFINITE' ? (
                        <span className="inline-flex items-center rounded-full bg-primary-50 px-2.5 py-0.5 text-[11px] font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                          Kho vô hạn ∞
                        </span>
                      ) : (
                        <div className="flex items-center gap-1 text-[11px] font-semibold">
                          <span
                            className={`rounded-full px-2 py-0.5 ${
                              p.availableCount > 0
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                                : 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-400'
                            }`}
                          >
                            Còn {p.availableCount}
                          </span>
                          {p.reservedCount > 0 && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                              Giữ {p.reservedCount}
                            </span>
                          )}
                          <span className="rounded-full bg-[#f3f2ed] px-2 py-0.5 text-[#55615d] dark:bg-white/[0.08] dark:text-slate-300">
                            Bán {p.soldCount}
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
                        className="rounded-md p-1.5 hover:bg-amber-50 dark:hover:bg-amber-500/10 cursor-pointer"
                        title="Ghim ra menu chính"
                      >
                        <Star
                          className={`h-4 w-4 ${
                            p.isFeatured
                              ? 'fill-amber-400 text-amber-400'
                              : 'text-[#d1cfc8] dark:text-slate-600'
                          }`}
                        />
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <ToggleSwitch
                        checked={p.isActive}
                        label={`Bật/tắt ${p.name}`}
                        onChange={() =>
                          patchMutation.mutate({
                            id: p.id,
                            body: { isActive: !p.isActive },
                          })
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            const waitCnt = p._count?.restockSubscriptions ?? 0;
                            if (
                              window.confirm(
                                `Gửi thông báo hàng về cho ${waitCnt} khách đang chờ "${p.name}"?`,
                              )
                            ) {
                              restockMutation.mutate(p.id);
                            }
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-amber-50 px-2 text-[11.5px] font-semibold text-amber-700 transition hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 cursor-pointer"
                          title="Báo hàng về"
                        >
                          <Bell className="h-3 w-3" />
                          {p._count?.restockSubscriptions ?? 0}
                        </button>
                        {p.stockMode === 'ACCOUNT_POOL' && (
                          <Link
                            to={`/admin/products/${p.id}/accounts?bot_id=${botId}`}
                            className="inline-flex h-7 items-center gap-1 rounded-md bg-primary-50 px-2.5 text-[11.5px] font-semibold text-primary-700 transition hover:bg-primary-100 dark:bg-primary-500/15 dark:text-primary-300"
                          >
                            <KeyRound className="h-3 w-3" />
                            Kho acc
                          </Link>
                        )}
                        <button
                          onClick={() => openEdit(p)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#e3e1db] bg-white text-[#64706c] transition hover:bg-[#f4f3ee] hover:text-[#1c2220] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 cursor-pointer"
                          title="Sửa sản phẩm"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            if (window.confirm(`Xoá sản phẩm "${p.name}"?`)) {
                              deleteMutation.mutate(p.id);
                            }
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#8b9490] transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
                          title="Xoá sản phẩm"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SurfaceCard>
    </div>
  );
}
