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
import { AdminOrderStatus, adminOrderStatuses, OrderStatus, formatVnd } from '@bot/shared';
import { ApiError, apiDownloadCsv, apiFetch } from '../lib/api';
import {
  INPUT_CLS,
  Modal,
  NoticeBanner,
  PageHeader,
  SELECT_CLS,
  SurfaceCard,
} from '../components/ui';
import { Input } from '../components/ui/input';
import { Button } from '../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';

type UsdtInvoice = {
  method?: 'UID' | 'BSC' | 'TRX' | 'ETH'; usdtAmount: string; usdtRateVnd: number;
  network: string; payId: string; walletAddress: string;
};

type SupplierPurchase = { status: 'QUEUED' | 'ACQUIRED' | 'REVIEW'; issue: string | null };

interface OrderListItem {
  adminStatus: AdminOrderStatus | null;
  id: number;
  orderCode: string;
  quantity: number;
  unitPriceVnd: number;
  totalVnd: number;
  status: OrderStatus;
  paymentMethod: string;
  paymentChannelId: number | string | null;
  source: string;
  reservedUntil: string | null;
  paidAt: string | null;
  createdAt: string;
  productSnapshotJson: { name?: string; testOnly?: boolean; requireDeliveryAnswer?: boolean; checkout?: { binance?: UsdtInvoice; qrMethod?: 'BANKING' | 'MOMO'; momoOffsetVnd?: number } };
  botUser: { id: number; telegramUserId: string; username: string | null; firstName: string | null };
  product: { id: number; name: string };
  supplierPurchase: SupplierPurchase | null;
  deliveryFailed?: boolean;
  deliveryAnswer?: string | null;
}

function invoiceMethod(order: OrderListItem) {
  if (order.productSnapshotJson?.testOnly) return 'Đơn thử giữ kho';
  const checkout = order.productSnapshotJson?.checkout;
  if (checkout?.binance) return checkout.binance.usdtAmount + ' USDT · ' + (checkout.binance.method ? checkout.binance.network : 'Binance (cũ)');
  if (checkout?.qrMethod === 'MOMO') return `MoMo (+${checkout.momoOffsetVnd}đ)`;
  if (checkout?.qrMethod === 'BANKING') return 'Ngân hàng';
  if (checkout?.momoOffsetVnd) return `VietQR cũ (+${checkout.momoOffsetVnd}đ)`;
  return order.paymentChannelId ? 'VietQR' : order.paymentMethod;
}

interface OrderDetail extends OrderListItem {
  canEditStatus: boolean;
  binanceReceipt?: string | null;
  statusOptions: OrderStatus[];
  partialRefundVnd: string | null;
  deliveryAnswer: string | null;
  warrantyExpiresAt: string | null;
  deliveryJob?: {
    status: 'PENDING' | 'PROCESSING' | 'DONE' | 'FAILED';
    attempts: number;
    lastError: string | null;
    updatedAt: string;
  } | null;
  canRetryDelivery?: boolean;
  supplierPurchase: (SupplierPurchase & {
    supplier: { name: string }; sku: string; upstreamOrderId: string | null; requestedAt: string | null;
    costVnd: number | string | null; expiresAt: string | null; needsReconciliation: boolean;
  }) | null;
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

type DisplayStatus = OrderStatus | AdminOrderStatus;
const progressColor = 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300';
const ORDER_PILL: Record<DisplayStatus, { label: string; cls: string }> = {
  COLLECTING_INFO: { label: adminOrderStatuses.COLLECTING_INFO, cls: progressColor },
  PROCESSING: { label: adminOrderStatuses.PROCESSING, cls: progressColor },
  FULFILLING: { label: adminOrderStatuses.FULFILLING, cls: progressColor },
  PARTIALLY_DELIVERED: { label: adminOrderStatuses.PARTIALLY_DELIVERED, cls: progressColor },
  CHECKING_PAYMENT: { label: adminOrderStatuses.CHECKING_PAYMENT, cls: progressColor },
  PENDING_PAYMENT: {
    label: 'Chờ thanh toán',
    cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  },
  PAID: {
    label: adminOrderStatuses.PAID,
    cls: 'bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-300',
  },
  DELIVERED: {
    label: adminOrderStatuses.DELIVERED,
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
    label: 'Đã hoàn tiền',
    cls: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400',
  },
};

function UsdtReceipt({ order, invoice }: { order: OrderDetail; invoice: UsdtInvoice }) {
  const qc = useQueryClient();
  const [reference, setReference] = useState('');
  const [reviewedCode, setReviewedCode] = useState('');
  const [ambiguous, setAmbiguous] = useState(false);
  const uid = invoice.method === 'UID';
  const expired = order.status === 'EXPIRED' || (!!order.reservedUntil && Date.parse(order.reservedUntil) <= Date.now());
  const canConfirm = order.canEditStatus && !order.paidAt && !!order.reservedUntil
    && ['PENDING_PAYMENT', 'EXPIRED'].includes(order.status);
  const confirm = useMutation({
    mutationFn: () => apiFetch(`/admin/orders/${order.id}/confirm-binance`, {
      method: 'POST', body: JSON.stringify({ reference: reference.trim(), reviewedOrderCode: ambiguous ? reviewedCode.trim().toUpperCase() : undefined }),
    }),
    onError: error => {
      if (error instanceof ApiError && error.code === 'BINANCE_AMBIGUOUS_RECEIPT') setAmbiguous(true);
    },
    onSuccess: async () => {
      await Promise.all(['orders', 'order-detail', 'products', 'dashboard'].map(key => qc.invalidateQueries({ queryKey: [key] })));
    },
  });
  return <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
    <p className="font-semibold">{invoice.network} · {invoice.usdtAmount} USDT</p>
    <p className="break-all font-mono text-xs">{invoice.payId || invoice.walletAddress}</p>
    <p className="text-xs text-muted-foreground">1 USDT = {invoice.usdtRateVnd.toLocaleString('vi-VN')} VND</p>
    {canConfirm && <>
      {expired && <p className="text-xs text-amber-700 dark:text-amber-300">Đơn đã hết hạn. Nếu khách chuyển đúng hạn, hệ thống sẽ ghi nhận tiền và chờ bạn chọn cấp hàng hoặc ghi nhận hoàn tiền.</p>}
      <p className="text-xs leading-relaxed">Hệ thống luôn kiểm tra khoản thu qua Binance API. Đối chiếu người gửi với khách trước khi giao.</p>
      <label className="grid gap-1.5 text-xs font-medium">
        {uid ? 'Mã giao dịch Binance' : 'TxID trên blockchain'}
        <Input className="font-mono" value={reference} maxLength={100} disabled={confirm.isPending}
          onChange={e => { setReference(e.target.value); setAmbiguous(false); setReviewedCode(''); confirm.reset(); }} autoComplete="off" />
      </label>
      {confirm.isError && <p role="alert" className="text-xs text-destructive">{confirm.error.message}</p>}
      {ambiguous && <label className="grid gap-1.5 text-xs font-medium">
        Mã đơn đã đối chiếu với khách
        <Input value={reviewedCode} autoComplete="off" maxLength={25} disabled={confirm.isPending}
          onChange={event => setReviewedCode(event.target.value)} />
      </label>}
      <Button type="button" disabled={!reference.trim() || confirm.isPending || confirm.isSuccess
        || (ambiguous && reviewedCode.trim().toUpperCase() !== order.orderCode)}
        onClick={() => confirm.mutate()}>{confirm.isPending ? 'Đang xử lý…' : expired ? 'Đối soát khoản đã nhận' : 'Kiểm tra và giao hàng'}</Button>
    </>}
    {order.binanceReceipt && <p className="break-all text-xs">Giao dịch đã ghi nhận · {order.binanceReceipt}</p>}
  </div>;
}

function OrderStatusEditor({ order }: { order: OrderDetail }) {
  const qc = useQueryClient();
  const current = order.adminStatus ?? order.status;
  const [status, setSelected] = useState<DisplayStatus>(current);
  const displayOnly = !order.statusOptions.some(option => option === status);
  const recordingRefund = status === 'REFUNDED' && order.status !== 'REFUNDED';
  const binance = order.productSnapshotJson?.checkout?.binance;
  const refundBlocked = recordingRefund && displayOnly;
  const canSave = !refundBlocked && (status !== current || recordingRefund);
  const save = useMutation({
    mutationFn: () => {
      const action = displayOnly ? 'admin-status' : status === 'PAID' ? 'confirm-manual' : status === 'CANCELLED' ? 'cancel' : 'status';
      return apiFetch(`/admin/orders/${order.id}/${action}`, {
        method: 'POST',
        body: displayOnly ? JSON.stringify({ previousStatus: order.status, previousDisplay: current, status })
          : action === 'status' ? JSON.stringify({
            previousStatus: order.status, status,
            expectedRefundVnd: recordingRefund ? order.partialRefundVnd ?? undefined : undefined,
          }) : undefined,
      });
    },
    onSettled: async () => {
      await Promise.all(['orders', 'order-detail', 'products', 'dashboard'].map(key =>
        qc.invalidateQueries({ queryKey: [key] }),
      ));
    },
  });
  return (
    <div className="space-y-1.5">
      <label htmlFor="order-status" className="block text-xs font-medium">Cập nhật trạng thái</label>
      <div className="flex items-center gap-2">
        <Select value={status} disabled={save.isPending} onValueChange={value => { setSelected(value as DisplayStatus); save.reset(); }}>
          <SelectTrigger id="order-status" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
          <SelectContent className="z-[110]" onEscapeKeyDown={event => event.stopPropagation()}>
            {!(current in adminOrderStatuses) && <SelectItem disabled value={current}>{ORDER_PILL[current].label}</SelectItem>}
            {Object.entries(adminOrderStatuses).filter(([value]) =>
              !(binance && !order.paidAt && ['PAID', 'DELIVERED'].includes(value)) &&
              (!order.productSnapshotJson?.testOnly || value === current || order.statusOptions.includes(value as OrderDetail['status']))
            ).map(([value, label]) =>
              <SelectItem key={value} value={value}>{label}</SelectItem>,
            )}
          </SelectContent>
        </Select>
        <Button size="sm" disabled={save.isPending || !canSave} onClick={() => save.mutate()}>
          {save.isPending ? 'Đang lưu…' : recordingRefund ? 'Ghi nhận hoàn tiền' : 'Lưu'}
        </Button>
      </div>
      {order.adminStatus && <p className="text-xs text-muted-foreground">Trạng thái hệ thống: {ORDER_PILL[order.status].label}</p>}
      {refundBlocked && <p role="alert" className="text-xs text-destructive">
        Chưa thể ghi nhận hoàn tiền. Hãy đối soát đủ tiền đã nhận và chờ các tác vụ giao hàng, bảo hành kết thúc.
      </p>}
      {canSave && <p className="text-xs text-muted-foreground">
        {displayOnly ? 'Chỉ đổi trạng thái quản trị. Thanh toán, kho và tiến trình giao hàng của bot vẫn giữ nguyên.'
          : status === 'REFUNDED' ? `Chỉ lưu khi đã hoàn ${binance ? binance.usdtAmount + ' USDT' : formatVnd(BigInt(order.partialRefundVnd ?? order.totalVnd))} cho khách. Hệ thống không tự chuyển tiền hoặc cộng số dư.`
          : status === 'DELIVERED' ? 'Chỉ lưu khi đã giao hàng thủ công. Bot sẽ không gửi lại hàng.'
          : status === 'PAID' ? 'Xác nhận đã nhận tiền và bắt đầu giao hàng tự động.'
          : 'Huỷ đơn sẽ trả hàng đang giữ về kho.'}
      </p>}
      {save.isError && <p role="alert" className="text-xs text-destructive">{save.error.message}</p>}
    </div>
  );
}

function supplierStatus(order: OrderListItem) {
  if (order.status === 'PAID' && order.productSnapshotJson?.requireDeliveryAnswer && !order.deliveryAnswer) return 'Chờ thông tin nhận hàng';
  if (!order.supplierPurchase || order.status !== 'PAID') return null;
  switch (order.supplierPurchase.status) {
    case 'QUEUED': return 'Đang lấy hàng API';
    case 'ACQUIRED': return 'Đang gửi hàng qua Telegram';
    case 'REVIEW': return 'Hàng API cần xử lý';
  }
}

export function OrdersPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const initialStatus = searchParams.get('status') ?? '';
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [method, setMethod] = useState('all');
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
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
    refetchInterval: query => {
      const order = query.state.data;
      if (order?.status === 'DELIVERED' && order.paidAt && order.totalVnd > 0 && !order.statusOptions.includes('REFUNDED')) {
        return 3000;
      }
      return order?.status === 'PAID'
        && order.supplierPurchase?.status !== 'REVIEW'
        && order.deliveryJob?.status !== 'FAILED'
        ? 3000
        : false;
    },
  });

  const qs = new URLSearchParams({ bot_id: botId });
  if (statusFilter) qs.set('status', statusFilter);
  if (search.trim()) qs.set('search', search.trim());
  if (method !== 'all') qs.set('method', method);
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  const { data, isLoading, error: listError } = useQuery({
    queryKey: ['orders', botId, qs.toString(), page],
    queryFn: () => apiFetch<OrdersResponse>(`/admin/orders?${qs}&page=${page}`),
    enabled: Boolean(botId),
    refetchInterval: query => query.state.data?.items.some(order =>
      order.status === 'PAID' && order.supplierPurchase?.status !== 'REVIEW' && !order.deliveryFailed
    ) ? 5000 : false,
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-select', botId],
    queryFn: async () => (await apiFetch<{ id: number; name: string; availableCount: number; stockMode: string }[]>(
      `/admin/products?bot_id=${botId}`,
    )).filter(product => product.stockMode !== 'SUPPLIER_API'),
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
      apiFetch<{ deliveredCount: number; supplierQueued?: boolean }>(`/admin/orders/${id}/confirm-manual`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Xác nhận thủ công từ Web Admin' }),
      }),
    onSuccess: (res) => {
      setNotice({
        msg: res.supplierQueued ? 'Đã xác nhận thu tiền. Bot đang chuẩn bị lấy hàng từ shop nguồn.'
          : `Đã xác nhận đơn, chuyển ${res.deliveredCount} tài khoản sang SOLD và đưa vào hàng đợi gửi Telegram!`,
        tone: 'success',
      });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order-detail'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi xác nhận', tone: 'error' }),
  });

  const retrySupplier = useMutation({
    mutationFn: (id: number) => apiFetch(`/admin/orders/${id}/retry-supplier`, { method: 'POST' }),
    onSuccess: () => {
      setNotice({ msg: 'Đã đưa đơn vào hàng đợi xử lý lại.', tone: 'success' });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order-detail'] });
    },
  });

  const retryPayment = useMutation({
    mutationFn: (id: number) => apiFetch(`/admin/orders/${id}/retry-payment-delivery`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order-detail'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const retryDelivery = useMutation({
    mutationFn: (id: number) => apiFetch(`/admin/orders/${id}/retry-delivery`, { method: 'POST' }),
    onSuccess: () => {
      setNotice({ msg: 'Đã đưa đơn vào hàng đợi gửi lại qua Telegram (không trừ kho hay mua lại).', tone: 'success' });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order-detail'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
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
        subtitle="Dưới tổng tiền là phương thức tạo QR. Để xác minh tiền đã về, hãy đối chiếu giao dịch trong mục Thanh toán."
        actions={
          <>
            <Button
              type="button"
              onClick={() => {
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
              size="toolbar"
              variant="toolbarSecondary"
            >
              <Download className="size-3.5" />
              Xuất CSV
            </Button>
            <Button
              type="button"
              onClick={() => setShowTestModal((v) => !v)}
              size="toolbar"
              variant="toolbarPrimary"
            >
              <Plus className="size-3.5" />
              Tạo đơn test giữ kho
            </Button>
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
        subtitle="Chỉ kiểm tra giữ và nhả kho. Đơn thử không thể xác nhận thanh toán, giao hàng hay ghi nhận doanh thu."
        icon={<ShoppingBag className="h-4.5 w-4.5" />}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <span className="text-[11px] text-[#8b9490]">
              Tự nhả kho sau 15 phút nếu chưa xác nhận
            </span>
            <div className="flex items-center gap-2">
              <Button size="toolbar" variant="toolbarSecondary"
                type="button"
                onClick={() => setShowTestModal(false)}
              >
                Huỷ
              </Button>
              <Button size="toolbar" variant="toolbarPrimary"
                type="submit"
                form="test-order-modal-form"
                disabled={createTestMutation.isPending}
              >
                Khoá kho & Tạo đơn
              </Button>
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
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
          className={SELECT_CLS}
        >
          <option value="">Tất cả trạng thái</option>
          {Object.entries(adminOrderStatuses).map(([value, label]) =>
            <option key={value} value={value}>{label}</option>,
          )}
          <option value="EXCEPTION">Ngoại lệ</option>
          <option value="EXPIRED">Hết hạn</option>
        </select>
        <Select value={method} onValueChange={value => { setMethod(value); setPage(1); }}>
          <SelectTrigger aria-label="Phương thức thanh toán" className="min-w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Mọi phương thức</SelectItem>
            <SelectItem value="BANK_TRANSFER">Ngân hàng / MoMo</SelectItem>
            <SelectItem value="POINTS">Số dư</SelectItem>
            <SelectItem value="BINANCE_USDT">Binance / USDT</SelectItem>
            <SelectItem value="MANUAL_DEV">Thủ công / thử</SelectItem>
          </SelectContent>
        </Select>
        <label className="flex items-center gap-2 text-xs">Từ
          <Input type="date" value={from} max={to || undefined} onChange={e => { setFrom(e.target.value); setPage(1); }} />
        </label>
        <label className="flex items-center gap-2 text-xs">Đến
          <Input type="date" value={to} min={from || undefined} onChange={e => { setTo(e.target.value); setPage(1); }} />
        </label>
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa39f]" />
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Tìm theo mã đơn, sản phẩm hoặc username..."
            className={`${INPUT_CLS} h-8.5 pl-8.5`}
          />
        </div>
      </SurfaceCard>

      {listError && <p role="alert" className="text-sm text-destructive">{listError.message}</p>}
      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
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
                  const pill = ORDER_PILL[o.adminStatus ?? o.status];
                  return (
                    <tr
                      key={o.id}
                      className="border-t border-neutral-100 transition hover:bg-neutral-50 dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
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
                        {(o.paymentChannelId || o.productSnapshotJson?.testOnly) && <div className="mt-1 text-xs font-normal text-muted-foreground">{invoiceMethod(o)}</div>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${pill.cls}`}
                        >
                          {pill.label}
                        </span>
                        {o.adminStatus && <div className="mt-1 text-xs text-muted-foreground">
                          Trạng thái hệ thống: {ORDER_PILL[o.status].label}
                        </div>}
                        {supplierStatus(o) && <div className={`mt-1 text-xs ${o.supplierPurchase?.status === 'REVIEW' ? 'text-destructive' : 'text-muted-foreground'}`}>
                          {supplierStatus(o)}
                        </div>}
                        {o.status === 'PAID' && o.deliveryFailed && o.supplierPurchase?.status !== 'REVIEW' && (
                          <div className="mt-1 text-xs text-destructive">Gửi Telegram thất bại</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                        {new Date(o.createdAt).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        <Button size="toolbar" variant="toolbarSecondary"
                          type="button"
                          onClick={() => setDetailOrderId(o.id)}
                        >
                          <Eye className="h-3 w-3" />
                          Chi tiết
                        </Button>
                        {o.status === 'PENDING_PAYMENT' && (
                          <>
                            {!o.productSnapshotJson?.testOnly && !o.paymentChannelId && !o.productSnapshotJson?.checkout?.binance && <Button size="toolbar" variant="toolbarPrimary"
                              onClick={() => confirmMutation.mutate(o.id)}
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Xác nhận thu tiền
                            </Button>}
                            <Button size="toolbar" variant="toolbarSecondary"
                              onClick={() => cancelMutation.mutate(o.id)}
                            >
                              <XCircle className="h-3 w-3" />
                              Huỷ
                            </Button>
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

      {data && (page > 1 || data.pagination.totalPages > 1) && <div className="flex items-center justify-end gap-3 text-sm">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trang trước</Button>
        <span>Trang {page} / {Math.max(1, data.pagination.totalPages)} · {data.pagination.total} đơn</span>
        <Button variant="outline" size="sm" disabled={page >= data.pagination.totalPages} onClick={() => setPage(page + 1)}>Trang sau</Button>
      </div>}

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
            <Button size="toolbar" variant="toolbarSecondary"
              type="button"
              onClick={() => setDetailOrderId(null)}
            >
              Đóng
            </Button>
          </>
        }
      >
        {detailLoading || !orderDetail ? (
          <div className="py-8 text-center text-xs text-[#8b9490]">
            Đang tải chi tiết đơn hàng...
          </div>
        ) : (
          <div className="space-y-4">
            {orderDetail.productSnapshotJson?.requireDeliveryAnswer && !orderDetail.deliveryAnswer && orderDetail.status === 'PAID' &&
              <p className="text-sm font-medium">Đã nhận tiền, đang chờ khách gửi thông tin nhận hàng.</p>}
            {orderDetail.deliveryAnswer && <section><h3 className="text-sm font-semibold">Thông tin nhận hàng</h3><p className="mt-1 whitespace-pre-wrap break-words text-sm">{orderDetail.deliveryAnswer}</p></section>}
            {orderDetail.canEditStatus && (orderDetail.paymentChannelId || orderDetail.binanceReceipt) && orderDetail.paidAt && orderDetail.status === 'EXCEPTION' && (
              <section className="space-y-2 rounded-md border border-border p-3 text-sm">
                <p>Đã nhận đủ tiền, chưa giao hàng. Kiểm tra kho và xác nhận với khách trước khi cấp hàng. Nếu đã hoàn tiền, hãy ghi nhận hoàn tiền trong phần trạng thái.</p>
                <Button size="sm" variant="outline" disabled={retryPayment.isPending} onClick={() => retryPayment.mutate(orderDetail.id)}>
                  {retryPayment.isPending ? 'Đang cấp hàng…' : 'Thử cấp hàng lại'}
                </Button>
                {retryPayment.isError && retryPayment.variables === orderDetail.id && <p role="alert" className="text-destructive">{retryPayment.error.message}</p>}
              </section>
            )}
            {orderDetail.status === 'PAID' && orderDetail.canRetryDelivery && orderDetail.supplierPurchase?.status !== 'REVIEW' && (
              <section className="space-y-2 rounded-md border border-border p-3 text-sm">
                <p>
                  Hàng đã được cấp cho đơn này nhưng chưa gửi xong qua Telegram.
                  {orderDetail.deliveryJob?.lastError ? ` Lý do gần nhất: ${orderDetail.deliveryJob.lastError}` : ''}
                </p>
                <Button size="sm" variant="outline" disabled={retryDelivery.isPending} onClick={() => retryDelivery.mutate(orderDetail.id)}>
                  {retryDelivery.isPending ? 'Đang đưa vào hàng đợi…' : 'Gửi lại hàng qua Telegram'}
                </Button>
                {retryDelivery.isError && retryDelivery.variables === orderDetail.id && <p role="alert" className="text-destructive">{retryDelivery.error.message}</p>}
              </section>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="text-[10.5px] text-[#8b9490]">Trạng thái</div>
                <div className="mt-1">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${ORDER_PILL[orderDetail.adminStatus ?? orderDetail.status].cls}`}
                  >
                    {ORDER_PILL[orderDetail.adminStatus ?? orderDetail.status].label}
                  </span>
                </div>
              </div>
              <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="text-[10.5px] text-[#8b9490]">Tổng tiền</div>
                <div className="mt-1 text-sm font-bold text-[#1c2220] dark:text-white">
                  {formatVnd(orderDetail.totalVnd)}
                </div>
              </div>
              <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="text-[10.5px] text-[#8b9490]">Khách hàng</div>
                <div className="mt-1 truncate text-xs font-semibold text-[#1c2220] dark:text-white">
                  {orderDetail.botUser.username
                    ? `@${orderDetail.botUser.username}`
                    : orderDetail.botUser.firstName ?? 'Khách'}
                </div>
              </div>
              <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="text-[10.5px] text-[#8b9490]">Phương thức trên đơn</div>
                <div className="mt-1 font-mono text-xs font-semibold text-[#1c2220] dark:text-white">
                  {invoiceMethod(orderDetail)}
                </div>
              </div>
            </div>

            {orderDetail.productSnapshotJson?.checkout?.binance?.method && (
              <UsdtReceipt key={orderDetail.id} order={orderDetail} invoice={orderDetail.productSnapshotJson.checkout.binance} />
            )}
            {orderDetail.status === 'PENDING_PAYMENT' && orderDetail.productSnapshotJson?.checkout?.binance
              && !orderDetail.productSnapshotJson.checkout.binance.method && (
              <p className="text-sm text-muted-foreground">Đơn Binance cũ thiếu phương thức nhận. Không thể xác minh qua API. Kiểm tra khoản thu với khách trước khi xử lý.</p>
            )}
            {orderDetail.canEditStatus && (
              <OrderStatusEditor key={`${orderDetail.id}-${orderDetail.status}-${orderDetail.adminStatus}-${orderDetail.partialRefundVnd}`} order={orderDetail} />
            )}

            <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 text-xs space-y-1 dark:border-white/[0.07] dark:bg-white/[0.02]">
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

            {orderDetail.supplierPurchase && <section className="space-y-2 rounded-xl border border-border p-3.5 text-xs">
              <h3 className="text-sm font-semibold">Nguồn hàng API</h3>
              <div className="grid gap-1 sm:grid-cols-2">
                <p>Shop nguồn <strong>{orderDetail.supplierPurchase.supplier.name}</strong></p>
                <p>Mã hàng <strong>{orderDetail.supplierPurchase.sku}</strong></p>
                {orderDetail.supplierPurchase.upstreamOrderId && <p>Mã đơn bên nguồn <strong>{orderDetail.supplierPurchase.upstreamOrderId}</strong></p>}
                {orderDetail.supplierPurchase.costVnd != null && <p>Giá vốn <strong>{formatVnd(BigInt(orderDetail.supplierPurchase.costVnd))}</strong></p>}
                {orderDetail.supplierPurchase.expiresAt && <p>Hạn sớm nhất <strong>{new Date(orderDetail.supplierPurchase.expiresAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</strong></p>}
              </div>
              {supplierStatus(orderDetail) && <p className="font-medium">{supplierStatus(orderDetail)}</p>}
              {orderDetail.supplierPurchase.issue && <p className="text-destructive">{orderDetail.supplierPurchase.issue}</p>}
              {orderDetail.status === 'PAID' && orderDetail.supplierPurchase.status === 'REVIEW' && (
                !orderDetail.supplierPurchase.needsReconciliation && (!orderDetail.supplierPurchase.upstreamOrderId || orderDetail.accounts.filter((a) => a.status === 'SOLD').length === orderDetail.quantity)
                  ? <Button size="toolbar" variant="toolbarSecondary" disabled={retrySupplier.isPending} onClick={() => retrySupplier.mutate(orderDetail.id)}>
                    {retrySupplier.isPending ? 'Đang đưa vào hàng đợi…' : orderDetail.supplierPurchase.upstreamOrderId ? 'Thử gửi lại' : 'Kiểm tra và thử lại'}
                  </Button>
                  : <p className="text-muted-foreground">{orderDetail.supplierPurchase.needsReconciliation
                    ? 'Kiểm tra lịch sử mua hàng Nastele trước khi đổi hàng hoặc hoàn tiền.'
                    : 'Đối soát với shop nguồn theo mã đơn trước khi đổi hàng hoặc hoàn tiền.'}</p>
              )}
              {retrySupplier.isError && retrySupplier.variables === orderDetail.id && <p role="alert" className="text-destructive">{retrySupplier.error.message}</p>}
            </section>}

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Tài khoản gắn với đơn ({orderDetail.accounts.length})
              </div>
              {orderDetail.accounts.length === 0 ? (
                <div className="rounded-lg border border-dashed border-neutral-200 p-4 text-center text-xs text-[#8b9490] dark:border-white/10">
                  Không có dòng tài khoản gắn với đơn này.
                </div>
              ) : (
                <div className="max-h-52 divide-y divide-neutral-100 overflow-y-auto rounded-xl border border-neutral-200 dark:divide-white/[0.06] dark:border-white/10">
                  {orderDetail.accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-2 text-xs dark:bg-[#121816]"
                    >
                      <span className="font-mono text-[#1c2220] dark:text-slate-200">
                        #{acc.id} · {acc.maskedCredential}
                      </span>
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10.5px] font-semibold text-[#55615d] dark:bg-white/[0.08] dark:text-slate-300">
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
