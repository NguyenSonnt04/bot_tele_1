import { Button } from '../components/ui/button';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  BookOpen,
  Bot,
  FolderTree,
  History,
  LifeBuoy,
  Megaphone,
  Package,
  PackagePlus,
  Palette,
  Plus,
  RefreshCw,
  Send,
  ShoppingCart,
  UserCog,
  Users,
} from 'lucide-react';
import { formatVnd, type DashboardPeriod, type DashboardPoint, type OrderStatus } from '@bot/shared';
import { apiFetch } from '../lib/api';
import { DashboardAnalytics } from '../components/DashboardAnalytics';
import {
  Drawer,
  PageHeader,
  SurfaceCard,
} from '../components/ui';

interface RevenueBlock {
  totalVnd: number;
  directVnd: number;
  marketplaceVnd: number;
  ordersCount: number;
}

interface DashboardSummary {
  bot: { name: string; username: string | null; isActive: boolean } | null;
  generatedAt?: string;
  revenue: {
    today: RevenueBlock;
    week: RevenueBlock;
    month: RevenueBlock;
    averageOrderValueMonth: number;
  };
  series?: Partial<Record<DashboardPeriod, DashboardPoint[]>>;
  recentOrders?: {
    id: number;
    orderCode: string;
    quantity: number;
    totalVnd: number;
    status: OrderStatus;
    createdAt: string;
    productSnapshotJson: { name?: string } | null;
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

const OVERVIEW_PERIODS = [
  { key: 'today', label: 'Hôm nay' },
  { key: 'week', label: 'Tuần này' },
  { key: 'month', label: 'Tháng này' },
] as const;

const numbers = new Intl.NumberFormat('vi-VN');
const refreshTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const orderTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
});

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
    cls: 'bg-neutral-100 text-[#64706c] dark:bg-white/[0.08] dark:text-slate-400',
  },
  CANCELLED: {
    label: 'Đã huỷ',
    cls: 'bg-neutral-100 text-[#64706c] dark:bg-white/[0.08] dark:text-slate-400',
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

export function DashboardPage({ showStaff }: { showStaff: boolean }) {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id');
  const [showGuide, setShowGuide] = useState(false);

  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['dashboard', botId, 'analytics'],
    queryFn: ({ signal }) =>
      apiFetch<DashboardSummary>(`/admin/dashboard?bot_id=${encodeURIComponent(botId ?? '')}`, { signal }),
    enabled: Boolean(botId),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  if (!botId) {
    return (
      <SurfaceCard className="p-8 text-center text-sm text-[#64706c] dark:text-slate-400">
        Vui lòng chọn hoặc tạo một Bot để xem Bảng điều khiển.
      </SurfaceCard>
    );
  }

  if (isError && !data) {
    return (
      <div className="space-y-5">
        <PageHeader title="Bảng điều khiển" />
        <SurfaceCard className="px-5 py-10 text-center">
          <p role="alert" className="mb-3 text-sm text-[#64706c] dark:text-slate-300">
            Không tải được số liệu cho bot này.
          </p>
          <Button size="toolbar" variant="toolbarSecondary" type="button" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching ? 'Đang tải…' : 'Thử lại'}
          </Button>
        </SurfaceCard>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Đang tải bảng điều khiển">
        <PageHeader title="Bảng điều khiển" />
        <SurfaceCard className="h-34 motion-safe:animate-pulse" />
        <SurfaceCard className="h-96 motion-safe:animate-pulse" />
      </div>
    );
  }

  const botQuery = `?bot_id=${encodeURIComponent(botId)}`;
  const updatedAt = data.generatedAt ? new Date(data.generatedAt) : null;
  const hasUpdateTime = updatedAt !== null && Number.isFinite(updatedAt.getTime());
  const queue = [
    { label: 'Đơn chờ thanh toán', count: data.operations.pendingOrders, to: `/admin/orders${botQuery}&status=PENDING_PAYMENT` },
    { label: 'Ticket cần phản hồi', count: data.tickets.needReply, to: `/admin/tickets${botQuery}&status=NEED_REPLY` },
    { label: 'Ticket khẩn cấp', count: data.tickets.urgent, to: `/admin/tickets${botQuery}&is_urgent=true`, urgent: true },
    { label: 'Ticket chưa đọc', count: data.tickets.unread, to: `/admin/tickets${botQuery}&unread=true` },
    { label: 'Chờ khách hàng', count: data.tickets.waitingCustomer, to: `/admin/tickets${botQuery}&status=WAITING_CUSTOMER` },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Bảng điều khiển"
        subtitle={`${data.bot?.name ?? `Bot #${botId}`} · Giờ Việt Nam (UTC+7)`}
        actions={
          <>
            <Button size="toolbar" variant="toolbarSecondary"
              type="button"
              onClick={() => setShowGuide(true)}
            >
              <BookOpen className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
              Hướng dẫn
            </Button>
            <Button asChild size="toolbar" variant="toolbarSecondary">
              <Link to={`/admin/products?bot_id=${botId}`}>
                <PackagePlus className="h-4 w-4" />
                Nạp kho sản phẩm
              </Link>
            </Button>
            <Button asChild size="toolbar" variant="toolbarPrimary">
              <Link to={`/admin/orders?bot_id=${botId}`}>
                <Plus className="h-4 w-4" />
                Tạo đơn test
              </Link>
            </Button>
          </>
        }
      />

      {/* Full System User Guide Slide-Over Drawer */}
      <Drawer
        open={showGuide}
        onClose={() => setShowGuide(false)}
        title="Hướng dẫn sử dụng toàn bộ hệ thống"
        subtitle="Tổng quan quy trình thiết lập, quản lý kho, vận hành đơn hàng và bảo hành trên BotDesk"
        maxWidthClass="md:max-w-[70vw] lg:max-w-[50vw]"
        footer={
          <>
            <span className="text-xs text-[#64706c] dark:text-slate-400">
              Đang xem hướng dẫn cho <b className="text-[#1c2220] dark:text-white">{data.bot?.name ?? `Bot #${botId}`}</b>
            </span>
            <div className="flex items-center gap-2">
              <Button asChild size="toolbar" variant="toolbarSecondary">
                <Link
                  to={`/admin/bots?bot_id=${botId}`}
                  onClick={() => setShowGuide(false)}
                >
                  <Send className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
                  Quản lý Bot
                </Link>
              </Button>
              <Button size="toolbar" variant="toolbarPrimary"
                type="button"
                onClick={() => setShowGuide(false)}
              >
                Đã hiểu
              </Button>
            </div>
          </>
        }
      >
        <div className="space-y-6">
          {/* 1. End-to-end 5-step setup flow */}
          <div className="space-y-3.5 rounded-2xl border border-neutral-200 bg-neutral-50 p-5 dark:border-white/[0.07] dark:bg-white/[0.03]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-primary-700 dark:text-primary-400">
                1. Quy trình khởi chạy cửa hàng từ A → Z
              </span>
              <span className="text-[11px] text-[#7c8783] dark:text-slate-400">
                Áp dụng cho mỗi Bot bán hàng
              </span>
            </div>
            <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs leading-relaxed text-[#4b5753] dark:text-slate-300">
              {[
                {
                  step: '1',
                  title: 'Kết nối & Bật Bot Telegram',
                  desc: 'Vào Quản lý Bot → thêm Token từ @BotFather → bấm Kiểm tra và gạt công tắc xanh để bot chuyển sang Đang chạy.',
                  to: `/admin/bots?bot_id=${botId}`,
                },
                {
                  step: '2',
                  title: 'Tuỳ chỉnh Giao diện Bot',
                  desc: 'Vào Giao diện Bot để chỉnh lời chào /start, số cột nút, nút thao tác nhanh, mẫu chi tiết sản phẩm và xem trước trực tiếp.',
                  to: `/admin/bot-ui?bot_id=${botId}`,
                },
                {
                  step: '3',
                  title: 'Tạo cây Danh mục sản phẩm',
                  desc: 'Vào Danh mục để tạo nhóm hàng cha/con, kéo thả sắp xếp thứ tự hiển thị đúng như bạn muốn hiện trên menu Telegram.',
                  to: `/admin/categories?bot_id=${botId}`,
                },
                {
                  step: '4',
                  title: 'Tạo Sản phẩm & Nạp kho tài khoản',
                  desc: 'Vào Sản phẩm & Kho → tạo sản phẩm (Kho tài khoản hoặc Kho vô hạn), đặt giá bán + hạn bảo hành và nhập hàng loạt tài khoản vào kho.',
                  to: `/admin/products?bot_id=${botId}`,
                },
              ].map((item) => (
                <li
                  key={item.step}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-neutral-200 bg-white p-4 dark:border-white/[0.06] dark:bg-[#141b18]"
                >
                  <div className="flex gap-3">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-500 text-xs font-bold text-white">
                      {item.step}
                    </span>
                    <div>
                      <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
                        {item.title}
                      </div>
                      <p className="mt-1 leading-relaxed">{item.desc}</p>
                    </div>
                  </div>
                  <div className="pl-9">
                    <Link
                      to={item.to}
                      onClick={() => setShowGuide(false)}
                      className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-primary-600 hover:underline dark:text-primary-400"
                    >
                      Đi tới mục này
                      <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </div>
                </li>
              ))}
              <li className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-200/80 bg-primary-50/55 p-4 dark:border-primary-500/25 dark:bg-primary-500/10">
                <div className="flex gap-3 min-w-0 flex-1">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-600 text-xs font-bold text-white">
                    5
                  </span>
                  <div>
                    <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
                      Kiểm thử đơn hàng &amp; Vận hành thực tế
                    </div>
                    <p className="mt-0.5 leading-relaxed">
                      Mở Telegram gõ <code className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] dark:bg-white/10">/start</code> hoặc vào mục <b>Đơn hàng → Tạo đơn test</b> để kiểm tra luồng giữ kho, thanh toán, tự động giao tài khoản và xử lý bảo hành 1-1.
                    </p>
                  </div>
                </div>
                <Button asChild size="toolbar" variant="toolbarPrimary">
                  <Link
                    to={`/admin/orders?bot_id=${botId}`}
                    onClick={() => setShowGuide(false)}
                  >
                    Thử tạo đơn
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </li>
            </ol>
          </div>

          {/* 2. Store Management */}
          <div className="space-y-3 rounded-2xl border border-neutral-200 p-5 dark:border-white/[0.08]">
            <div className="text-xs font-bold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              2. Khu vực Cửa hàng (Thiết lập &amp; Kho)
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              {[
                {
                  icon: FolderTree,
                  title: 'Danh mục',
                  to: `/admin/categories?bot_id=${botId}`,
                  desc: 'Tổ chức danh mục cha/con gọn gàng, hỗ trợ chế độ kéo thả đổi thứ tự hiển thị và bật/tắt nhanh từng nhóm hàng.',
                },
                {
                  icon: Package,
                  title: 'Sản phẩm & Kho',
                  to: `/admin/products?bot_id=${botId}`,
                  desc: 'Hỗ trợ 2 chế độ: Kho tài khoản (nhập hàng loạt, tự giữ & trừ từng tài khoản chống bán trùng) và Kho vô hạn (link/tài liệu dùng chung). Tự thông báo khi có hàng lại.',
                },
                {
                  icon: Send,
                  title: 'Quản lý Bot',
                  to: `/admin/bots?bot_id=${botId}`,
                  desc: 'Quản lý nhiều Bot Telegram độc lập theo bot_id. Một công tắc duy nhất để bật/tắt hoạt động (tự chạy lại Polling khi server khởi động), kiểm tra API và đổi Token an toàn.',
                },
                {
                  icon: Palette,
                  title: 'Giao diện Bot',
                  to: `/admin/bot-ui?bot_id=${botId}`,
                  desc: 'Tuỳ biến 5 màn hình Telegram (Menu chính, Quick actions, Danh mục, Sản phẩm, Chi tiết) kèm khung xem trước sống động và các biến tự động như {{price}}, {{stock}}, {{warranty}}.',
                },
              ].map((m) => {
                const Icon = m.icon;
                return (
                  <Link
                    key={m.title}
                    to={m.to}
                    onClick={() => setShowGuide(false)}
                    className="group flex flex-col justify-between gap-2 rounded-xl border border-neutral-100 bg-neutral-50/75 p-3.5 transition hover:border-primary-300 hover:bg-white dark:border-white/[0.06] dark:bg-white/[0.02] dark:hover:border-primary-500/40"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#1c2220] dark:text-white">
                          <Icon className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                          {m.title}
                        </span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#9aa39f] transition group-hover:text-primary-600" />
                      </div>
                      <p className="mt-1.5 leading-relaxed text-[#64706c] dark:text-slate-400">
                        {m.desc}
                      </p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* 3. Operations */}
          <div className="space-y-3 rounded-2xl border border-neutral-200 p-5 dark:border-white/[0.08]">
            <div className="text-xs font-bold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              3. Khu vực Vận hành (Bán hàng &amp; CSKH)
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              {[
                {
                  icon: ShoppingCart,
                  title: 'Đơn hàng',
                  to: `/admin/orders?bot_id=${botId}`,
                  desc: 'Theo dõi đơn Chờ thanh toán, Đã thanh toán, Đã giao, Hết hạn hoặc Hoàn tiền. Hỗ trợ xác nhận thanh toán, giao hàng tự động/thủ công và tạo đơn test kiểm tra kho.',
                },
                {
                  icon: Users,
                  title: 'Khách hàng',
                  to: `/admin/users?bot_id=${botId}`,
                  desc: 'Quản lý toàn bộ khách đã tương tác với Bot, xem lịch sử mua hàng, điều chỉnh Số dư điểm thưởng (VND) và chặn/bỏ chặn các tài khoản spam.',
                },
                {
                  icon: LifeBuoy,
                  title: 'Bảo hành (Ticket)',
                  to: `/admin/tickets?bot_id=${botId}`,
                  desc: 'Tiếp nhận yêu cầu lỗi từ khách, lọc theo Cần phản hồi / Khẩn cấp / Chưa đọc, chat 2 chiều thẳng về Telegram của khách và đổi bảo hành 1-1 tự động từ kho.',
                },
                {
                  icon: Megaphone,
                  title: 'Gửi tin Broadcast',
                  to: `/admin/broadcast?bot_id=${botId}`,
                  desc: 'Soạn thông báo hàng mới về, chương trình ưu đãi và gửi hàng loạt tới khách hàng qua hàng đợi Outbox chống giới hạn tốc độ Telegram.',
                },
              ].map((m) => {
                const Icon = m.icon;
                return (
                  <Link
                    key={m.title}
                    to={m.to}
                    onClick={() => setShowGuide(false)}
                    className="group flex flex-col justify-between gap-2 rounded-xl border border-neutral-100 bg-neutral-50/75 p-3.5 transition hover:border-primary-300 hover:bg-white dark:border-white/[0.06] dark:bg-white/[0.02] dark:hover:border-primary-500/40"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#1c2220] dark:text-white">
                          <Icon className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                          {m.title}
                        </span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#9aa39f] transition group-hover:text-primary-600" />
                      </div>
                      <p className="mt-1.5 leading-relaxed text-[#64706c] dark:text-slate-400">
                        {m.desc}
                      </p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* 4. System & Permissions */}
          <div className="space-y-3 rounded-2xl border border-neutral-200 p-5 dark:border-white/[0.08]">
            <div className="text-xs font-bold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              4. Hệ thống &amp; Bảo mật
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              {[
                ...(showStaff ? [{
                  icon: UserCog,
                  title: 'Nhân sự & Phân quyền',
                  to: `/admin/staff?bot_id=${botId}`,
                  desc: 'Tạo tài khoản cho cộng tác viên/nhân viên và gán vai trò riêng cho từng Bot (OWNER, INVENTORY, SUPPORT, ACCOUNTANT) để phân tách quyền truy cập.',
                }] : []),
                {
                  icon: History,
                  title: 'Nhật ký Audit',
                  to: `/admin/audit?bot_id=${botId}`,
                  desc: 'Lưu vết toàn bộ thao tác quan trọng (sửa cấu hình bot, nạp kho, cộng điểm khách, đổi bảo hành, duyệt đơn) giúp tra soát minh bạch.',
                },
              ].map((m) => {
                const Icon = m.icon;
                return (
                  <Link
                    key={m.title}
                    to={m.to}
                    onClick={() => setShowGuide(false)}
                    className="group flex flex-col justify-between gap-2 rounded-xl border border-neutral-100 bg-neutral-50/75 p-3.5 transition hover:border-primary-300 hover:bg-white dark:border-white/[0.06] dark:bg-white/[0.02] dark:hover:border-primary-500/40"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#1c2220] dark:text-white">
                          <Icon className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                          {m.title}
                        </span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#9aa39f] transition group-hover:text-primary-600" />
                      </div>
                      <p className="mt-1.5 leading-relaxed text-[#64706c] dark:text-slate-400">
                        {m.desc}
                      </p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* 5. Tips & Dashboard Reading */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              Mẹo sử dụng nhanh &amp; cách đọc số liệu
            </div>
            <div className="space-y-2 rounded-2xl border border-dashed border-neutral-200 p-4.5 text-[12.5px] leading-relaxed text-[#4b5753] dark:border-white/10 dark:text-slate-300">
              <p>
                • <b>Chuyển đổi đa Bot:</b> Chọn bot ở ô <b>«Bot đang xem»</b> góc trên bên trái — toàn bộ số liệu, kho hàng, đơn hàng và khách hàng sẽ tự động lọc theo bot đó.
              </p>
              <p>
                • <b>Tìm kiếm nhanh trên thanh đầu trang:</b> Nhập mã đơn bắt đầu bằng <code className="font-mono text-xs">NT...</code> để mở nhanh Đơn hàng, hoặc gõ từ khoá sản phẩm để mở Sản phẩm &amp; Kho.
              </p>
              <p>
                • <b>Cách tính Doanh thu &amp; AOV:</b> Thống kê tính theo múi giờ <code className="font-mono text-xs">Asia/Ho_Chi_Minh</code>, tách riêng doanh thu Trực tiếp / Qua Chợ và tự động loại trừ các đơn thanh toán bằng điểm thưởng nội bộ.
              </p>
              <p>
                • <b>Nhắc khách khi về hàng:</b> Khi sản phẩm hết kho, khách có thể bấm đăng ký nhận thông báo trên Telegram — hệ thống sẽ tự gửi tin nhắn cho khách ngay khi bạn nạp thêm tài khoản mới.
              </p>
            </div>
          </div>
        </div>
      </Drawer>

      <section aria-labelledby="dashboard-overview">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 id="dashboard-overview" className="text-sm font-bold text-ink dark:text-white">
            Doanh thu & khách mới
          </h2>
          <div className="flex items-center gap-2.5 text-xs text-[#64706c] dark:text-slate-400">
            {isError ? (
              <span>Chưa cập nhật được</span>
            ) : hasUpdateTime ? (
              <span>
                Cập nhật <time dateTime={updatedAt.toISOString()}>{refreshTime.format(updatedAt)}</time>
              </span>
            ) : isFetching ? (
              <span>Đang cập nhật…</span>
            ) : null}
            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              aria-label="Làm mới số liệu"
              title="Làm mới số liệu"
              className="grid size-8 cursor-pointer place-items-center rounded-lg border border-hairline bg-white text-[#64706c] transition-colors hover:text-primary-600 focus-visible:outline-2 focus-visible:outline-primary-500 disabled:cursor-default dark:border-white/10 dark:bg-[#121816] dark:text-slate-300"
            >
              <RefreshCw className={`size-3.5 ${isFetching ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>
        </div>
        <SurfaceCard className="overflow-hidden">
          <div className="grid divide-y divide-hairline sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-white/[0.08]">
            {OVERVIEW_PERIODS.map(({ key, label }) => (
              <div key={key} className="min-w-0 px-4 py-4 sm:px-5">
                <h3 className="text-xs font-semibold text-[#55635d] dark:text-slate-300">{label}</h3>
                <p className="mt-1.5 break-words text-2xl font-bold tracking-[-0.035em] text-ink dark:text-white">
                  {formatVnd(data.revenue[key].totalVnd)}
                </p>
                <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#64706c] dark:text-slate-400">
                  <span><strong className="font-semibold text-primary-700 dark:text-primary-300">{numbers.format(data.users[key])}</strong> khách mới</span>
                  <span><strong className="font-semibold text-ink dark:text-slate-200">{numbers.format(data.revenue[key].ordersCount)}</strong> đơn đã thu tiền</span>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-2 border-t border-hairline bg-neutral-50 px-4 py-3 text-xs text-[#55635d] sm:px-5 dark:border-white/[0.08] dark:bg-white/[0.025] dark:text-slate-300">
            <Link to={`/admin/users${botQuery}`} className="inline-flex items-center gap-1.5 hover:text-primary-700 focus-visible:outline-primary-500 dark:hover:text-primary-300">
              <Users className="size-3.5" aria-hidden="true" />
              <strong className="font-bold text-ink dark:text-white">{numbers.format(data.users.total)}</strong> khách Telegram
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
            <span>
              Giá trị đơn trung bình tháng <strong className="ml-1 font-bold text-ink dark:text-white">{formatVnd(data.revenue.averageOrderValueMonth)}</strong>
            </span>
          </div>
        </SurfaceCard>
      </section>

      <DashboardAnalytics
        key={botId}
        series={data.series}
        generatedAt={hasUpdateTime ? updatedAt.toISOString() : undefined}
        isFetching={isFetching}
        operations={
          <section className="border-t border-hairline px-4 pb-4 pt-4 sm:px-5 dark:border-white/[0.08]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-ink dark:text-white">Vận hành</h2>
              <Link to={`/admin/bots${botQuery}`}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold text-[#55635d] transition-colors hover:bg-neutral-100 focus-visible:outline-primary-500 dark:text-slate-300 dark:hover:bg-white/10">
                <Bot className="size-3.5" aria-hidden="true" />
                {data.bot?.isActive ? 'Bot đang bật' : 'Bot tạm tắt'}
                <span aria-hidden="true" className={`size-1.5 rounded-full ${data.bot?.isActive ? 'bg-primary-500 dark:bg-primary-400' : 'bg-[#83908a]'}`} />
              </Link>
            </div>
            <ul className="mt-2 divide-y divide-hairline dark:divide-white/[0.08]">
              {queue.map(({ label, count, to, urgent }) => (
                <li key={label}>
                  <Link to={to} className="group flex min-w-0 items-center justify-between gap-2 rounded-sm py-2.5 text-xs text-[#55635d] hover:text-primary-700 focus-visible:outline-primary-500 dark:text-slate-300 dark:hover:text-primary-300">
                    <span>{label}</span>
                    <span className={`flex shrink-0 items-center gap-2 font-bold ${urgent && count > 0 ? 'text-red-700 dark:text-red-300' : 'text-ink dark:text-white'}`}>
                      {numbers.format(count)}
                      <ArrowUpRight className="size-3.5 text-[#64706c] group-hover:text-primary-600 dark:text-slate-400 dark:group-hover:text-primary-300" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        }
      />
      <SurfaceCard className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-4 sm:px-5 dark:border-white/[0.08]">
          <h2 className="text-sm font-bold text-ink dark:text-white">
            Đơn hàng gần đây
          </h2>
          <Link
            to={`/admin/orders${botQuery}`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 hover:underline dark:text-primary-400"
          >
            Xem tất cả
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table aria-label="Đơn hàng gần đây" className="w-full text-left">
            <thead className="bg-neutral-50 text-[11px] font-semibold text-[#64706c] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th scope="col" className="whitespace-nowrap px-4 py-3 sm:px-5">Mã đơn & sản phẩm</th>
                <th scope="col" className="hidden px-4 py-3 sm:table-cell">Khách hàng</th>
                <th scope="col" className="hidden px-4 py-3 lg:table-cell">Thời gian</th>
                <th scope="col" className="whitespace-nowrap px-3 py-3 text-right">Tổng tiền</th>
                <th scope="col" className="whitespace-nowrap px-4 py-3 text-right sm:px-5">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {(data.recentOrders ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-sm text-[#64706c] dark:text-slate-400">
                    Chưa có đơn hàng cho bot này.
                  </td>
                </tr>
              ) : (
                data.recentOrders?.map((o) => {
                  const pill = ORDER_PILL[o.status];
                  return (
                    <tr
                      key={o.id}
                      className="border-t border-neutral-100 text-sm transition hover:bg-neutral-50 dark:border-white/[0.05] dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3 sm:px-5">
                        <Link
                          to={`/admin/orders${botQuery}&search=${encodeURIComponent(o.orderCode)}`}
                          className="inline-block font-mono text-xs font-bold text-primary-700 hover:underline focus-visible:outline-primary-500 dark:text-primary-300"
                        >
                          {o.orderCode}
                        </Link>
                        <p className="mt-0.5 max-w-40 break-words text-[11px] text-[#64706c] sm:max-w-none dark:text-slate-400">
                          {o.productSnapshotJson?.name ?? 'Sản phẩm'} ×{o.quantity}
                        </p>
                      </td>
                      <td className="hidden px-4 py-3 text-xs text-[#64706c] sm:table-cell dark:text-slate-400">
                        {o.botUser.username
                          ? `@${o.botUser.username}`
                          : o.botUser.firstName ?? 'Khách'}
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 text-xs text-[#64706c] lg:table-cell dark:text-slate-400">
                        <time dateTime={o.createdAt}>{orderTime.format(new Date(o.createdAt))}</time>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold text-ink sm:text-sm dark:text-white">
                        {formatVnd(o.totalVnd)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right sm:px-5">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold sm:text-[11px] ${pill.cls}`}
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
