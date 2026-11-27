import { FormEvent, useState } from 'react';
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
import { ArrowUpDown, FolderPlus, GripVertical, Package, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLS,
  Modal,
  NoticeBanner,
  PageHeader,
  SELECT_CLS,
  SurfaceCard,
  ToggleSwitch,
} from '../components/ui';

interface CategoryItem {
  id: number;
  botId: number;
  parentId: number | null;
  name: string;
  imageUrl: string | null;
  iconEmoji: string | null;
  sortOrder: number;
  isActive: boolean;
  parent?: { id: number; name: string } | null;
  _count?: { products: number; children: number };
}

function SortableCategoryRow({
  cat,
  botId,
  sortMode,
  onToggle,
  onEdit,
  onDelete,
}: {
  cat: CategoryItem;
  botId: string;
  sortMode: boolean;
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

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className="border-t border-[#f0eee9] transition hover:bg-[#faf9f6] dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
    >
      <td className="px-4 py-3 text-xs font-mono text-[#64706c] whitespace-nowrap">
        <div className="flex items-center gap-2">
          {sortMode && (
            <button
              {...attributes}
              {...listeners}
              className="rounded p-1 text-[#8b9490] hover:bg-[#f2f1ec] hover:text-[#1c2220] cursor-grab dark:hover:bg-white/10"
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
          <span className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-lg bg-[#f3f2ed] text-xs font-bold text-[#1c2220] dark:bg-white/[0.06] dark:text-slate-200">
            {cat.iconEmoji || cat.name.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
              {cat.name}
            </div>
            {cat.parent && (
              <div className="text-[11px] text-[#8b9490]">
                Thuộc: {cat.parent.name}
              </div>
            )}
          </div>
        </div>
      </td>
      <td className="px-4 py-3 text-xs text-[#64706c] dark:text-slate-400">
        {cat.parent ? (
          <span className="rounded-md bg-[#f3f2ed] px-2 py-0.5 text-[11px] font-medium text-[#1c2220] dark:bg-white/[0.06] dark:text-slate-300">
            {cat.parent.name}
          </span>
        ) : (
          '—'
        )}
      </td>
      <td className="px-4 py-3 text-xs font-semibold text-[#64706c] dark:text-slate-300">
        {cat.sortOrder}
      </td>
      <td className="px-4 py-3">
        <ToggleSwitch
          checked={cat.isActive}
          label={`Bật/tắt ${cat.name}`}
          onChange={() => onToggle(cat)}
        />
      </td>
      <td className="px-4 py-3 text-right whitespace-nowrap">
        <div className="inline-flex items-center gap-1.5">
          <Link
            to={`/admin/products?bot_id=${botId}&category_id=${cat.id}`}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-primary-50 px-2.5 text-[11.5px] font-semibold text-primary-700 transition hover:bg-primary-100 dark:bg-primary-500/15 dark:text-primary-300"
          >
            <Package className="h-3 w-3" />
            Sản phẩm ({cat._count?.products ?? 0})
          </Link>
          <button
            onClick={() => onEdit(cat)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[#e3e1db] bg-white px-2.5 text-[11.5px] font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
          >
            <Pencil className="h-3 w-3" />
            Sửa
          </button>
          <button
            onClick={() => onDelete(cat)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#8b9490] transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
            title="Xoá danh mục"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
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
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [iconEmoji, setIconEmoji] = useState('');
  const [parentId, setParentId] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [notice, setNotice] = useState<{ msg: string; tone: 'error' | 'success' } | null>(null);

  const sensors = useSensors(useSensor(PointerSensor));

  const { data: categories = [], isLoading } = useQuery({
    queryKey: ['categories', botId],
    queryFn: () =>
      apiFetch<CategoryItem[]>(`/admin/categories?bot_id=${botId}`),
    enabled: Boolean(botId),
  });

  const displayList = localOrder ?? categories;
  const rootCategories = categories.filter((c) => c.parentId === null);

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        botId: Number(botId),
        name,
        iconEmoji: iconEmoji || null,
        parentId: parentId ? Number(parentId) : null,
        sortOrder: Number(sortOrder) || 0,
      };
      if (editingId) {
        return apiFetch(`/admin/categories/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch('/admin/categories', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories', botId] });
      resetForm();
      setNotice({ msg: 'Đã lưu danh mục thành công.', tone: 'success' });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi lưu', tone: 'error' }),
  });

  const toggleMutation = useMutation({
    mutationFn: (cat: CategoryItem) =>
      apiFetch(`/admin/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !cat.isActive }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['categories', botId] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/admin/categories/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories', botId] });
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories', botId] });
      setSortMode(false);
      setLocalOrder(null);
      setNotice({ msg: 'Đã lưu thứ tự hiển thị mới.', tone: 'success' });
    },
  });

  const resetForm = () => {
    setShowForm(false);
    setEditingId(null);
    setName('');
    setIconEmoji('');
    setParentId('');
    setSortOrder('0');
  };

  const startEdit = (cat: CategoryItem) => {
    setEditingId(cat.id);
    setName(cat.name);
    setIconEmoji(cat.iconEmoji ?? '');
    setParentId(cat.parentId ? String(cat.parentId) : '');
    setSortOrder(String(cat.sortOrder));
    setShowForm(true);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = displayList.findIndex((c) => c.id === active.id);
    const newIdx = displayList.findIndex((c) => c.id === over.id);
    setLocalOrder(arrayMove(displayList, oldIdx, newIdx));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMutation.mutate();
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
        subtitle="Danh mục cấp 1 hiện dạng lưới 2–3 cột trên menu chính Bot, hỗ trợ kéo thả thứ tự và bật/tắt tức thì."
        actions={
          <>
            {sortMode ? (
              <>
                <button
                  onClick={() => {
                    setSortMode(false);
                    setLocalOrder(null);
                  }}
                  className={BTN_SECONDARY}
                >
                  Huỷ sắp xếp
                </button>
                <button
                  onClick={() => reorderMutation.mutate(displayList.map((c) => c.id))}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-primary-500 px-3.5 text-xs font-semibold text-white transition hover:bg-primary-600 cursor-pointer"
                >
                  Lưu thứ tự
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  setLocalOrder(categories);
                  setSortMode(true);
                }}
                className={BTN_SECONDARY}
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
                Sắp xếp thứ tự
              </button>
            )}
            <button
              onClick={() => {
                resetForm();
                setShowForm(true);
              }}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm danh mục
            </button>
          </>
        }
      />

      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      <Modal
        open={showForm}
        onClose={resetForm}
        title={editingId ? 'Chỉnh sửa danh mục' : 'Thêm danh mục mới'}
        subtitle="Danh mục cấp 1 sẽ hiển thị ngay trên menu chính của Bot Telegram."
        icon={<FolderPlus className="h-4.5 w-4.5" />}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <span className="text-[11px] text-[#8b9490]">
              Hỗ trợ 2 cấp danh mục
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex h-8.5 items-center rounded-lg border border-[#e3e1db] bg-white px-3.5 text-xs font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="submit"
                form="category-modal-form"
                disabled={saveMutation.isPending}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-primary-500 px-4 text-xs font-semibold text-white transition hover:bg-primary-600 disabled:opacity-50 cursor-pointer"
              >
                {editingId ? 'Cập nhật' : 'Tạo danh mục'}
              </button>
            </div>
          </>
        }
      >
        <form
          id="category-modal-form"
          onSubmit={handleSubmit}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Icon nút
              </label>
              <input
                value={iconEmoji}
                onChange={(e) => setIconEmoji(e.target.value)}
                className={`${INPUT_CLS} text-center`}
              />
            </div>
            <div className="sm:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Tên danh mục <span className="text-red-500">*</span>
              </label>
              <input
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: ChatGPT"
                className={INPUT_CLS}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Danh mục cha
              </label>
              <select
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                className={`${SELECT_CLS} w-full`}
              >
                <option value="">— Cấp 1 (Gốc) —</option>
                {rootCategories
                  .filter((c) => c.id !== editingId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.iconEmoji} {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Thứ tự
              </label>
              <input
                type="number"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
          </div>
        </form>
      </Modal>

      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <table className="w-full text-left">
              <thead className="border-b border-[#eceae4] bg-[#faf9f6] text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">ID</th>
                  <th className="px-4 py-3">Tên danh mục</th>
                  <th className="px-4 py-3">Danh mục cha</th>
                  <th className="px-4 py-3">Thứ tự</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                      Đang tải danh mục...
                    </td>
                  </tr>
                ) : displayList.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">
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
                        sortMode={sortMode}
                        onToggle={(c) => toggleMutation.mutate(c)}
                        onEdit={startEdit}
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
