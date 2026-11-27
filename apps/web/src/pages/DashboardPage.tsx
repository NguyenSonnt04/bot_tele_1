import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';

interface DashboardSummary {
  revenue: {
    today: { totalVnd: number; directVnd: number; marketplaceVnd: number; ordersCount: number };
    week: { totalVnd: number; directVnd: number; marketplaceVnd: number; ordersCount: number };
    month: { totalVnd: number; directVnd: number; marketplaceVnd: number; ordersCount: number };
    averageOrderValueMonth: number;
  };
  users: { today: number; week: number; month: number; total: number };
  tickets: { needReply: number; waitingCustomer: number; urgent: number; unread: number };
  operations: { pendingOrders: number };
}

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
      <div className="text-sm text-slate-500">
        Vui lòng chọn hoặc tạo một Bot để xem Dashboard.
      </div>
    );
  }

  if (isLoading || !data) {
    return <div className="text-sm text-slate-500">Đang tải số liệu...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Tổng quan Dashboard</h1>
        <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-medium">
          Đơn chờ thanh toán: {data.operations.pendingOrders}
        </span>
      </div>

      <section className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[
          { title: 'Doanh thu hôm nay', rev: data.revenue.today },
          { title: 'Doanh thu tuần này', rev: data.revenue.week },
          { title: 'Doanh thu tháng này', rev: data.revenue.month },
        ].map((card) => (
          <div
            key={card.title}
            className="bg-white rounded-xl border border-slate-200 p-4"
          >
            <div className="text-xs font-medium text-slate-500">
              {card.title}
            </div>
            <div className="text-2xl font-bold text-slate-900 mt-1">
              {formatVnd(card.rev.totalVnd)}
            </div>
            <div className="text-xs text-slate-500 mt-2 flex justify-between">
              <span>Trực tiếp: {formatVnd(card.rev.directVnd)}</span>
              <span>{card.rev.ordersCount} đơn</span>
            </div>
          </div>
        ))}
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs font-medium text-slate-500">
            Giá trị đơn trung bình (Tháng)
          </div>
          <div className="text-2xl font-bold text-indigo-600 mt-1">
            {formatVnd(data.revenue.averageOrderValueMonth)}
          </div>
          <div className="text-xs text-slate-500 mt-2">
            Tính trên đơn tiền mặt đủ tiền
          </div>
        </div>
      </section>

      <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'User mới hôm nay', value: data.users.today },
          { label: 'User mới tuần này', value: data.users.week },
          { label: 'User mới tháng này', value: data.users.month },
          { label: 'Tổng user', value: data.users.total },
        ].map((u) => (
          <div
            key={u.label}
            className="bg-white rounded-xl border border-slate-200 p-4"
          >
            <div className="text-xs text-slate-500">{u.label}</div>
            <div className="text-xl font-bold text-slate-900 mt-1">
              {u.value}
            </div>
          </div>
        ))}
      </section>

      <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          {
            label: 'Ticket cần phản hồi',
            value: data.tickets.needReply,
            to: `/admin/tickets?bot_id=${botId}&status=NEED_REPLY`,
          },
          {
            label: 'Chờ khách hàng',
            value: data.tickets.waitingCustomer,
            to: `/admin/tickets?bot_id=${botId}&status=WAITING_CUSTOMER`,
          },
          {
            label: 'Ticket khẩn cấp',
            value: data.tickets.urgent,
            to: `/admin/tickets?bot_id=${botId}&is_urgent=true`,
          },
          {
            label: 'Ticket chưa đọc',
            value: data.tickets.unread,
            to: `/admin/tickets?bot_id=${botId}&unread=true`,
          },
        ].map((t) => (
          <Link
            key={t.label}
            to={t.to}
            className="bg-white rounded-xl border border-slate-200 hover:border-indigo-300 p-4 block transition-colors"
          >
            <div className="text-xs text-slate-500">{t.label}</div>
            <div className="text-xl font-bold text-slate-900 mt-1">
              {t.value}
            </div>
            <div className="text-[11px] text-indigo-600 mt-2">
              Mở danh sách đã lọc →
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
