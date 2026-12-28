import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowUpDown, GripVertical, Package, Pencil, Plus, Trash2 } from 'lucide-react';
import { CategoryEditor, type CategoryItem } from '../components/CategoryEditor';
import { apiFetch } from '../lib/api';
import { Button } from '../components/ui/button';
import {
  NoticeBanner,
  PageHeader,
  QueryFailure,
  SurfaceCard,
  ToggleSwitch,
} from '../components/ui';

function SortableCategoryRow({
  cat,
  botId,
  sortMode,
  busy,
  onToggle,
  onEdit,
  onDelete,
}: {
  cat: CategoryItem;
  botId: string;
  sortMode: boolean;
  busy: boolean;
  onToggle: (c: CategoryItem) => void;
  onEdit: (c: CategoryItem) => void;
  onDelete: (c: CategoryItem) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: cat.id, disabled: !sortMode });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const [failedCover, setFailedCover] = useState<string | null>(null);

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className="border-t border-neutral-100 transition hover:bg-neutral-50 dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
    >
      <td className="px-4 py-3 text-xs font-mono text-[#64706c] whitespace-nowrap">
        <div className="flex items-center gap-2">
          {sortMode && (
            <button
              {...attributes}
              {...listeners}
              className="rounded p-1 text-[#8b9490] hover:bg-neutral-100 hover:text-[#1c2220] cursor-grab dark:hover:bg-white/10"
              title="Kéo thả sắp xếp"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </button>
          )}
          #{cat.id}
        </div>
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 text-slate-400 dark:border-white/10 dark:bg-white/5">
            {cat.imageUrl && cat.imageUrl !== failedCover ? (
              <img src={cat.imageUrl} alt="" loading="lazy" className="size-full object-cover" onError={() => setFailedCover(cat.imageUrl)} />
            ) : (
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                <path fillRule="evenodd" d="M2.5 2h11A2 2 0 0 1 15.5 4v8a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM5 4.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4ZM2 12.5h12V10l-3.7-3.7-4.1 4.2-1.6-1.6L2 11.5v1Z" />
              </svg>
            )}
          </span>
          <div>
            <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
              {cat.name}
            </div>
          </div>
        </div>
      </td>
      <td className="px-4 py-3 text-xs font-semibold text-[#64706c] dark:text-slate-300">
        {cat.sortOrder}
      </td>
      <td className="px-4 py-3">
        <ToggleSwitch
          checked={cat.isActive}
          disabled={busy}
          label={`Bật/tắt ${cat.name}`}
          onChange={() => onToggle(cat)}
        />
      </td>
      <td className="px-4 py-3 text-right whitespace-nowrap">
        <div className="inline-flex items-center gap-1.5">
          <Button asChild size="toolbar" variant="secondary" className="bg-primary-50 px-2.5 text-primary-700 hover:bg-primary-100 dark:bg-primary-500/15 dark:text-primary-300">
            <Link to={`/admin/products?bot_id=${botId}&category_id=${cat.id}`}>
              <Package />
              Sản phẩm ({cat._count?.products ?? 0})
            </Link>
          </Button>
          <Button size="toolbar" variant="toolbarSecondary"
            disabled={busy}
            onClick={() => onEdit(cat)}
          >
            <Pencil className="h-3 w-3" />
            Sửa
          </Button>
          <Button size="icon-sm" variant="ghost"
            disabled={busy}
            onClick={() => onDelete(cat)}
            className="text-[#8b9490] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
            title="Xoá danh mục"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </td>
    </tr>
  );
}

export function CategoriesPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const qc = useQueryClient();

  const [sortMode, setSortMode] = useState(false);
  const [localOrder, setLocalOrder] = useState<CategoryItem[] | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<CategoryItem>();
  const [notice, setNotice] = useState<{ msg: string; tone: 'error' | 'success' } | null>(null);

  const sensors = useSensors(useSensor(PointerSensor));

  const { data: categories = [], isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['categories', botId],
    queryFn: () =>
      apiFetch<CategoryItem[]>(`/admin/categories?bot_id=${botId}`),
    enabled: Boolean(botId),
  });

  const displayList = localOrder ?? categories;

  const invalidateCatalog = () => Promise.all(['categories', 'products', 'shop-catalog'].map(
    name => qc.invalidateQueries({ queryKey: [name, botId] }),
  ));
  const showError = (err: Error) => setNotice({ msg: err.message, tone: 'error' });

  const toggleMutation = useMutation({
    mutationFn: (cat: CategoryItem) =>
      apiFetch(`/admin/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !cat.isActive }),
      }),
    onSuccess: invalidateCatalog,
    onError: showError,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/admin/categories/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await invalidateCatalog();
      setNotice({ msg: 'Đã xoá danh mục.', tone: 'success' });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Không thể xoá', tone: 'error' }),
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: number[]) =>
      apiFetch('/admin/categories/reorder', {
        method: 'POST',
        body: JSON.stringify({ botId: Number(botId), orderedIds }),
      }),
    onError: showError,
    onSuccess: async () => {
      await invalidateCatalog();
      setSortMode(false);
      setLocalOrder(null);
      setNotice({ msg: 'Đã lưu thứ tự hiển thị mới.', tone: 'success' });
    },
  });

  const busy = toggleMutation.isPending || deleteMutation.isPending || reorderMutation.isPending;
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = displayList.findIndex((c) => c.id === active.id);
    const newIdx = displayList.findIndex((c) => c.id === over.id);
    setLocalOrder(arrayMove(displayList, oldIdx, newIdx));
  };

  if (!botId) {
    return (
      <SurfaceCard className="p-8 text-center text-sm text-slate-500">
        Chọn Bot để quản lý Danh mục.
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quản lý Danh mục"
        subtitle="Sắp xếp và bật/tắt danh mục trên menu chính của bot."
        actions={
          <>
            {sortMode ? (
              <>
                <Button
                  type="button"
                  size="toolbar"
                  variant="toolbarSecondary"
                  disabled={busy}
                  onClick={() => {
                    setSortMode(false);
                    setLocalOrder(null);
                  }}
                >
                  Huỷ sắp xếp
                </Button>
                <Button
                  type="button"
                  size="toolbar"
                  variant="toolbarPrimary"
                  disabled={busy || !!error}
                  onClick={() => reorderMutation.mutate(displayList.map((c) => c.id))}
                >
                  Lưu thứ tự
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="toolbar"
                variant="toolbarSecondary"
                disabled={busy || !!error || categories.length < 2}
                onClick={() => {
                  setLocalOrder(categories);
                  setSortMode(true);
                }}
              >
                <ArrowUpDown className="size-3.5" />
                Sắp xếp thứ tự
              </Button>
            )}
            <Button
              type="button"
              size="toolbar"
              variant="toolbarPrimary"
              disabled={busy || !!error || isLoading || sortMode}
              onClick={() => {
                setEditing(undefined);
                setShowForm(true);
              }}
            >
              <Plus className="size-3.5" />
              Thêm danh mục
            </Button>
          </>
        }
      />

      {error && <QueryFailure error={error} retry={() => refetch()} busy={isFetching} />}
      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      {showForm && (
        <CategoryEditor
          key={`${botId}-${editing?.id ?? 'new'}`}
          botId={botId}
          category={editing}
          categories={categories}
          onOpenCategory={setEditing}
          onClose={() => setShowForm(false)}
          onSaved={() => {
            void invalidateCatalog();
            setShowForm(false);
            setNotice({ msg: 'Đã lưu danh mục thành công.', tone: 'success' });
          }}
        />
      )}

      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <table className="w-full text-left">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">ID</th>
                  <th className="px-4 py-3">Tên danh mục</th>
                  <th className="px-4 py-3">Thứ tự</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {error ? null : isLoading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                      Đang tải danh mục...
                    </td>
                  </tr>
                ) : displayList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                      Chưa có danh mục nào. Bấm «Thêm danh mục» để bắt đầu.
                    </td>
                  </tr>
                ) : (
                  <SortableContext
                    items={displayList.map((c) => c.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    {displayList.map((cat) => (
                      <SortableCategoryRow
                        key={cat.id}
                        cat={cat}
                        botId={botId}
                        sortMode={sortMode && !reorderMutation.isPending}
                        busy={busy || sortMode}
                        onToggle={(c) => toggleMutation.mutate(c)}
                        onEdit={(cat) => { setEditing(cat); setShowForm(true); }}
                        onDelete={(c) => {
                          if (window.confirm(`Xoá danh mục "${c.name}"?`)) {
                            deleteMutation.mutate(c.id);
                          }
                        }}
                      />
                    ))}
                  </SortableContext>
                )}
              </tbody>
            </table>
          </DndContext>
        </div>
      </SurfaceCard>
    </div>
  );
}
