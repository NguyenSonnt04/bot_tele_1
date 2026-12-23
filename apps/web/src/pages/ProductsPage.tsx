import { Input } from '../components/ui/input';
import { botInput } from '../components/bot-control-styles';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, Search, X } from 'lucide-react';
import { ProductEditor } from '../components/ProductEditor';
import { ProductTable, type ProductItem } from '../components/ProductTable';
import { apiFetch } from '../lib/api';
import {
  NoticeBanner,
  PageHeader,
  SurfaceCard,
} from '../components/ui';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';

const savedDuration = 2500;

interface CategoryOption {
  id: number;
  name: string;
  iconEmoji: string | null;
}

export function ProductsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const categoryIdFilter = searchParams.get('category_id') ?? '';
  const qc = useQueryClient();

  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [statusFilter, setStatusFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saved, setSaved] = useState({ open: false, name: '' });
  const editorTrigger = useRef<HTMLElement | null>(null);
  const [notice, setNotice] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  useEffect(() => {
    if (!saved.open) return;
    const timer = window.setTimeout(() => setSaved({ ...saved, open: false }), savedDuration);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const { data: categories = [] } = useQuery({
    queryKey: ['categories', botId],
    queryFn: () =>
      apiFetch<CategoryOption[]>(`/admin/categories?bot_id=${botId}`),
    enabled: Boolean(botId),
  });

  const { data: products = [], isLoading, isError, refetch } = useQuery({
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

  const setCategoryFilter = (val: string) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set('category_id', val);
    else next.delete('category_id');
    setSearchParams(next);
  };

  const openEditor = (id: number | null) => {
    editorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditingId(id);
    setShowForm(true);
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
          <Button
            type="button"
            onClick={() => openEditor(null)}
            size="toolbar"
            variant="toolbarPrimary"
          >
            <Plus className="size-3.5" />
            Thêm sản phẩm
          </Button>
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
          <Select value={categoryIdFilter || 'all'} onValueChange={value => setCategoryFilter(value === 'all' ? '' : value)}>
            <SelectTrigger size="sm" aria-label="Danh mục sản phẩm" className="sm:w-48"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả danh mục</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c.id} value={String(c.id)}>
                  {c.iconEmoji ? `${c.iconEmoji} ` : ''}{c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={statusFilter || 'all'} onValueChange={value => setStatusFilter(value === 'all' ? '' : value)}>
            <SelectTrigger size="sm" aria-label="Trạng thái sản phẩm" className="sm:w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Mọi trạng thái</SelectItem>
              <SelectItem value="true">Đang bật bán</SelectItem>
              <SelectItem value="false">Đang tắt</SelectItem>
            </SelectContent>
          </Select>

          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa39f]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo tên sản phẩm..."
              className={`${botInput} pl-8.5`}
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

      {showForm && <ProductEditor key={botId + ':' + (editingId ?? 'new')} botId={botId}
        productId={editingId} initialCategory={categoryIdFilter} categories={categories}
        onClose={() => setShowForm(false)} onSaved={name => {
          qc.invalidateQueries({ queryKey: ['products', botId] });
          qc.invalidateQueries({ queryKey: ['categories', botId] });
          setShowForm(false);
          setNotice(null);
          setSaved({ open: true, name });
        }} />}

      <Dialog open={saved.open} onOpenChange={open => setSaved({ ...saved, open })}>
        <DialogContent
          className="max-w-[min(22rem,calc(100%-2rem))] justify-items-center gap-1.5 overflow-hidden rounded-2xl border-border px-7 py-7 text-center shadow-xl motion-reduce:animate-none sm:max-w-[22rem]"
          overlayClassName="bg-black/25 backdrop-blur-[2px] motion-reduce:animate-none"
          onOpenAutoFocus={event => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            editorTrigger.current?.focus({ preventScroll: true });
          }}
        >
          <span aria-hidden="true" className="mb-2 grid size-12 place-items-center rounded-full bg-primary-50 motion-safe:animate-in motion-safe:zoom-in-75 dark:bg-primary-500/20">
            <Check className="size-7 text-primary-500 dark:text-primary-300" strokeWidth={2.5} />
          </span>
          <DialogTitle className="text-base">Đã lưu sản phẩm</DialogTitle>
          <DialogDescription className="min-w-0 max-w-full text-[13px] leading-5 wrap-anywhere">
            {saved.name}
          </DialogDescription>
          <span aria-hidden="true" className="animate-toast-progress absolute inset-x-0 bottom-0 h-0.5 bg-primary-500 motion-reduce:hidden"
            style={{ animationDuration: savedDuration + 'ms' }} />
        </DialogContent>
      </Dialog>

      <ProductTable
        key={JSON.stringify([botId, categoryIdFilter, statusFilter, search])}
        botId={botId}
        products={products}
        loading={isLoading}
        error={isError}
        retry={() => void refetch()}
        filtered={Boolean(categoryIdFilter || statusFilter || search.trim())}
        onEdit={product => openEditor(product.id)}
        onNotice={setNotice}
      />
    </div>
  );
}
