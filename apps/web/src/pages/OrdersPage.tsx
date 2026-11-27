import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, XCircle } from 'lucide-react';
import { OrderStatus, formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';

interface OrderListItem {
  id: number;
  orderCode: string;
  quantity: number;
  unitPriceVnd: number;
  totalVnd: number;
  status: OrderStatus;
  paymentMethod: string;
  source: string;
  reservedUntil: string | null;
  paidAt: string | null;
  createdAt: string;
  productSnapshotJson: { name?: string };
  botUser: { id: number; telegramUserId: string; username: string | null; firstName: string | null };
  product: { id: number; name: string };
}

interface OrdersResponse {
  pagination: { page: number; total: number; totalPages: number };
  items: OrderListItem[];
}

const ORDER_STATUS_STYLE: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'bg-amber-100 text-amber-800',
  PAID: 'bg-blue-100 text-blue-800',
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  EXPIRED: 'bg-slate-200 text-slate-600',
  CANCELLED: 'bg-slate-200 text-slate-600',
  EXCEPTION: 'bg-red-100 text-red-700',
  REFUNDED: 'bg-rose-100 text-rose-700',
};

export function OrdersPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [showTestModal, setShowTestModal] = useState(false);
  const [testUserId, setTestUserId] = useState('');
  const [testProductId, setTestProductId] = useState('');
  const [testQty, setTestQty] = useState('1');
  const [notice, setNotice] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['orders', botId, statusFilter, search],
    queryFn: () => {
      const qs = new URLSearchParams({ bot_id: botId });
      if (statusFilter) qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<OrdersResponse>(`/admin/orders?${qs.toString()}`);
    },
    enabled: Boolean(botId),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-select', botId],
    queryFn: () =>
      apiFetch<{ id: number; name: string; availableCount: number; stockMode: string }[]>(
        `/admin/products?bot_id=${botId}`,
      ),
    enabled: Boolean(botId) && showTestModal,
  });

  const { data: usersData } = useQuery({
    queryKey: ['users-select', botId],
    queryFn: () =>
      apiFetch<{ items: { id: number; username: string | null; firstName: string | null }[] }>(
        `/admin/users?bot_id=${botId}`,
      ),
    enabled: Boolean(botId) && showTestModal,
  });

  const createTestMutation = useMutation({
    mutationFn: () =>
      apiFetch('/admin/orders/test-create', {
        method: 'POST',
        body: JSON.stringify({
          botId: Number(botId),
          botUserId: Number(testUserId || usersData?.items[0]?.id),
          productId: Number(testProductId || products[0]?.id),
          quantity: Number(testQty),
        }),
      }),
    onSuccess: () => {
      setShowTestModal(false);
      setNotice('Đã tạo đơn test & khoá giữ kho thành công!');
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Lỗi tạo đơn'),
  });

  const confirmMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ deliveredCount: number }>(`/admin/orders/${id}/confirm-manual`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Xác nhận thủ công từ Web Admin' }),
      }),
    onSuccess: (res) => {
      setNotice(
        `Đã xác nhận đơn, chuyển ${res.deliveredCount} tài khoản sang SOLD và đưa vào hàng đợi gửi Telegram!`,
      );
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Lỗi xác nhận'),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ releasedAccounts: number }>(`/admin/orders/${id}/cancel`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setNotice(`Đã huỷ đơn và nhả ${res.releasedAccounts} tài khoản về Còn lại.`);
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Lỗi huỷ đơn'),
  });

  const handleTestSubmit = (e: FormEvent) => {
    e.preventDefault();
    createTestMutation.mutate();
  };

  if (!botId) {
    return <div className="text-sm text-slate-500">Chọn Bot để xem Đơn hàng.</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Quản lý Đơn hàng</h1>
          <p className="text-sm text-slate-500">
            Chế độ trước cổng thanh toán: bấm «Xác nhận thu tiền» để test nhả tài khoản tự động.
          </p>
        </div>
        <button
          onClick={() => setShowTestModal((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Tạo đơn test giữ kho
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

      {showTestModal && (
        <form
          onSubmit={handleTestSubmit}
          className="bg-white rounded-xl border border-indigo-200 p-5 grid grid-cols-1 md:grid-cols-4 gap-4"
        >
          <div>
            <label className="text-xs font-medium text-slate-600">Khách hàng</label>
            <select
              value={testUserId}
              onChange={(e) => setTestUserId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {(usersData?.items ?? []).length === 0 ? (
                <option value="">(Hãy tạo user demo ở mục Người dùng)</option>
              ) : (
                usersData?.items.map((u) => (
                  <option key={u.id} value={u.id}>
                    #{u.id} · {u.username ? `@${u.username}` : u.firstName}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="text-xs font-medium text-slate-600">Sản phẩm</label>
            <select
              value={testProductId}
              onChange={(e) => setTestProductId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  #{p.id} · {p.name} (
                  {p.stockMode === 'INFINITE' ? '∞' : `Còn ${p.availableCount}`})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Số lượng</label>
            <input
              type="number"
              min={1}
              value={testQty}
              onChange={(e) => setTestQty(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowTestModal(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={createTestMutation.isPending}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium cursor-pointer"
            >
              Khóa kho & Tạo đơn
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center gap-3">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
        >
          <option value="">Tất cả trạng thái</option>
          <option value="PENDING_PAYMENT">Chờ thanh toán</option>
          <option value="DELIVERED">Đã giao (DELIVERED)</option>
          <option value="EXPIRED">Hết hạn</option>
          <option value="CANCELLED">Đã huỷ</option>
        </select>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm theo mã đơn (NT...) hoặc username..."
          className="flex-1 min-w-[220px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Mã đơn</th>
              <th className="px-4 py-3">Khách hàng</th>
              <th className="px-4 py-3">Sản phẩm × SL</th>
              <th className="px-4 py-3">Tổng tiền</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3">Thời gian</th>
              <th className="px-4 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-sm text-slate-500">
                  Đang tải...
                </td>
              </tr>
            ) : (data?.items.length ?? 0) === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-sm text-slate-500">
                  Chưa có đơn hàng nào.
                </td>
              </tr>
            ) : (
              data?.items.map((o) => (
                <tr key={o.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                    {o.orderCode}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700">
                    <div className="font-medium">
                      {o.botUser.username
                        ? `@${o.botUser.username}`
                        : o.botUser.firstName ?? 'User'}
                    </div>
                    <div className="text-slate-400">{o.botUser.telegramUserId}</div>
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-800">
                    {o.productSnapshotJson?.name ?? o.product.name}{' '}
                    <span className="font-semibold text-indigo-600">×{o.quantity}</span>
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-slate-900 whitespace-nowrap">
                    {formatVnd(o.totalVnd)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${ORDER_STATUS_STYLE[o.status]}`}
                    >
                      {o.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                    {new Date(o.createdAt).toLocaleString('vi-VN')}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                    {o.status === 'PENDING_PAYMENT' && (
                      <>
                        <button
                          onClick={() => confirmMutation.mutate(o.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Xác nhận thu tiền
                        </button>
                        <button
                          onClick={() => cancelMutation.mutate(o.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Huỷ
                        </button>
                      </>
                    )}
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
