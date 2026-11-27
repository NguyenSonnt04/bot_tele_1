import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  CheckCircle2,
  Plus,
} from 'lucide-react';
import { OrderStatus, formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';
import { SurfaceCard } from '../components/ui';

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
  const padY = 10;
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
    cls: 'bg-[#e8f7ef] text-[#24945f] dark:bg-emerald-500/15 dark:text-emerald-400',
  },
  PAID: {
    label: 'Đã thanh toán',
    cls: 'bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-400',
  },
  PENDING_PAYMENT: {
    label: 'Chờ thanh toán',
    cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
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
      <SurfaceCard className="p-8 text-center text-sm text-[#6d7878]">
        Vui lòng chọn hoặc tạo một Bot để xem Tổng quan.
      </SurfaceCard>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <SurfaceCard className="h-52 animate-pulse" />
          <SurfaceCard className="h-52 animate-pulse" />
        </div>
        <SurfaceCard className="h-60 animate-pulse" />
      </div>
    );
  }

  const chartPoints = data.chart ?? [];
  const { line, area } = buildSmoothAreaPaths(
    chartPoints.map((c) => c.totalVnd),
    560,
    130,
  );

  const quickActions = [
    { label: 'Đặt giá & Sản phẩm', to: `/admin/products?bot_id=${botId}` },
    { label: 'Quản lý danh mục', to: `/admin/categories?bot_id=${botId}` },
    { label: 'Tạo đơn test', to: `/admin/orders?bot_id=${botId}` },
    { label: 'Kết nối Bot', to: `/admin/bots?bot_id=${botId}` },
  ];

  return (
    <div className="space-y-5">
      {/* Quick Action Pill Bar — exact partner.roboticvn.com vibe */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {quickActions.map((a) => (
            <Link
              key={a.label}
              to={a.to}
              className="rounded-full border border-[#e6e6e6] bg-white px-3.5 py-1.5 text-xs font-medium text-[#252b31] transition hover:bg-[#f5f5f5] dark:border-white/10 dark:bg-[#12161f] dark:text-slate-200 dark:hover:bg-white/[0.06]"
            >
              {a.label}
            </Link>
          ))}
        </div>

        <Link
          to={`/admin/orders?bot_id=${botId}&status=PENDING_PAYMENT`}
          className="text-xs font-medium text-[#6d7878] hover:text-[#252b31] dark:text-slate-400 dark:hover:text-white"
        >
          Đơn chờ thanh toán:{' '}
          <span className="font-semibold text-[#252b31] dark:text-white">
            {data.operations.pendingOrders}
          </span>
        </Link>
      </div>

      {/* Main 2-Card Hero Row: Smooth Revenue Wave + Bot Status Card */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Revenue Wave Card */}
        <SurfaceCard className="p-5 lg:col-span-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#6d7878] dark:text-slate-400">
                <span>Doanh thu tháng này</span>
                <CheckCircle2 className="h-3.5 w-3.5 text-[#24945f]" />
              </div>
              <div className="mt-1.5 text-3xl font-semibold tracking-[-0.03em] text-[#252b31] dark:text-white">
                {formatVnd(data.revenue.month.totalVnd)}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#6d7878] dark:text-slate-400">
                <span>Hôm nay: <strong className="text-[#252b31] dark:text-white">{formatVnd(data.revenue.today.totalVnd)}</strong></span>
                <span>Tuần này: <strong className="text-[#252b31] dark:text-white">{formatVnd(data.revenue.week.totalVnd)}</strong></span>
                <span>TB đơn: <strong className="text-primary-500">{formatVnd(data.revenue.averageOrderValueMonth)}</strong></span>
              </div>
            </div>
            <span className="rounded-full bg-[#f5f5f5] px-2.5 py-1 text-[11px] font-medium text-[#6d7878] dark:bg-white/[0.06] dark:text-slate-300">
              {data.revenue.month.ordersCount} đơn tháng
            </span>
          </div>

          {/* Smooth SVG Area Chart */}
          <div className="mt-4">
            <svg
              viewBox="0 0 560 130"
              className="h-32 w-full overflow-visible"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0d6cf2" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="#0d6cf2" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              {area && <path d={area} fill="url(#revGrad)" />}
              {line && (
                <path
                  d={line}
                  fill="none"
                  stroke="#0d6cf2"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              )}
            </svg>
            <div className="mt-1 flex justify-between text-[10px] text-[#9aa3a3]">
              <span>{chartPoints[0]?.label ?? ''}</span>
              <span>{chartPoints[Math.floor(chartPoints.length / 2)]?.label ?? ''}</span>
              <span>{chartPoints[chartPoints.length - 1]?.label ?? ''}</span>
            </div>
          </div>
        </SurfaceCard>

        {/* Right: Bot Status & Quick Stats Card ("Bot của bạn") */}
        <SurfaceCard className="flex flex-col justify-between p-5 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#252b31] dark:text-white">
                Bot của bạn
              </h2>
              <Link
                to={`/admin/bots?bot_id=${botId}`}
                title="Quản lý Bot"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#6d7878] transition hover:bg-[#f5f5f5] hover:text-[#252b31] dark:hover:bg-white/[0.06]"
              >
                <Plus className="h-4 w-4" />
              </Link>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-[#f0f0f0] bg-[#fafafa] px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.03]">
                <div>
                  <div className="text-sm font-semibold text-[#252b31] dark:text-white">
                    {data.bot?.name ?? `Bot #${botId}`}
                  </div>
                  <div className="text-xs text-[#6d7878] dark:text-slate-400">
                    {data.bot?.username ? `@${data.bot.username}` : 'Chưa gắn username'}
                  </div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    data.bot?.isActive
                      ? 'bg-[#e8f7ef] text-[#24945f] dark:bg-emerald-500/15 dark:text-emerald-400'
                      : 'bg-[#f3f4f6] text-[#6d7878]'
                  }`}
                >
                  {data.bot?.isActive ? 'Đang chạy' : 'Tạm tắt'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-[#f0f0f0] px-3.5 py-2.5 dark:border-white/[0.06]">
                  <div className="text-[11px] text-[#6d7878] dark:text-slate-400">
                    Tổng khách hàng
                  </div>
                  <div className="mt-0.5 text-lg font-semibold text-[#252b31] dark:text-white">
                    {data.users.total}{' '}
                    <span className="text-xs font-normal text-[#24945f]">
                      +{data.users.today} hôm nay
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-[#f0f0f0] px-3.5 py-2.5 dark:border-white/[0.06]">
                  <div className="text-[11px] text-[#6d7878] dark:text-slate-400">
                    Bảo hành cần xử lý
                  </div>
                  <div className="mt-0.5 text-lg font-semibold text-[#252b31] dark:text-white">
                    {data.tickets.needReply}{' '}
                    <span className="text-xs font-normal text-[#6d7878]">
                      / {data.tickets.unread} chưa đọc
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2 border-t border-[#f0f0f0] pt-3.5 text-xs dark:border-white/[0.06]">
            {[
              { label: `Cần phản hồi (${data.tickets.needReply})`, to: `/admin/tickets?bot_id=${botId}&status=NEED_REPLY` },
              { label: `Khẩn cấp (${data.tickets.urgent})`, to: `/admin/tickets?bot_id=${botId}&is_urgent=true` },
              { label: `Chờ khách (${data.tickets.waitingCustomer})`, to: `/admin/tickets?bot_id=${botId}&status=WAITING_CUSTOMER` },
            ].map((chip) => (
              <Link
                key={chip.label}
                to={chip.to}
                className="rounded-full bg-[#f5f5f5] px-2.5 py-1 text-[11px] font-medium text-[#252b31] transition hover:bg-[#eaecef] dark:bg-white/[0.06] dark:text-slate-300"
              >
                {chip.label}
              </Link>
            ))}
          </div>
        </SurfaceCard>
      </div>

      {/* Recent Orders Card ("Đơn gần đây") */}
      <SurfaceCard className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#f0f0f0] px-5 py-3.5 dark:border-white/[0.07]">
          <h2 className="text-sm font-semibold text-[#252b31] dark:text-white">
            Đơn gần đây
          </h2>
          <Link
            to={`/admin/orders?bot_id=${botId}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#6d7878] hover:text-[#252b31] dark:text-slate-400 dark:hover:text-white"
          >
            Xem tất cả
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-[11px] font-medium text-[#6d7878] dark:text-slate-400">
              <tr className="border-b border-[#f2f2f2] dark:border-white/[0.06]">
                <th className="px-5 py-3">Ngày</th>
                <th className="px-5 py-3">Mô tả</th>
                <th className="px-5 py-3">Khách hàng</th>
                <th className="px-5 py-3 text-right">Số tiền</th>
                <th className="px-5 py-3 text-right">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {(data.recentOrders ?? []).length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-5 py-8 text-center text-sm text-[#6d7878]"
                  >
                    Chưa có đơn hàng nào. Vào mục{' '}
                    <Link
                      to={`/admin/orders?bot_id=${botId}`}
                      className="font-medium text-primary-500 underline"
                    >
                      Đơn hàng
                    </Link>{' '}
                    để tạo đơn test ngay.
                  </td>
                </tr>
              ) : (
                data.recentOrders?.map((o) => {
                  const pill = ORDER_PILL[o.status];
                  return (
                    <tr
                      key={o.id}
                      className="border-t border-[#f4f4f5] text-sm transition hover:bg-[#fafafa] dark:border-white/[0.05] dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-5 py-3 text-xs text-[#6d7878] whitespace-nowrap">
                        {new Date(o.createdAt).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="px-5 py-3">
                        <span className="font-mono text-xs text-[#6d7878] mr-2">
                          {o.orderCode}
                        </span>
                        <span className="font-medium text-[#252b31] dark:text-white">
                          {o.productSnapshotJson?.name ?? ''} ×{o.quantity}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-xs text-[#6d7878] dark:text-slate-400">
                        {o.botUser.username
                          ? `@${o.botUser.username}`
                          : o.botUser.firstName ?? 'Khách'}
                      </td>
                      <td className="px-5 py-3 text-right font-semibold text-[#252b31] dark:text-white whitespace-nowrap">
                        {formatVnd(o.totalVnd)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ${pill.cls}`}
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
