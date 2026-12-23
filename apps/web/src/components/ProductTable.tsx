import { useState } from 'react';
import { DropdownMenu } from 'radix-ui';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowUpDown, Bell, ChevronDown, GripVertical, ImageIcon, KeyRound, Pencil, Settings, Star, Trash2 } from 'lucide-react';
import { formatVnd, type StockMode } from '@bot/shared';
import { apiFetch } from '../lib/api';
import { SurfaceCard } from './ui';
import { Button } from './ui/button';
import { Switch } from './ui/switch';
import { ProductNoticeDialog } from './ProductNoticeDialog';

export interface ProductItem {
  id: number;
  categoryId: number | null;
  name: string;
  description: string | null;
  priceVnd: number;
  stockMode: StockMode;
  formRemaining?: number | null;
  warrantyCode: string | null;
  warrantyHours: number;
  isFeatured: boolean;
  isActive: boolean;
  availableCount: number;
  reservedCount: number;
  soldCount: number;
  category: { name: string; iconEmoji: string | null } | null;
  _count?: { restockSubscriptions: number };
}

type RowAction = 'active' | 'featured' | 'restock' | 'delete';
type Notice = { msg: string; tone: 'info' | 'success' | 'error' };
type TableProps = {
  botId: string;
  products: ProductItem[];
  loading: boolean;
  error: boolean;
  filtered: boolean;
  retry: () => void;
  onEdit: (product: ProductItem) => void;
  onNotice: (notice: Notice) => void;
};

const menuItemClass = 'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs outline-none data-[highlighted]:bg-muted [&_svg]:size-3.5';
const checkClass = 'block size-4 cursor-pointer accent-primary-500';
const stockBadge = 'inline-flex min-w-6 justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums';

function ProductRow({ product: p, botId, sorting, selected, busy, onSelect, onEdit, onAction }: {
  product: ProductItem;
  botId: string;
  sorting: boolean;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onAction: (action: RowAction) => void;
}) {
  const drag = useSortable({ id: p.id, disabled: !sorting || busy });
  const waiting = p._count?.restockSubscriptions ?? 0;

  return (
    <tr ref={drag.setNodeRef} style={{ transform: CSS.Transform.toString(drag.transform), transition: drag.transition }}
      className={`border-t border-border text-[13px] hover:bg-muted/50 ${selected || drag.isDragging ? 'bg-muted' : ''}`}>
      <td className="pl-4 pr-1">
        {sorting ? (
          <Button ref={drag.setActivatorNodeRef} {...drag.attributes} {...drag.listeners}
            size="icon-xs" variant="ghost" disabled={busy} aria-label={`Di chuyển ${p.name}`} className="touch-none cursor-grab">
            <GripVertical />
          </Button>
        ) : <input type="checkbox" className={checkClass} aria-label={`Chọn ${p.name}`} checked={selected} disabled={busy} onChange={onSelect} />}
      </td>
      <td className="px-2 font-mono text-xs text-muted-foreground">{p.id}</td>
      <td className="min-w-44 px-2 py-2.5">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-md border border-border bg-muted text-muted-foreground">
            <ImageIcon className="size-3.5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-start gap-2 font-semibold">
              <span className="min-w-0 break-words">{p.name}</span>
              {p.isFeatured && <span role="img" aria-label="Đã ghim" title="Đã ghim" className="flex h-5 shrink-0 items-center">
                <Star aria-hidden="true" strokeWidth={2} className="size-4 text-foreground" />
              </span>}
            </div>
            {p.warrantyCode && <div className="mt-0.5 text-[11px] text-muted-foreground">{p.warrantyCode} · {p.warrantyHours}h</div>}
          </div>
        </div>
      </td>
      <td className="break-words px-2 text-[13px] text-muted-foreground">{p.category?.name ?? '—'}</td>
      <td className="whitespace-nowrap px-2 font-semibold tabular-nums">{formatVnd(p.priceVnd)}</td>
      <td className="px-2">
        <div className="flex items-center gap-1">
          <span title={p.formRemaining !== undefined ? 'Đặt hàng / nhập thông tin' : p.stockMode === 'SUPPLIER_API' ? 'Nguồn hàng API' : 'Còn lại'} className={`${stockBadge} ${p.formRemaining !== 0 && (p.stockMode !== 'ACCOUNT_POOL' || p.availableCount > 0) ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300' : 'bg-red-500/10 text-red-700 dark:text-red-300'}`}>
            {p.formRemaining !== undefined ? 'Đặt hàng · ' + (p.formRemaining ?? '∞') : p.stockMode === 'SUPPLIER_API' ? 'API' : <><span className="sr-only">Còn lại </span>{p.stockMode === 'INFINITE' ? '∞' : p.availableCount}</>}
          </span>
          <span title="Đã bán" className={`${stockBadge} bg-muted text-muted-foreground`}><span className="sr-only">Đã bán </span>{p.soldCount}</span>
        </div>
        {p.reservedCount > 0 && <span className="text-[10px] text-muted-foreground">Giữ {p.reservedCount}</span>}
      </td>
      <td className="px-2"><Switch checked={p.isActive} disabled={busy || sorting} onCheckedChange={() => onAction('active')} aria-label={`Bật bán ${p.name}`} /></td>
      <td className="py-2 pl-2 pr-4">
        <div className="inline-flex items-center gap-1.5">
          {p.stockMode === 'ACCOUNT_POOL' && (
            <Button size="toolbar" variant="secondary" className="px-2 bg-primary-50 text-primary-700 hover:bg-primary-100 dark:bg-primary-500/15 dark:text-primary-300" asChild>
              <Link to={`/admin/products/${p.id}/accounts?bot_id=${botId}`}><KeyRound /> Tài khoản</Link>
            </Button>
          )}
          <Button size="toolbar" variant="toolbarSecondary" disabled={sorting || busy} onClick={onEdit}><Pencil /> Sửa</Button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button variant="ghost" size="icon-sm" className="rounded-lg text-muted-foreground" disabled={busy || sorting} aria-label={`Cài đặt sản phẩm ${p.name}`} title="Cài đặt sản phẩm">
                <Settings className="size-3.5" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={8}
                className="z-50 min-w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md">
                <DropdownMenu.Item className={menuItemClass} onSelect={() => onAction('featured')}>
                  <Star aria-hidden="true" className={p.isFeatured ? 'text-foreground' : 'text-muted-foreground'} />
                  {p.isFeatured ? 'Bỏ ghim' : 'Ghim lên menu bot'}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={menuItemClass} onSelect={() => onAction('restock')}>
                  <Bell /> Thông báo sản phẩm
                  {waiting > 0 && <span className="ml-auto text-xs text-muted-foreground">{waiting} chờ</span>}
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item className={`${menuItemClass} text-destructive`} onSelect={() => onAction('delete')}>
                  <Trash2 /> Xoá sản phẩm
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </td>
    </tr>
  );
}

export function ProductTable({ botId, products, loading, error, retry, filtered, onEdit, onNotice }: TableProps) {
  const qc = useQueryClient();
  const [restockId, setRestockId] = useState<number | null>(null);
  const [selection, setSelection] = useState<number[]>([]);
  const [order, setOrder] = useState<number[] | null>(null);
  const ids = products.map(p => p.id);
  const selected = ids.filter(id => selection.includes(id));
  const allSelected = selected.length > 0 && selected.length === ids.length;
  const byId = new Map(products.map(p => [p.id, p]));
  const restockProduct = restockId === null ? undefined : byId.get(restockId);
  const rows = order ? [...order.filter(id => byId.has(id)), ...ids.filter(id => !order.includes(id))] : ids;
  const dirty = rows.some((id, i) => id !== ids[i]);
  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const refresh = () => qc.invalidateQueries({ queryKey: ['products', botId] });
  const showError = (err: Error) => onNotice({ msg: err.message, tone: 'error' });

  const rowMutation = useMutation({
    mutationFn: async ({ p, action }: { p: ProductItem; action: Exclude<RowAction, 'restock'> }) => {
      const path = `/admin/products/${p.id}`;
      if (action === 'delete') {
        await apiFetch(path, { method: 'DELETE' });
        return 'Đã xoá hoặc lưu trữ sản phẩm.';
      }
      const body = action === 'active' ? { isActive: !p.isActive } : { isFeatured: !p.isFeatured };
      await apiFetch(path, { method: 'PATCH', body: JSON.stringify(body) });
    },
    onSuccess: async message => {
      if (message) onNotice({ msg: message, tone: 'success' });
      await refresh();
    },
    onError: showError,
  });
  const bulk = useMutation({
    mutationFn: async (isActive: boolean) => {
      const failed: number[] = [];
      for (const id of selected) {
        try {
          await apiFetch(`/admin/products/${id}`, { method: 'PATCH', body: JSON.stringify({ isActive }) });
        } catch {
          failed.push(id);
        }
      }
      return { failed, total: selected.length };
    },
    onSuccess: async ({ failed, total }) => {
      setSelection(failed);
      onNotice(failed.length
        ? { msg: `Đã cập nhật ${total - failed.length}/${total} sản phẩm. Có thể thử lại các dòng còn chọn.`, tone: 'error' }
        : { msg: `Đã cập nhật trạng thái bán cho ${total} sản phẩm.`, tone: 'success' });
      await refresh();
    },
  });
  const saveOrder = useMutation({
    mutationFn: (orderedIds: number[]) => apiFetch('/admin/products/reorder', {
      method: 'POST', body: JSON.stringify({ botId: Number(botId), orderedIds }),
    }),
    onSuccess: async () => {
      await refresh();
      setOrder(null);
      onNotice({ msg: 'Đã lưu thứ tự hiển thị trong bot.', tone: 'success' });
    },
    onError: showError,
  });
  const busy = rowMutation.isPending || bulk.isPending || saveOrder.isPending;
  function act(p: ProductItem, action: RowAction) {
    if (action === 'delete' && !window.confirm(`Xoá sản phẩm “${p.name}”?`)) return;
    if (action === 'restock') return setRestockId(p.id);
    rowMutation.mutate({ p, action });
  }

  return (
    <SurfaceCard className="relative min-w-0 overflow-hidden">
      {restockProduct && <ProductNoticeDialog key={restockProduct.id} product={restockProduct} close={() => setRestockId(null)} onSent={result => {
        setRestockId(null);
        onNotice({ msg: result.message, tone: result.warning ? 'info' : 'success' });
        void refresh();
      }} />}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Danh sách sản phẩm <span className="ml-1 font-normal tabular-nums text-muted-foreground">({products.length})</span></h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{order ? 'Kéo tay nắm để đổi thứ tự, rồi lưu vào bot.' : filtered ? 'Bỏ bộ lọc để sắp xếp toàn bộ sản phẩm.' : products.length < 2 ? 'Cần ít nhất 2 sản phẩm để sắp xếp thứ tự.' : 'Sắp xếp để đổi thứ tự hiển thị trong bot.'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {order ? <>
            <Button size="toolbar" variant="toolbarSecondary" disabled={busy} onClick={() => setOrder(null)}>Huỷ</Button>
            <Button size="toolbar" variant="toolbarPrimary" disabled={!dirty || busy} onClick={() => saveOrder.mutate(rows)}>{saveOrder.isPending ? 'Đang lưu…' : 'Lưu thứ tự'}</Button>
          </> : <>
            <span aria-live="polite" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 text-xs text-[#64706c] dark:border-white/10 dark:bg-[#121816] dark:text-slate-300">
              Đã chọn <strong className="tabular-nums text-primary-600 dark:text-primary-400">{selected.length}</strong>
            </span>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild disabled={!selected.length || busy}>
                <Button size="toolbar" variant="toolbarSecondary" aria-label="Thao tác với sản phẩm đã chọn">
                  {bulk.isPending ? 'Đang cập nhật…' : 'Chọn thao tác'} <ChevronDown className="size-3.5" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="start" sideOffset={4} collisionPadding={8}
                  className="z-50 min-w-[var(--radix-dropdown-menu-trigger-width)] rounded-lg border border-neutral-200 bg-popover p-1 text-popover-foreground shadow-md dark:border-white/10">
                  <DropdownMenu.Item className={menuItemClass} onSelect={() => bulk.mutate(true)}>Bật bán</DropdownMenu.Item>
                  <DropdownMenu.Item className={menuItemClass} onSelect={() => bulk.mutate(false)}>Tắt bán</DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
            <Button size="toolbar" variant="toolbarSecondary" disabled={filtered || ids.length < 2 || busy || error}
              onClick={() => { setSelection([]); setOrder(ids); }}><ArrowUpDown className="size-3.5" /> Sắp xếp thứ tự</Button>
          </>}
        </div>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id) return;
        const from = rows.indexOf(Number(active.id));
        const to = rows.indexOf(Number(over.id));
        if (from >= 0 && to >= 0) setOrder(arrayMove(rows, from, to));
      }}>
        <div className="relative overflow-x-auto">
          <table aria-label="Danh sách sản phẩm" className="w-full min-w-[1000px] table-fixed text-left text-foreground">
            <colgroup>
              <col className="w-[3.5%]" />
              <col className="w-[5%]" />
              <col className="w-[31%]" />
              <col className="w-[10%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[8%]" />
              <col />
            </colgroup>
            <thead className="border-y border-border bg-muted/70 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
              <tr className="[&>th]:whitespace-nowrap [&>th]:py-2.5">
                <th className="pl-4 pr-1">{order ? <span className="sr-only">Di chuyển</span> :
                  <input type="checkbox" className={checkClass} aria-label="Chọn tất cả sản phẩm đang hiển thị" checked={allSelected}
                    ref={node => { if (node) node.indeterminate = selected.length > 0 && !allSelected; }}
                    disabled={!ids.length || busy} onChange={() => setSelection(allSelected ? [] : ids)} />}</th>
                <th className="px-2">ID</th><th className="px-2">Tên sản phẩm</th>
                <th className="px-2">Danh mục</th><th className="px-2">Giá bán</th>
                <th className="px-2">Kho hàng<span className="block text-[9px] font-normal normal-case">Còn lại / Đã bán</span></th>
                <th className="px-2">Trạng thái</th><th className="pl-2 pr-4">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              <SortableContext items={rows} strategy={verticalListSortingStrategy}>
                {rows.map(id => <ProductRow key={id} product={byId.get(id)!} botId={botId} sorting={order !== null}
                  busy={busy} selected={selected.includes(id)} onEdit={() => onEdit(byId.get(id)!)}
                  onSelect={() => setSelection(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id])}
                  onAction={action => act(byId.get(id)!, action)} />)}
              </SortableContext>
              {(error || !rows.length) && <tr><td colSpan={8} className="p-6 text-center text-sm text-muted-foreground">
                {error ? <>Không tải được danh sách sản phẩm. <Button size="toolbar" variant="toolbarSecondary" onClick={retry}>Thử lại</Button></> :
                  loading ? 'Đang tải sản phẩm…' : filtered ? 'Không có sản phẩm phù hợp bộ lọc.' : 'Chưa có sản phẩm nào.'}
              </td></tr>}
            </tbody>
          </table>
        </div>
      </DndContext>
    </SurfaceCard>
  );
}
