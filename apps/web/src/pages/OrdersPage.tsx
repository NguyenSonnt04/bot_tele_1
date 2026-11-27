import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Download,
  Eye,
  Plus,
  Search,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import { OrderStatus, formatVnd } from '@bot/shared';
import { apiDownloadCsv, apiFetch } from '../lib/api';
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLS,
  Modal,
  NoticeBanner,
  PageHeader,
  SELECT_CLS,
  SurfaceCard,
} from '../components/ui';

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

interface OrderDetail extends OrderListItem {
  warrantyExpiresAt: string | null;
  accounts: {
    id: number;
    status: string;
    maskedCredential: string;
    defectReason: string | null;
    soldAt: string | null;
  }[];
  tickets: {
    id: number;
    subject: string;
    status: string;
    createdAt: string;
  }[];
}

interface OrdersResponse {
  pagination: { page: number; total: number; totalPages: number };
  items: OrderListItem[];
}

const ORDER_PILL: Record<OrderStatus, { label: string; cls: string }> = {
  PENDING_PAYMENT: {
    label: 'Chờ thanh toán',
    cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  },
  PAID: {
    label: 'Đã thanh toán',
    cls: 'bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-300',
  },
  DELIVERED: {
    label: 'Đã giao',
    cls: 'bg-[#e8f7ef] text-[#24945f] dark:bg-emerald-500/15 dark:text-emerald-400',
  },
  EXPIRED: {
    label: 'Hết hạn',
    cls: 'bg-[#f3f4f6] text-[#6d7878] dark:bg-white/[0.08] dark:text-slate-400',
  },
  CANCELLED: {
    label: 'Đã huỷ',
    cls: 'bg-[#f3f4f6] text-[#6d7878] dark:bg-white/[0.08] dark:text-slate-400',
  },
  EXCEPTION: {
    label: 'Ngoại lệ',
    cls: 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400',
  },
  REFUNDED: {
    label: 'Đã hoàn',
    cls: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400',
  },
};

export function OrdersPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const initialStatus = searchParams.get('status') ?? '';
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [search, setSearch] = useState('');
  const [showTestModal, setShowTestModal] = useState(false);
  const [detailOrderId, setDetailOrderId] = useState<number | null>(null);
  const [testUserId, setTestUserId] = useState('');
  const [testProductId, setTestProductId] = useState('');
  const [testQty, setTestQty] = useState('1');
  const [notice, setNotice] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const { data: orderDetail, isLoading: detailLoading } = useQuery({
    queryKey: ['order-detail', detailOrderId],
    queryFn: () => apiFetch<OrderDetail>(`/admin/orders/${detailOrderId}`),
    enabled: Boolean(detailOrderId),
  });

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
      setNotice({ msg: 'Đã tạo đơn test & khoá giữ kho thành công!', tone: 'success' });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi tạo đơn', tone: 'error' }),
  });

  const confirmMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ deliveredCount: number }>(`/admin/orders/${id}/confirm-manual`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Xác nhận thủ công từ Web Admin' }),
      }),
    onSuccess: (res) => {
      setNotice({
        msg: `Đã xác nhận đơn, chuyển ${res.deliveredCount} tài khoản sang SOLD và đưa vào hàng đợi gửi Telegram!`,
        tone: 'success',
      });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi xác nhận', tone: 'error' }),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ releasedAccounts: number }>(`/admin/orders/${id}/cancel`, {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setNotice({
        msg: `Đã huỷ đơn và nhả ${res.releasedAccounts} tài khoản về Còn lại.`,
        tone: 'info',
      });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi huỷ đơn', tone: 'error' }),
  });

  const handleTestSubmit = (e: FormEvent) => {
    e.preventDefault();
    createTestMutation.mutate();
  };

  if (!botId) {
    return (
      <SurfaceCard className="p-8 text-center text-sm text-[#6d7878]">
        Chọn Bot để xem Đơn hàng.
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Đơn hàng"
        subtitle="Chế độ trước cổng thanh toán: bấm «Xác nhận thu tiền» để test nhả tài khoản tự động."
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                const qs = new URLSearchParams({ bot_id: botId });
                if (statusFilter) qs.set('status', statusFilter);
                apiDownloadCsv(
                  `/admin/exports/orders.csv?${qs.toString()}`,
                  `orders-bot-${botId}.csv`,
                ).catch((err) =>
                  setNotice({
                    msg: err instanceof Error ? err.message : 'Lỗi xuất CSV',
                    tone: 'error',
                  }),
                );
              }}
              className={BTN_SECONDARY}
            >
              <Download className="h-3.5 w-3.5" />
              Xuất CSV
            </button>
            <button
              onClick={() => setShowTestModal((v) => !v)}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              Tạo đơn test giữ kho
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
        open={showTestModal}
        onClose={() => setShowTestModal(false)}
        title="Tạo đơn test giữ kho"
        subtitle="Giữ kho tài khoản trong 15 phút (FOR UPDATE SKIP LOCKED) để kiểm tra luồng xác nhận và giao hàng."
        icon={<ShoppingBag className="h-4.5 w-4.5" />}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <span className="text-[11px] text-[#8b9490]">
              Tự nhả kho sau 15 phút nếu chưa xác nhận
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTestModal(false)}
                className="inline-flex h-8.5 items-center rounded-lg border border-[#e3e1db] bg-white px-3.5 text-xs font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="submit"
                form="test-order-modal-form"
                disabled={createTestMutation.isPending}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-primary-500 px-4 text-xs font-semibold text-white transition hover:bg-primary-600 disabled:opacity-50 cursor-pointer"
              >
                Khoá kho & Tạo đơn
              </button>
            </div>
          </>
        }
      >
        <form
          id="test-order-modal-form"
          onSubmit={handleTestSubmit}
          className="space-y-4"
        >
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
              Khách hàng
            </label>
            <select
              value={testUserId}
              onChange={(e) => setTestUserId(e.target.value)}
              className={`${SELECT_CLS} w-full`}
            >
              {(usersData?.items ?? []).length === 0 ? (
                <option value="">(Tạo user demo ở mục Khách hàng trước)</option>
              ) : (
                usersData?.items.map((u) => (
                  <option key={u.id} value={u.id}>
                    #{u.id} · {u.username ? `@${u.username}` : u.firstName}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Sản phẩm
              </label>
              <select
                value={testProductId}
                onChange={(e) => setTestProductId(e.target.value)}
                className={`${SELECT_CLS} w-full`}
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
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Số lượng
              </label>
              <input
                type="number"
                min={1}
                value={testQty}
                onChange={(e) => setTestQty(e.target.value)}
                className={INPUT_CLS}
              />
            </div>
          </div>
        </form>
      </Modal>

      <SurfaceCard className="p-3.5 flex flex-wrap items-center gap-2.5">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className={SELECT_CLS}
        >
          <option value="">Tất cả trạng thái</option>
          <option value="PENDING_PAYMENT">Chờ thanh toán</option>
          <option value="DELIVERED">Đã giao</option>
          <option value="EXPIRED">Hết hạn</option>
          <option value="CANCELLED">Đã huỷ</option>
        </select>
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa39f]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo mã đơn (NT...) hoặc username..."
            className={`${INPUT_CLS} h-8.5 pl-8.5`}
          />
        </div>
      </SurfaceCard>

      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-[#eceae4] bg-[#faf9f6] text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Mã đơn</th>
                <th className="px-4 py-3">Khách hàng</th>
                <th className="px-4 py-3">Sản phẩm × SL</th>
                <th className="px-4 py-3 text-right">Tổng tiền</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Đang tải đơn hàng...
                  </td>
                </tr>
              ) : (data?.items.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Chưa có đơn hàng nào.
                  </td>
                </tr>
              ) : (
                data?.items.map((o) => {
                  const pill = ORDER_PILL[o.status];
                  return (
                    <tr
                      key={o.id}
                      className="border-t border-[#f0eee9] transition hover:bg-[#faf9f6] dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[#1c2220] dark:text-white">
                        {o.orderCode}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-semibold text-[#1c2220] dark:text-slate-200">
                          {o.botUser.username
                            ? `@${o.botUser.username}`
                            : o.botUser.firstName ?? 'Khách'}
                        </div>
                        <div className="font-mono text-[11px] text-[#8b9490]">{o.botUser.telegramUserId}</div>
                      </td>
                      <td className="px-4 py-3 text-[13px] text-[#1c2220] dark:text-slate-200">
                        {o.productSnapshotJson?.name ?? o.product.name}{' '}
                        <span className="font-semibold text-primary-600 dark:text-primary-400">×{o.quantity}</span>
                      </td>
                      <td className="px-4 py-3 text-right text-[13px] font-bold text-[#1c2220] dark:text-white whitespace-nowrap">
                        {formatVnd(o.totalVnd)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${pill.cls}`}
                        >
                          {pill.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                        {new Date(o.createdAt).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailOrderId(o.id)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-[#e3e1db] bg-white px-2.5 text-[11.5px] font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
                        >
                          <Eye className="h-3 w-3" />
                          Chi tiết
                        </button>
                        {o.status === 'PENDING_PAYMENT' && (
                          <>
                            <button
                              onClick={() => confirmMutation.mutate(o.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md bg-primary-500 px-2.5 text-[11.5px] font-semibold text-white transition hover:bg-primary-600 cursor-pointer"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Xác nhận thu tiền
                            </button>
                            <button
                              onClick={() => cancelMutation.mutate(o.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#e3e1db] bg-white px-2.5 text-[11.5px] font-medium text-[#64706c] transition hover:bg-[#f4f3ee] hover:text-[#1c2220] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 cursor-pointer"
                            >
                              <XCircle className="h-3 w-3" />
                              Huỷ
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </SurfaceCard>

      {/* Order Detail Animated Modal */}
      <Modal
        open={Boolean(detailOrderId)}
        onClose={() => setDetailOrderId(null)}
        title={
          orderDetail
            ? `Chi tiết đơn hàng ${orderDetail.orderCode}`
            : 'Chi tiết đơn hàng'
        }
        subtitle="Thông tin khách hàng, tài khoản đã giao (dạng che bảo mật) và lịch sử bảo hành."
        icon={<ShoppingBag className="h-4.5 w-4.5" />}
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <span className="text-[11px] text-[#8b9490]">
              Xem rõ tài khoản gốc tại mục Kho acc của sản phẩm (có ghi Audit log)
            </span>
            <button
              type="button"
              onClick={() => setDetailOrderId(null)}
              className={BTN_SECONDARY}
            >
              Đóng
            </button>
          </>
        }
      >
        {detailLoading || !orderDetail ? (
          <div className="py-8 text-center text-xs text-[#8b9490]">
            Đang tải chi tiết đơn hàng...
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-[#ebe9e3] bg-[#faf9f6] p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="text-[10.5px] text-[#8b9490]">Trạng thái</div>
                <div className="mt-1">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${ORDER_PILL[orderDetail.status].cls}`}
                  >
                    {ORDER_PILL[orderDetail.status].label}
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-[#ebe9e3] bg-[#faf9f6] p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="text-[10.5px] text-[#8b9490]">Tổng tiền</div>
                <div className="mt-1 text-sm font-bold text-[#1c2220] dark:text-white">
                  {formatVnd(orderDetail.totalVnd)}
                </div>
              </div>
              <div className="rounded-lg border border-[#ebe9e3] bg-[#faf9f6] p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="text-[10.5px] text-[#8b9490]">Khách hàng</div>
                <div className="mt-1 truncate text-xs font-semibold text-[#1c2220] dark:text-white">
                  {orderDetail.botUser.username
                    ? `@${orderDetail.botUser.username}`
                    : orderDetail.botUser.firstName ?? 'Khách'}
                </div>
              </div>
              <div className="rounded-lg border border-[#ebe9e3] bg-[#faf9f6] p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="text-[10.5px] text-[#8b9490]">Phương thức</div>
                <div className="mt-1 font-mono text-xs font-semibold text-[#1c2220] dark:text-white">
                  {orderDetail.paymentMethod}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#ebe9e3] bg-[#faf9f6] p-3.5 text-xs space-y-1 dark:border-white/[0.07] dark:bg-white/[0.02]">
              <div className="font-semibold text-[#1c2220] dark:text-white">
                {orderDetail.productSnapshotJson?.name ?? orderDetail.product.name} ×{' '}
                {orderDetail.quantity}
              </div>
              <div className="text-[#64706c]">
                Tạo lúc: {new Date(orderDetail.createdAt).toLocaleString('vi-VN')}
                {orderDetail.paidAt &&
                  ` · Thanh toán: ${new Date(orderDetail.paidAt).toLocaleString('vi-VN')}`}
                {orderDetail.warrantyExpiresAt &&
                  ` · Hạn BH: ${new Date(orderDetail.warrantyExpiresAt).toLocaleString('vi-VN')}`}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Tài khoản gắn với đơn ({orderDetail.accounts.length})
              </div>
              {orderDetail.accounts.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#e3e1db] p-4 text-center text-xs text-[#8b9490] dark:border-white/10">
                  Không có dòng tài khoản gắn với đơn này.
                </div>
              ) : (
                <div className="max-h-52 divide-y divide-[#efede8] overflow-y-auto rounded-xl border border-[#e7e5e0] dark:divide-white/[0.06] dark:border-white/10">
                  {orderDetail.accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-2 text-xs dark:bg-[#121816]"
                    >
                      <span className="font-mono text-[#1c2220] dark:text-slate-200">
                        #{acc.id} · {acc.maskedCredential}
                      </span>
                      <span className="rounded-full bg-[#f2f1ec] px-2 py-0.5 text-[10.5px] font-semibold text-[#55615d] dark:bg-white/[0.08] dark:text-slate-300">
                        {acc.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
