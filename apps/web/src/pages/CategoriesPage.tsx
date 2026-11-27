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
import { ArrowUpDown, GripVertical, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';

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
    <tr ref={setNodeRef} style={style} className="border-t border-slate-100 hover:bg-slate-50">
      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
        <div className="flex items-center gap-2">
          {sortMode && (
            <button
              {...attributes}
              {...listeners}
              className="text-slate-400 hover:text-slate-700 cursor-grab"
              title="Kéo thả sắp xếp"
            >
              <GripVertical className="w-4 h-4" />
            </button>
          )}
          #{cat.id}
        </div>
      </td>
      <td className="px-4 py-3 text-sm font-medium text-slate-900">
        <span className="mr-2">{cat.iconEmoji || '📁'}</span>
        {cat.name}
      </td>
      <td className="px-4 py-3 text-xs text-slate-500">
        {cat.parent ? cat.parent.name : '—'}
      </td>
      <td className="px-4 py-3 text-xs text-slate-600">{cat.sortOrder}</td>
      <td className="px-4 py-3">
        <button
          onClick={() => onToggle(cat)}
          className={`px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer ${
            cat.isActive
              ? 'bg-emerald-100 text-emerald-700'
              : 'bg-slate-200 text-slate-600'
          }`}
        >
          {cat.isActive ? 'Bật' : 'Tắt'}
        </button>
      </td>
      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
        <Link
          to={`/admin/products?bot_id=${botId}&category_id=${cat.id}`}
          className="px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-medium"
        >
          Sản phẩm ({cat._count?.products ?? 0})
        </Link>
        <button
          onClick={() => onEdit(cat)}
          className="px-2.5 py-1 rounded-md border border-slate-300 hover:bg-slate-100 text-xs cursor-pointer"
        >
          Sửa
        </button>
        <button
          onClick={() => onDelete(cat)}
          className="px-2 py-1 rounded-md text-red-600 hover:bg-red-50 text-xs cursor-pointer"
          title="Xoá danh mục"
        >
          <Trash2 className="w-3.5 h-3.5 inline" />
        </button>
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
  const [iconEmoji, setIconEmoji] = useState('📁');
  const [parentId, setParentId] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [error, setError] = useState<string | null>(null);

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
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Lỗi lưu'),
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
    onSuccess: () => qc.invalidateQueries({ queryKey: ['categories', botId] }),
    onError: (err) => setError(err instanceof Error ? err.message : 'Không thể xoá'),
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
    },
  });

  const resetForm = () => {
    setShowForm(false);
    setEditingId(null);
    setName('');
    setIconEmoji('📁');
    setParentId('');
    setSortOrder('0');
    setError(null);
  };

  const startEdit = (cat: CategoryItem) => {
    setEditingId(cat.id);
    setName(cat.name);
    setIconEmoji(cat.iconEmoji ?? '');
    setParentId(cat.parentId ? String(cat.parentId) : '');
    setSortOrder(String(cat.sortOrder));
    setShowForm(true);
    setError(null);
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
    return <div className="text-sm text-slate-500">Chọn Bot để xem Danh mục.</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Quản lý Danh mục</h1>
          <p className="text-sm text-slate-500">
            Hỗ trợ danh mục 2 cấp (Cha → Con), bật/tắt tức thì trên menu Bot.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {sortMode ? (
            <>
              <button
                onClick={() => {
                  setSortMode(false);
                  setLocalOrder(null);
                }}
                className="px-3 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
              >
                Huỷ sắp xếp
              </button>
              <button
                onClick={() =>
                  reorderMutation.mutate(displayList.map((c) => c.id))
                }
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium cursor-pointer"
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
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm cursor-pointer"
            >
              <ArrowUpDown className="w-4 h-4" />
              Sắp xếp thứ tự
            </button>
          )}
          <button
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Thêm danh mục
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-xl border border-slate-200 p-5 grid grid-cols-1 md:grid-cols-4 gap-4"
        >
          <div>
            <label className="text-xs font-medium text-slate-600">Icon nút</label>
            <input
              value={iconEmoji}
              onChange={(e) => setIconEmoji(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Tên danh mục *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Danh mục cha</label>
            <select
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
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
            <label className="text-xs font-medium text-slate-600">Thứ tự</label>
            <input
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium cursor-pointer"
            >
              {editingId ? 'Cập nhật' : 'Tạo danh mục'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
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
                  <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                    Đang tải...
                  </td>
                </tr>
              ) : displayList.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                    Chưa có danh mục nào.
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
    </div>
  );
}
