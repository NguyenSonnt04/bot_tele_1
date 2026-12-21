import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  ShoppingBag,
  X,
  XCircle,
} from 'lucide-react';
import { AccountStatus, AdminOrderStatus, adminOrderStatuses, OrderStatus, formatVnd } from '@bot/shared';
import { ApiError, apiDownloadCsv, apiFetch } from '../lib/api';
import { NoticeBanner, PageHeader, SurfaceCard } from '../components/ui';
import { botInput, botMenu, botOption, botSelect } from '../components/bot-control-styles';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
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
  if (order.paymentChannelId) return 'VietQR';
  switch (order.paymentMethod) {
    case 'POINTS': return 'Số dư';
    case 'MANUAL_DEV': return 'Thủ công';
    case 'BANK_TRANSFER': return 'Ngân hàng';
    case 'BINANCE_USDT': return 'Binance / USDT';
    default: return order.paymentMethod;
  }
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
    costVnd: number | string | null; expiresAt: string | null; needsReconciliation: boolean; canFetchDelivery: boolean;
    canReplaceItems: boolean; minMinutes: number;
  }) | null;
  accounts: {
    id: number;
    status: AccountStatus;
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

function SupplierReplacement({ order }: { order: OrderDetail }) {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const minMinutes = order.supplierPurchase?.minMinutes ?? 0;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const items = String(values.get('items')).split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    if (items.length !== order.quantity) return setError(`Nhập đủ ${order.quantity} tài khoản, mỗi dòng một tài khoản.`);
    if (!window.confirm(`Gửi ${items.length} tài khoản thay thế cho đơn #${order.orderCode} qua Telegram?`)) return;
    const expiry = String(values.get('expiry') ?? '');
    setPending(true);
    setError('');
    try {
      // Do not retain credentials in the mutation cache or in order detail state.
      await apiFetch(`/admin/orders/${order.id}/replace-supplier-items`, {
        method: 'POST', body: JSON.stringify({ items, expiresAt: expiry ? new Date(expiry).toISOString() : undefined }),
      });
      form.reset();
      await Promise.all(['orders', 'order-detail', 'products'].map(key => qc.invalidateQueries({ queryKey: [key] })));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chưa đổi được hàng. Hãy kiểm tra lại đơn.');
    } finally {
      setPending(false);
    }
  }
  return <form onSubmit={submit} autoComplete="off" className="space-y-2 border-t border-border pt-3">
    <p>Đối chiếu mã đơn với shop nguồn. Nếu đã hoàn tiền cho khách, ghi nhận hoàn ở phần trạng thái đơn.</p>
    <label className="block space-y-1">
      <span className="font-medium">Đổi toàn bộ lô · {order.quantity} tài khoản mới, mỗi dòng một tài khoản</span>
      <Textarea required name="items" spellCheck={false} autoComplete="off" disabled={pending} />
    </label>
    <label className="block space-y-1">
      <span>Hạn sớm nhất theo giờ máy {minMinutes > 0 ? `(còn trên ${minMinutes} phút)` : '(nếu có)'}</span>
      <Input name="expiry" type="datetime-local" required={minMinutes > 0} disabled={pending} />
    </label>
    <Button size="toolbar" type="submit" disabled={pending}>{pending ? 'Đang kiểm tra…' : 'Kiểm tra và gửi hàng đổi'}</Button>
    <p className="text-muted-foreground">Bot chỉ gửi hàng vừa nhập và giữ nguyên giá vốn, không đặt mua thêm.</p>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </form>;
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
    cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
  },
  EXPIRED: {
    label: 'Hết hạn',
    cls: 'bg-muted text-muted-foreground',
  },
  CANCELLED: {
    label: 'Đã huỷ',
    cls: 'bg-muted text-muted-foreground',
  },
  EXCEPTION: {
    label: 'Ngoại lệ',
    cls: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-400',
  },
  REFUNDED: {
    label: 'Đã hoàn tiền',
    cls: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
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
        <Input className={`${botInput} font-mono`} value={reference} maxLength={100} disabled={confirm.isPending}
          onChange={e => { setReference(e.target.value); setAmbiguous(false); setReviewedCode(''); confirm.reset(); }} autoComplete="off" />
      </label>
      {confirm.isError && <p role="alert" className="text-xs text-destructive">{confirm.error.message}</p>}
      {ambiguous && <label className="grid gap-1.5 text-xs font-medium">
        Mã đơn đã đối chiếu với khách
        <Input className={botInput} value={reviewedCode} autoComplete="off" maxLength={25} disabled={confirm.isPending}
          onChange={event => setReviewedCode(event.target.value)} />
      </label>}
      <Button size="toolbar" variant="toolbarPrimary" type="button" disabled={!reference.trim() || confirm.isPending || confirm.isSuccess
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
      <div className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Select value={status} disabled={save.isPending} onValueChange={value => { setSelected(value as DisplayStatus); save.reset(); }}>
          <SelectTrigger id="order-status" size="sm" className={botSelect}><SelectValue /></SelectTrigger>
          <SelectContent position="popper" className={botMenu}>
            {!(current in adminOrderStatuses) && <SelectItem disabled value={current}>{ORDER_PILL[current].label}</SelectItem>}
            {Object.entries(adminOrderStatuses).filter(([value]) =>
              !(binance && !order.paidAt && ['PAID', 'DELIVERED'].includes(value)) &&
              (!order.productSnapshotJson?.testOnly || value === current || order.statusOptions.includes(value as OrderDetail['status']))
            ).map(([value, label]) =>
              <SelectItem className={botOption} key={value} value={value}>{label}</SelectItem>,
            )}
          </SelectContent>
        </Select>
        <Button size="toolbar" variant="toolbarPrimary" disabled={save.isPending || !canSave} onClick={() => save.mutate()}>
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

const orderTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const detailTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium',
});

const accountLabels: Record<AccountStatus, string> = {
  AVAILABLE: 'Còn lại', RESERVED: 'Đang giữ', SOLD: 'Đã bán',
  WARRANTY_REPLACED: 'Đổi bảo hành', DEFECTIVE: 'Lỗi / Cách ly',
};

function customerName({ botUser }: OrderListItem) {
  return botUser.username ? `@${botUser.username}` : botUser.firstName || 'Khách';
}

function OrderBadge({ order }: { order: OrderListItem }) {
  const pill = ORDER_PILL[order.adminStatus ?? order.status];
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-4 font-medium ${pill.cls}`}>
    <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
    {pill.label}
  </span>;
}

type QuickAction = { order: OrderListItem; action: 'confirm' | 'cancel' };

function OrderRow({ order, onDetail, onAction }: {
  order: OrderListItem;
  onDetail: () => void;
  onAction: (action: QuickAction) => void;
}) {
  const product = order.productSnapshotJson?.name ?? order.product.name;
  const fulfillment = supplierStatus(order);
  const pending = order.status === 'PENDING_PAYMENT';
  const manual = pending && !order.productSnapshotJson?.testOnly && !order.paymentChannelId && !order.productSnapshotJson?.checkout?.binance;
  return (
    <tr className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-4 transition-colors hover:bg-muted/50 @2xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_10.5rem] @4xl:table-row @4xl:[&>td]:px-2.5 @4xl:[&>td]:py-3.5 @4xl:[&>td:first-child]:pl-4 @4xl:[&>td:last-child]:pr-4">
      <td className="min-w-0">
        <div className="font-mono font-semibold wrap-anywhere">{order.orderCode}</div>
        <time dateTime={order.createdAt} className="mt-0.5 block text-xs text-muted-foreground">{orderTime.format(new Date(order.createdAt))}</time>
      </td>
      <td className="col-span-2 row-start-3 min-w-0 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1">
        <div className="flex min-w-0 items-baseline gap-2 @2xl:block">
          <div className="truncate font-medium" title={customerName(order)}>{customerName(order)}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">{order.botUser.telegramUserId}</div>
        </div>
      </td>
      <td className="col-span-2 row-start-2 min-w-0 @2xl:col-span-1 @2xl:col-start-1">
        <div className="flex items-baseline gap-2">
          <span className="line-clamp-2 wrap-anywhere" title={product}>{product}</span>
          <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">×{order.quantity}</span>
        </div>
      </td>
      <td className="col-start-2 row-start-1 text-right @2xl:col-start-3">
        <div className="text-sm font-semibold tabular-nums wrap-anywhere">{formatVnd(order.totalVnd)}</div>
        <div className="mt-0.5 max-w-36 justify-self-end text-xs text-muted-foreground">{invoiceMethod(order)}</div>
      </td>
      <td className="col-start-1 row-start-4 space-y-1 text-xs @2xl:col-start-2 @2xl:row-start-2">
        <OrderBadge order={order} />
        {order.adminStatus && <p className="text-muted-foreground">Hệ thống: {ORDER_PILL[order.status].label}</p>}
        {fulfillment && <p className={order.supplierPurchase?.status === 'REVIEW' ? 'text-destructive' : 'text-muted-foreground'}>{fulfillment}</p>}
        {order.status === 'PAID' && order.deliveryFailed && order.supplierPurchase?.status !== 'REVIEW' &&
          <p className="text-destructive">Gửi Telegram thất bại</p>}
      </td>
      <td className="col-start-2 row-start-4 @2xl:col-start-3 @2xl:row-start-2">
        <div className="flex items-center justify-end gap-1">
          {manual && <Button size="icon-sm" variant="ghost" className="cursor-pointer text-primary-600 hover:bg-primary-50 hover:text-primary-700 dark:text-primary-300 dark:hover:bg-primary-500/20"
            aria-label={`Xác nhận thu tiền đơn ${order.orderCode}`} title="Xác nhận thu tiền" onClick={() => onAction({ order, action: 'confirm' })}>
            <CheckCircle2 />
          </Button>}
          {pending && <Button size="icon-sm" variant="ghost" className="cursor-pointer text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Huỷ đơn ${order.orderCode}`} title="Huỷ đơn" onClick={() => onAction({ order, action: 'cancel' })}>
            <XCircle />
          </Button>}
          <Button size="toolbar" variant="ghost" aria-haspopup="dialog" onClick={onDetail}
            title="Chi tiết đơn hàng" aria-label={`Chi tiết đơn ${order.orderCode}`}
            className="group/detail min-w-8 cursor-pointer gap-1 px-2 text-[13px] font-medium text-primary-500 hover:bg-primary-50 hover:text-primary-700 focus-visible:ring-primary-500/30 @4xl:-mr-2 dark:text-primary-300 dark:hover:bg-primary-500/20 dark:hover:text-primary-200">
            <span className="@4xl:@max-5xl:hidden">Chi tiết</span>
            <ChevronRight aria-hidden="true" className="size-4 motion-safe:transition-transform motion-safe:group-hover/detail:translate-x-0.5" />
          </Button>
        </div>
      </td>
    </tr>
  );
}

export function OrdersPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  return <BotOrders key={botId} botId={botId} searchParams={searchParams} />;
}

function BotOrders({ botId, searchParams }: { botId: string; searchParams: URLSearchParams }) {
  const initialStatus = searchParams.get('status') ?? '';
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [method, setMethod] = useState('all');
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [expandedFilters, setExpandedFilters] = useState(false);
  const [quickAction, setQuickAction] = useState<QuickAction | null>(null);
  const [showTestModal, setShowTestModal] = useState(false);
  const [detailOrderId, setDetailOrderId] = useState<number | null>(null);
  const [testUserId, setTestUserId] = useState('');
  const [testProductId, setTestProductId] = useState('');
  const [testQty, setTestQty] = useState('1');
  const [notice, setNotice] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const { data: orderDetail, isLoading: detailLoading, error: detailError, refetch: reloadDetail } = useQuery({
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
  const { data, isLoading, isFetching, refetch, error: listError } = useQuery({
    queryKey: ['orders', botId, qs.toString(), page],
    queryFn: () => apiFetch<OrdersResponse>(`/admin/orders?${qs}&page=${page}`),
    enabled: Boolean(botId),
    refetchInterval: query => query.state.data?.items.some(order =>
      order.status === 'PAID' && order.supplierPurchase?.status !== 'REVIEW' && !order.deliveryFailed
    ) ? 5000 : false,
  });

  const { data: products = [], isLoading: loadingProducts, error: productsError } = useQuery({
    queryKey: ['products-select', botId],
    queryFn: async () => (await apiFetch<{ id: number; name: string; availableCount: number; stockMode: string }[]>(
      `/admin/products?bot_id=${botId}`,
    )).filter(product => product.stockMode !== 'SUPPLIER_API'),
    enabled: Boolean(botId) && showTestModal,
  });

  const { data: usersData, isLoading: loadingUsers, error: usersError } = useQuery({
    queryKey: ['users-select', botId],
    queryFn: () =>
      apiFetch<{ items: { id: number; username: string | null; firstName: string | null }[] }>(
        `/admin/users?bot_id=${botId}`,
      ),
    enabled: Boolean(botId) && showTestModal,
  });

  const selectedUser = testUserId || String(usersData?.items[0]?.id ?? '');
  const selectedProduct = testProductId || String(products[0]?.id ?? '');
  const createTestMutation = useMutation({
    mutationFn: () =>
      apiFetch('/admin/orders/test-create', {
        method: 'POST',
        body: JSON.stringify({
          botId: Number(botId),
          botUserId: Number(selectedUser),
          productId: Number(selectedProduct),
          quantity: Number(testQty),
        }),
      }),
    onSuccess: () => {
      setShowTestModal(false);
      setNotice({ msg: 'Đã tạo đơn thử và giữ hàng trong kho.', tone: 'success' });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['products-select', botId] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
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
          : `Đã xác nhận thu tiền và đưa ${res.deliveredCount} tài khoản vào hàng đợi gửi qua Telegram.`,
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
        msg: `Đã huỷ đơn và trả ${res.releasedAccounts} tài khoản về kho.`,
        tone: 'info',
      });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order-detail'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi huỷ đơn', tone: 'error' }),
  });

  const handleTestSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (selectedUser && selectedProduct && !createTestMutation.isPending) createTestMutation.mutate();
  };

  const filtered = Boolean(search || statusFilter || method !== 'all' || from || to);
  function resetFilters() {
    setSearch('');
    setStatusFilter('');
    setMethod('all');
    setFrom('');
    setTo('');
    setPage(1);
  }

  if (!botId) return <p className="text-sm text-muted-foreground">Chọn bot để xem đơn hàng.</p>;

  const confirming = quickAction?.action === 'confirm';
  const busy = confirmMutation.isPending || cancelMutation.isPending;
  const totalPages = Math.max(1, data?.pagination.totalPages ?? 1);

  return (
    <div className="@container mx-auto max-w-7xl space-y-5 text-foreground">
      <PageHeader title="Đơn hàng" actions={<>
        <Button variant="toolbarSecondary" size="toolbar" onClick={() => {
          apiDownloadCsv(`/admin/exports/orders.csv?${qs}`, `orders-bot-${botId}.csv`)
            .catch(err => setNotice({ msg: err instanceof Error ? err.message : 'Lỗi xuất CSV', tone: 'error' }));
        }}>
          <Download /> Xuất CSV
        </Button>
        <Button variant="toolbarPrimary" size="toolbar" onClick={() => {
          createTestMutation.reset();
          setTestUserId('');
          setTestProductId('');
          setTestQty('1');
          setShowTestModal(true);
        }}>
          <Plus /> Tạo đơn thử
        </Button>
      </>} />

      {notice && <NoticeBanner message={notice.msg} tone={notice.tone} onClose={() => setNotice(null)} />}

      <SurfaceCard className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2.5 p-3 @sm:p-4">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }}
              aria-label="Tìm theo mã đơn, sản phẩm hoặc tên người dùng"
              placeholder="Tìm đơn hàng…"
              title="Tìm theo mã đơn, sản phẩm hoặc tên người dùng Telegram"
              className={`${botInput} pr-7 pl-8 placeholder:text-muted-foreground`} />
            {search && <Button size="icon-xs" variant="ghost" className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
              aria-label="Xoá tìm kiếm" onClick={() => { setSearch(''); setPage(1); }}><X /></Button>}
          </div>
          <Button size="toolbar" variant="toolbarSecondary" className="h-8.5 @5xl:hidden" aria-expanded={expandedFilters}
            aria-controls="order-filters" onClick={() => setExpandedFilters(!expandedFilters)}>
            <SlidersHorizontal /> Bộ lọc
          </Button>
          <div id="order-filters" className={`${expandedFilters ? 'grid' : 'hidden'} order-last w-full grid-cols-1 items-center gap-2.5 @sm:grid-cols-2 @5xl:order-none @5xl:flex @5xl:w-auto`}>
            <Select value={statusFilter || 'all'} onValueChange={value => { setStatusFilter(value === 'all' ? '' : value); setPage(1); }}>
              <SelectTrigger aria-label="Trạng thái đơn hàng" size="sm" className={`${botSelect} min-w-0 @5xl:w-52`}><SelectValue /></SelectTrigger>
              <SelectContent position="popper" align="start" className={`${botMenu} min-w-52`}>
                <SelectItem className={botOption} value="all">Tất cả trạng thái</SelectItem>
                {Object.entries({ ...adminOrderStatuses, EXCEPTION: 'Ngoại lệ', EXPIRED: 'Hết hạn' }).map(([value, label]) =>
                  <SelectItem className={botOption} key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={method} onValueChange={value => { setMethod(value); setPage(1); }}>
              <SelectTrigger aria-label="Phương thức thanh toán" size="sm" className={`${botSelect} min-w-0 @5xl:w-44`}><SelectValue /></SelectTrigger>
              <SelectContent position="popper" align="start" className={botMenu}>
                <SelectItem className={botOption} value="all">Mọi phương thức</SelectItem>
                <SelectItem className={botOption} value="BANK_TRANSFER">Ngân hàng / MoMo</SelectItem>
                <SelectItem className={botOption} value="POINTS">Số dư</SelectItem>
                <SelectItem className={botOption} value="BINANCE_USDT">Binance / USDT</SelectItem>
                <SelectItem className={botOption} value="MANUAL_DEV">Thủ công / thử</SelectItem>
              </SelectContent>
            </Select>
            <label className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">Từ
              <Input className={`${botInput} px-2 @5xl:w-34 dark:scheme-dark`} type="date" value={from} max={to || undefined}
                onChange={e => { setFrom(e.target.value); setPage(1); }} />
            </label>
            <label className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">Đến
              <Input className={`${botInput} px-2 @5xl:w-34 dark:scheme-dark`} type="date" value={to} min={from || undefined}
                onChange={e => { setTo(e.target.value); setPage(1); }} />
            </label>
          </div>
          <Button size="icon-sm" variant="ghost" className="cursor-pointer text-muted-foreground" title="Làm mới" aria-label="Làm mới"
            disabled={isFetching} onClick={() => refetch()}><RefreshCw className={isFetching ? 'motion-safe:animate-spin' : ''} /></Button>
        </div>
        {filtered && <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 text-xs text-muted-foreground">
          <span aria-live="polite">{data && `${data.pagination.total.toLocaleString('vi-VN')} đơn phù hợp`}</span>
          <Button size="toolbar" variant="ghost" className="h-7 px-2 text-primary-600 dark:text-primary-300" onClick={resetFilters}>
            <X /> Xoá bộ lọc
          </Button>
        </div>}
        {listError && <div role="alert" className="flex flex-wrap items-center justify-center gap-3 border-t border-border p-5 text-sm text-destructive">
          {listError.message}
          <Button variant="toolbarSecondary" size="toolbar" onClick={() => refetch()}>Thử lại</Button>
        </div>}
        {isLoading ? (
          <p role="status" className="border-t border-border py-14 text-center text-sm text-muted-foreground">Đang tải đơn hàng…</p>
        ) : data && !data.items.length ? (
          <div className="flex flex-col items-center gap-3 border-t border-border px-4 py-14 text-sm text-muted-foreground">
            <ShoppingBag className="size-6" />
            {filtered ? 'Không tìm thấy đơn phù hợp.' : 'Chưa có đơn hàng.'}
          </div>
        ) : data && (
          <table aria-label="Danh sách đơn hàng" className="block w-full border-t border-border text-left text-[13px] leading-5 @4xl:table @4xl:table-fixed">
            <thead className="hidden border-b border-border bg-muted/60 text-xs text-muted-foreground @4xl:table-header-group">
              <tr className="[&>th]:px-2.5 [&>th]:py-2.5 [&>th]:font-semibold">
                <th scope="col" className="w-[18%] pl-4! @5xl:w-[16.5%]">Mã đơn</th>
                <th scope="col" className="w-[16%]">Khách hàng</th>
                <th scope="col">Sản phẩm</th>
                <th scope="col" className="w-[14%] text-right @5xl:w-[13%]">Tổng tiền</th>
                <th scope="col" className="w-[20%]">Trạng thái</th>
                <th scope="col" className="w-32 pr-4! text-right @5xl:w-46">Thao tác</th>
              </tr>
            </thead>
            <tbody className="block divide-y divide-border @4xl:table-row-group">
              {data.items.map(order => <OrderRow key={order.id} order={order} onDetail={() => setDetailOrderId(order.id)} onAction={setQuickAction} />)}
            </tbody>
          </table>
        )}
        {data && (data.items.length > 0 || page > 1) && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <span>{data.pagination.total.toLocaleString('vi-VN')} đơn hàng</span>
          {(page > 1 || totalPages > 1) && <div className="flex items-center gap-2">
            <Button variant="toolbarSecondary" size="icon-sm" aria-label="Trang trước" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
            <span className="tabular-nums">Trang {page} / {totalPages}</span>
            <Button variant="toolbarSecondary" size="icon-sm" aria-label="Trang sau" disabled={page >= totalPages} onClick={() => setPage(page + 1)}><ChevronRight /></Button>
          </div>}
        </div>}
      </SurfaceCard>

      <Dialog open={!!quickAction} onOpenChange={open => { if (!open && !busy) setQuickAction(null); }}>
        <DialogContent className="rounded-2xl border-border p-5 sm:max-w-md" showCloseButton={false}>
          <DialogHeader className="text-left">
            <DialogTitle className="text-base">{confirming ? 'Xác nhận thu tiền' : 'Huỷ đơn hàng'}</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {quickAction && <span className="mb-2 block font-medium text-foreground">
                {quickAction.order.orderCode} · {customerName(quickAction.order)} · {formatVnd(quickAction.order.totalVnd)}
              </span>}
              {confirming ? 'Chỉ xác nhận khi đã nhận đủ tiền. Bot sẽ bắt đầu giao hàng.' : 'Hàng đang giữ cho đơn này sẽ được trả về kho.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row justify-end">
            <DialogClose asChild><Button variant="toolbarSecondary" size="toolbar" disabled={busy}>Quay lại</Button></DialogClose>
            <Button size="toolbar" variant={confirming ? 'toolbarPrimary' : 'destructive'} className="px-3" disabled={busy}
              onClick={() => {
                if (!quickAction) return;
                const mutation = confirming ? confirmMutation : cancelMutation;
                mutation.mutate(quickAction.order.id, { onSettled: () => setQuickAction(null) });
              }}>{busy ? 'Đang xử lý…' : confirming ? 'Đã nhận tiền' : 'Huỷ đơn'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showTestModal} onOpenChange={open => { if (!createTestMutation.isPending) setShowTestModal(open); }}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-2xl border-border p-5">
          <DialogHeader className="gap-1.5 text-left">
            <DialogTitle className="text-base">Tạo đơn thử giữ kho</DialogTitle>
            <DialogDescription className="text-[13px] leading-5">
              Hàng sẽ tự trả về kho khi đơn hết hạn. Bot không thu tiền, giao hàng hay ghi nhận doanh thu cho đơn thử.
            </DialogDescription>
          </DialogHeader>
          <form id="test-order-modal-form" onSubmit={handleTestSubmit} className="grid min-w-0 gap-4 text-[13px] sm:grid-cols-[minmax(0,1fr)_6rem]">
            <div className="grid min-w-0 gap-1.5 sm:col-span-2">
              <label htmlFor="test-customer" className="font-medium">Khách hàng</label>
              <Select value={selectedUser} onValueChange={setTestUserId} disabled={!usersData?.items.length}>
                <SelectTrigger id="test-customer" size="sm" className={`${botSelect} min-w-0`}>
                  <SelectValue placeholder={loadingUsers ? 'Đang tải…' : 'Chưa có khách hàng'} />
                </SelectTrigger>
                <SelectContent position="popper" className={botMenu}>
                  {usersData?.items.map(user => <SelectItem className={botOption} key={user.id} value={String(user.id)}>
                    #{user.id} · {user.username ? `@${user.username}` : user.firstName || 'Khách'}
                  </SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor="test-product" className="font-medium">Sản phẩm</label>
              <Select value={selectedProduct} onValueChange={setTestProductId} disabled={!products.length}>
                <SelectTrigger id="test-product" size="sm" className={`${botSelect} min-w-0 *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate`}>
                  <SelectValue placeholder={loadingProducts ? 'Đang tải…' : 'Chưa có sản phẩm phù hợp'} />
                </SelectTrigger>
                <SelectContent position="popper" className={botMenu}>
                  {products.map(product => <SelectItem className={`${botOption} wrap-anywhere`} key={product.id} value={String(product.id)}>
                    #{product.id} · {product.name} ({product.stockMode === 'INFINITE' ? '∞' : `Còn ${product.availableCount}`})
                  </SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <label className="grid gap-1.5 font-medium">Số lượng
              <Input className={botInput} type="number" min={1} required value={testQty} onChange={e => setTestQty(e.target.value)} />
            </label>
            {(usersError || productsError || createTestMutation.error) && <p role="alert" className="text-destructive sm:col-span-2">
              {(usersError || productsError || createTestMutation.error)?.message}
            </p>}
          </form>
          <DialogFooter className="flex-row justify-end border-t border-border pt-4">
            <DialogClose asChild><Button variant="toolbarSecondary" size="toolbar" disabled={createTestMutation.isPending}>Huỷ</Button></DialogClose>
            <Button variant="toolbarPrimary" size="toolbar" type="submit" form="test-order-modal-form"
              disabled={!selectedUser || !selectedProduct || createTestMutation.isPending}>
              {createTestMutation.isPending ? 'Đang tạo…' : 'Tạo đơn và giữ kho'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!detailOrderId} onOpenChange={open => { if (!open) setDetailOrderId(null); }}>
        <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden rounded-2xl border-border p-0 sm:max-w-2xl">
          <DialogHeader className="shrink-0 gap-1 border-b border-border px-4 py-4 pr-12 text-left sm:px-5 sm:pr-12">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-base leading-5 wrap-anywhere">
              Chi tiết đơn hàng
              {orderDetail && <span className="font-mono text-sm text-muted-foreground">{orderDetail.orderCode}</span>}
            </DialogTitle>
            <DialogDescription className="sr-only">Thông tin khách hàng, thanh toán và giao hàng.</DialogDescription>
          </DialogHeader>
          <div className="thin-scroll min-h-0 overflow-y-auto px-4 py-5 text-[13px] leading-5 wrap-anywhere sm:px-5">
            {detailError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-destructive">
              {detailError.message}
              <Button variant="toolbarSecondary" size="toolbar" onClick={() => reloadDetail()}>Thử lại</Button>
            </div>}
            {detailLoading && <p className="py-8 text-center text-muted-foreground">Đang tải chi tiết đơn hàng…</p>}
            {orderDetail && <div className="space-y-5">
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="min-w-0 flex-1 basis-48 text-sm font-semibold">
                    {orderDetail.productSnapshotJson?.name ?? orderDetail.product.name} ×{orderDetail.quantity}
                  </h3>
                  <OrderBadge order={orderDetail} />
                </div>
                <dl className="grid gap-3 rounded-xl bg-muted/70 p-3.5 min-[440px]:grid-cols-2 [&_dt]:text-xs [&_dt]:text-muted-foreground [&_dd]:mt-1 [&_dd]:font-medium">
                  <div><dt>Khách hàng</dt><dd>{customerName(orderDetail)} · {orderDetail.botUser.telegramUserId}</dd></div>
                  <div><dt>Tổng tiền</dt><dd className="text-sm">{formatVnd(orderDetail.totalVnd)}</dd></div>
                  <div><dt>Thời gian tạo</dt><dd>{detailTime.format(new Date(orderDetail.createdAt))}</dd></div>
                  <div><dt>Phương thức trên đơn</dt><dd>{invoiceMethod(orderDetail)}</dd></div>
                  {orderDetail.paidAt && <div><dt>Đã thanh toán lúc</dt><dd>{detailTime.format(new Date(orderDetail.paidAt))}</dd></div>}
                  {orderDetail.warrantyExpiresAt && <div><dt>Hạn bảo hành</dt><dd>{detailTime.format(new Date(orderDetail.warrantyExpiresAt))}</dd></div>}
                </dl>
                {orderDetail.paymentChannelId && <p className="text-xs text-muted-foreground">Đối chiếu giao dịch trong mục Thanh toán để xác minh tiền đã về.</p>}
              </section>
              {orderDetail.productSnapshotJson?.requireDeliveryAnswer && !orderDetail.deliveryAnswer && orderDetail.status === 'PAID' &&
                <p className="text-sm font-medium">Đã nhận tiền, đang chờ khách gửi thông tin nhận hàng.</p>}
              {orderDetail.deliveryAnswer && <section><h3 className="text-sm font-semibold">Thông tin nhận hàng</h3><p className="mt-1 whitespace-pre-wrap break-words text-sm">{orderDetail.deliveryAnswer}</p></section>}
              {orderDetail.canEditStatus && (orderDetail.paymentChannelId || orderDetail.binanceReceipt) && orderDetail.paidAt && orderDetail.status === 'EXCEPTION' && (
                <section className="space-y-2 rounded-md border border-border p-3 text-sm">
                  <p>Đã nhận đủ tiền, chưa giao hàng. Kiểm tra kho và xác nhận với khách trước khi cấp hàng. Nếu đã hoàn tiền, hãy ghi nhận hoàn tiền trong phần trạng thái.</p>
                  <Button size="toolbar" variant="toolbarSecondary" disabled={retryPayment.isPending} onClick={() => retryPayment.mutate(orderDetail.id)}>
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
                  <Button size="toolbar" variant="toolbarSecondary" disabled={retryDelivery.isPending} onClick={() => retryDelivery.mutate(orderDetail.id)}>
                    {retryDelivery.isPending ? 'Đang đưa vào hàng đợi…' : 'Gửi lại hàng qua Telegram'}
                  </Button>
                  {retryDelivery.isError && retryDelivery.variables === orderDetail.id && <p role="alert" className="text-destructive">{retryDelivery.error.message}</p>}
                </section>
              )}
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

              {orderDetail.supplierPurchase && <section className="space-y-2 rounded-xl border border-border p-3.5">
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
                {orderDetail.supplierPurchase.canReplaceItems && <SupplierReplacement key={orderDetail.id} order={orderDetail} />}
                {orderDetail.status === 'PAID' && orderDetail.supplierPurchase.status === 'REVIEW' && !orderDetail.supplierPurchase.canReplaceItems && (
                  orderDetail.canEditStatus && !orderDetail.supplierPurchase.needsReconciliation && (orderDetail.supplierPurchase.canFetchDelivery || !orderDetail.supplierPurchase.upstreamOrderId || orderDetail.canRetryDelivery)
                    ? <Button size="toolbar" variant="toolbarSecondary" disabled={retrySupplier.isPending} onClick={() => retrySupplier.mutate(orderDetail.id)}>
                      {retrySupplier.isPending ? 'Đang đưa vào hàng đợi…' : orderDetail.supplierPurchase.canFetchDelivery ? 'Lấy lại hàng theo mã đơn' : orderDetail.supplierPurchase.upstreamOrderId ? 'Thử gửi lại' : 'Kiểm tra và thử lại'}
                    </Button>
                    : <p className="text-muted-foreground">{orderDetail.supplierPurchase.needsReconciliation
                      ? 'Kiểm tra lịch sử mua hàng tại shop nguồn trước khi đổi hàng hoặc hoàn tiền.'
                      : 'Đối soát với shop nguồn theo mã đơn trước khi đổi hàng hoặc hoàn tiền.'}</p>
                )}
                {retrySupplier.isError && retrySupplier.variables === orderDetail.id && <p role="alert" className="text-destructive">{retrySupplier.error.message}</p>}
              </section>}

              <section className="space-y-2 border-t border-border pt-4">
                <h3 className="text-sm font-semibold">Tài khoản gắn với đơn ({orderDetail.accounts.length})</h3>
                {orderDetail.accounts.length === 0 ? (
                  <p className="text-muted-foreground">Chưa có tài khoản gắn với đơn này.</p>
                ) : <>
                  <div className="thin-scroll max-h-52 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                    {orderDetail.accounts.map(acc => (
                      <div key={acc.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="font-mono">#{acc.id} · {acc.maskedCredential}</span>
                        <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{accountLabels[acc.status] ?? acc.status}</span>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">Xem tài khoản đầy đủ trong kho của sản phẩm. Hệ thống sẽ ghi nhật ký truy cập.</p>
                </>}
              </section>
            </div>}
          </div>
          <DialogFooter className="shrink-0 flex-row justify-end border-t border-border px-4 py-3 sm:px-5">
            <DialogClose asChild><Button size="toolbar" variant="toolbarSecondary">Đóng</Button></DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
