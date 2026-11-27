import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Bot,
  Clock,
  LifeBuoy,
  PackagePlus,
  Plus,
  TrendingUp,
  Users,
} from 'lucide-react';
import { OrderStatus, formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';
import { BTN_PRIMARY, BTN_SECONDARY, PageHeader, SurfaceCard } from '../components/ui';

interface RevenueBlock {
  totalVnd: number;
  directVnd: number;
  marketplaceVnd: number;
  ordersCount: number;
}

interface DashboardSummary {
  bot?: { id: number; name: string; username: string | null; isActive: boolean } | null;
  revenue: {
    today: RevenueBlock;
    week: RevenueBlock;
    month: RevenueBlock;
    averageOrderValueMonth: number;
  };
  chart?: { label: string; totalVnd: number; ordersCount: number }[];
  recentOrders?: {
    id: number;
    orderCode: string;
    quantity: number;
    totalVnd: number;
    status: OrderStatus;
    createdAt: string;
    productSnapshotJson: { name?: string };
    botUser: { username: string | null; firstName: string | null };
  }[];
  users: { today: number; week: number; month: number; total: number };
  tickets: {
    needReply: number;
    waitingCustomer: number;
    urgent: number;
    unread: number;
  };
  operations: { pendingOrders: number };
}

function buildSmoothAreaPaths(values: number[], width: number, height: number) {
  const padX = 6;
  const padY = 12;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const max = Math.max(1, ...values);
  const stepX = values.length > 1 ? innerW / (values.length - 1) : innerW;

  const pts = values.map((v, i) => ({
    x: padX + i * stepX,
    y: padY + innerH - (v / max) * innerH * 0.82 - innerH * 0.06,
  }));

  if (pts.length === 0) return { line: '', area: '' };

  let line = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = (p0.x + p1.x) / 2;
    line += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  const last = pts[pts.length - 1];
  const area = `${line} L ${last.x} ${height} L ${pts[0].x} ${height} Z`;
  return { line, area };
}

const ORDER_PILL: Record<OrderStatus, { label: string; cls: string }> = {
  DELIVERED: {
    label: 'Đã giao',
    cls: 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300',
  },
  PAID: {
    label: 'Đã thanh toán',
    cls: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  },
  PENDING_PAYMENT: {
    label: 'Chờ thanh toán',
    cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  },
  EXPIRED: {
    label: 'Hết hạn',
    cls: 'bg-[#f2f1ec] text-[#64706c] dark:bg-white/[0.08] dark:text-slate-400',
  },
  CANCELLED: {
    label: 'Đã huỷ',
    cls: 'bg-[#f2f1ec] text-[#64706c] dark:bg-white/[0.08] dark:text-slate-400',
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

export function DashboardPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id');

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', botId],
    queryFn: () =>
      apiFetch<DashboardSummary>(`/admin/dashboard?bot_id=${botId}`),
    enabled: Boolean(botId),
  });

  if (!botId) {
    return (
      <SurfaceCard className="p-8 text-center text-sm text-[#64706c]">
        Vui lòng chọn hoặc tạo một Bot để xem Bảng điều khiển.
      </SurfaceCard>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <SurfaceCard className="h-32 animate-pulse" />
          <SurfaceCard className="h-32 animate-pulse" />
          <SurfaceCard className="h-32 animate-pulse" />
        </div>
        <SurfaceCard className="h-60 animate-pulse" />
      </div>
    );
  }

  const chartPoints = data.chart ?? [];
  const { line, area } = buildSmoothAreaPaths(
    chartPoints.map((c) => c.totalVnd),
    620,
    145,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bảng điều khiển"
        subtitle={`Tổng quan vận hành của ${data.bot?.name ?? `Bot #${botId}`} · Múi giờ Asia/Ho_Chi_Minh`}
        actions={
          <>
            <Link to={`/admin/products?bot_id=${botId}`} className={BTN_SECONDARY}>
              <PackagePlus className="h-4 w-4" />
              Nạp kho sản phẩm
            </Link>
            <Link to={`/admin/orders?bot_id=${botId}`} className={BTN_PRIMARY}>
              <Plus className="h-4 w-4" />
              Tạo đơn test
            </Link>
          </>
        }
      />

      {/* Top 3-Column Summary Strip (Distinct Layout) */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              Doanh thu tháng
            </span>
            <div className="flex h-8.5 w-8.5 items-center justify-center rounded-xl bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-300">
              <TrendingUp className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight text-[#1c2220] dark:text-white">
            {formatVnd(data.revenue.month.totalVnd)}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-[#64706c] dark:text-slate-400">
            <span>Hôm nay: <strong className="text-[#1c2220] dark:text-white">{formatVnd(data.revenue.today.totalVnd)}</strong></span>
            <span>AOV: <strong className="text-primary-600 dark:text-primary-300">{formatVnd(data.revenue.averageOrderValueMonth)}</strong></span>
          </div>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              Khách hàng Telegram
            </span>
            <div className="flex h-8.5 w-8.5 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
              <Users className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2.5 text-2xl font-bold tracking-tight text-[#1c2220] dark:text-white">
            {data.users.total.toLocaleString('en-US')}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-[#64706c] dark:text-slate-400">
            <span>Hôm nay: <strong className="text-primary-600">+{data.users.today}</strong></span>
            <span>Tuần: <strong className="text-[#1c2220] dark:text-white">+{data.users.week}</strong> · Tháng: +{data.users.month}</span>
          </div>
        </SurfaceCard>

        <SurfaceCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              Vận hành & Bảo hành
            </span>
            <div className="flex h-8.5 w-8.5 items-center justify-center rounded-xl bg-[#f2f1ec] text-[#1c2220] dark:bg-white/[0.08] dark:text-white">
              <LifeBuoy className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2.5 flex items-baseline gap-3">
            <span className="text-2xl font-bold text-[#1c2220] dark:text-white">
              {data.tickets.needReply}
            </span>
            <span className="text-xs text-[#64706c]">ticket cần phản hồi</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-[#64706c] dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-amber-500" />
              Đơn chờ: <strong className="text-[#1c2220] dark:text-white">{data.operations.pendingOrders}</strong>
            </span>
            <span>Khẩn cấp: <strong className="text-red-500">{data.tickets.urgent}</strong></span>
          </div>
        </SurfaceCard>
      </div>

      {/* Middle Row: 14-day Revenue Area Chart + Bot & Ticket Quick Panel */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SurfaceCard className="p-5 xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#1c2220] dark:text-white">
                Nhịp doanh thu 14 ngày gần nhất
              </h2>
              <p className="text-xs text-[#64706c] dark:text-slate-400">
                Tuần này: {formatVnd(data.revenue.week.totalVnd)} ({data.revenue.week.ordersCount} đơn) · Loại trừ đơn bằng điểm
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-lg bg-primary-50 px-2.5 py-1 font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                Trực tiếp: {formatVnd(data.revenue.month.directVnd)}
              </span>
              <span className="rounded-lg bg-[#f2f1ec] px-2.5 py-1 font-medium text-[#64706c] dark:bg-white/[0.06] dark:text-slate-300">
                Qua Chợ: {formatVnd(data.revenue.month.marketplaceVnd)}
              </span>
            </div>
          </div>

          <div className="mt-4">
            <svg
              viewBox="0 0 620 145"
              className="h-36 w-full overflow-visible"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="tealRevGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0f766e" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#0f766e" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              {area && <path d={area} fill="url(#tealRevGrad)" />}
              {line && (
                <path
                  d={line}
                  fill="none"
                  stroke="#0f766e"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              )}
            </svg>
            <div className="mt-1 flex justify-between text-[10px] text-[#8b9490]">
              <span>{chartPoints[0]?.label ?? ''}</span>
              <span>{chartPoints[Math.floor(chartPoints.length / 2)]?.label ?? ''}</span>
              <span>{chartPoints[chartPoints.length - 1]?.label ?? ''}</span>
            </div>
          </div>
        </SurfaceCard>

        <SurfaceCard className="flex flex-col justify-between p-5 xl:col-span-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="h-4.5 w-4.5 text-primary-600 dark:text-primary-400" />
                <h2 className="text-sm font-bold text-[#1c2220] dark:text-white">
                  Trạng thái Bot & Hàng đợi
                </h2>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  data.bot?.isActive
                    ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                    : 'bg-[#f2f1ec] text-[#64706c]'
                }`}
              >
                {data.bot?.isActive ? 'Đang bật' : 'Tạm tắt'}
              </span>
            </div>

            <div className="space-y-2">
              {[
                { label: 'Ticket cần phản hồi', val: data.tickets.needReply, to: `/admin/tickets?bot_id=${botId}&status=NEED_REPLY` },
                { label: 'Chờ khách hàng', val: data.tickets.waitingCustomer, to: `/admin/tickets?bot_id=${botId}&status=WAITING_CUSTOMER` },
                { label: 'Ticket khẩn cấp', val: data.tickets.urgent, to: `/admin/tickets?bot_id=${botId}&is_urgent=true` },
                { label: 'Ticket chưa đọc', val: data.tickets.unread, to: `/admin/tickets?bot_id=${botId}&unread=true` },
              ].map((row) => (
                <Link
                  key={row.label}
                  to={row.to}
                  className="flex items-center justify-between rounded-xl border border-[#efede8] bg-[#faf9f6] px-3.5 py-2 text-xs transition hover:border-primary-300 dark:border-white/[0.06] dark:bg-white/[0.03]"
                >
                  <span className="font-medium text-[#1c2220] dark:text-slate-200">
                    {row.label}
                  </span>
                  <span className="font-bold text-primary-600 dark:text-primary-300">
                    {row.val} →
                  </span>
                </Link>
              ))}
            </div>
          </div>

          <Link
            to={`/admin/bots?bot_id=${botId}`}
            className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#e3e1db] py-2 text-xs font-semibold text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/[0.05]"
          >
            Cấu hình Bot & Bật Polling
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </SurfaceCard>
      </div>

      {/* Bottom: Recent Orders Table */}
      <SurfaceCard className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#efede8] px-5 py-3.5 dark:border-white/[0.07]">
          <h2 className="text-sm font-bold text-[#1c2220] dark:text-white">
            Đơn hàng gần đây
          </h2>
          <Link
            to={`/admin/orders?bot_id=${botId}`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 hover:underline dark:text-primary-400"
          >
            Xem toàn bộ
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-[#faf9f6] text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="px-5 py-3">Thời gian</th>
                <th className="px-5 py-3">Mã đơn & Sản phẩm</th>
                <th className="px-5 py-3">Khách hàng</th>
                <th className="px-5 py-3 text-right">Tổng tiền</th>
                <th className="px-5 py-3 text-right">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {(data.recentOrders ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-sm text-[#64706c]">
                    Chưa có đơn hàng nào. Bấm «Tạo đơn test» ở góc trên để thử luồng giữ kho & nhả tài khoản.
                  </td>
                </tr>
              ) : (
                data.recentOrders?.map((o) => {
                  const pill = ORDER_PILL[o.status];
                  return (
                    <tr
                      key={o.id}
                      className="border-t border-[#f2f1ec] text-sm transition hover:bg-[#faf9f6] dark:border-white/[0.05] dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-5 py-3 text-xs text-[#64706c] whitespace-nowrap">
                        {new Date(o.createdAt).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-5 py-3">
                        <span className="mr-2 font-mono text-xs font-semibold text-[#64706c]">
                          {o.orderCode}
                        </span>
                        <span className="font-medium text-[#1c2220] dark:text-white">
                          {o.productSnapshotJson?.name ?? ''} ×{o.quantity}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-xs text-[#64706c] dark:text-slate-400">
                        {o.botUser.username
                          ? `@${o.botUser.username}`
                          : o.botUser.firstName ?? 'Khách'}
                      </td>
                      <td className="px-5 py-3 text-right font-semibold text-[#1c2220] dark:text-white whitespace-nowrap">
                        {formatVnd(o.totalVnd)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${pill.cls}`}
                        >
                          {pill.label}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </SurfaceCard>
    </div>
  );
}
