import { Input } from '../components/ui/input';
import { botInput } from '../components/bot-control-styles';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Button } from '../components/ui/button';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Clock,
  Globe,
  KeyRound,
  Layers,
  LogIn,
  Search,
  Shield,
  ShoppingCart,
  Store,
  UserPen,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  PageHeader,
  QueryFailure,
  SurfaceCard,
} from '../components/ui';

interface ActivityRow {
  id: number;
  action: string;
  targetType: string;
  targetId: string | null;
  metadataRedacted: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  bot: { id: number; name: string } | null;
}

interface ActivityResponse {
  summary: {
    totalCount: number;
    todayCount: number;
    loginCount: number;
    lastActiveAt: string | null;
    lastIpAddress: string | null;
  };
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  actions: string[];
  items: ActivityRow[];
}

const ACTION_LABELS: Record<string, string> = {
  ADMIN_LOGIN: 'Đăng nhập hệ thống',
  ACCOUNT_PROFILE_UPDATE: 'Cập nhật hồ sơ tài khoản',
  ACCOUNT_PASSWORD_CHANGE: 'Đổi mật khẩu đăng nhập',
  ACCOUNT_PLAN_CHANGE: 'Thay đổi gói đăng ký',
  ACCOUNT_SUBSCRIPTION_UPDATE: 'Cập nhật tuỳ chọn gia hạn',
  BOT_CREATE: 'Thêm mới Bot Telegram',
  BOT_UPDATE: 'Cập nhật cấu hình Bot',
  BOT_DELETE: 'Xoá Bot Telegram',
  BOT_UI_UPDATE: 'Cập nhật giao diện Bot',
  CATEGORY_CREATE: 'Tạo danh mục sản phẩm',
  CATEGORY_UPDATE: 'Cập nhật danh mục',
  CATEGORY_DELETE: 'Xoá danh mục',
  PRODUCT_CREATE: 'Tạo sản phẩm mới',
  PRODUCT_UPDATE: 'Cập nhật sản phẩm',
  PRODUCT_DELETE: 'Xoá sản phẩm',
  ACCOUNT_IMPORT: 'Nhập kho tài khoản',
  ACCOUNT_REVEAL: 'Xem thông tin bí mật tài khoản',
  ORDER_CONFIRM: 'Xác nhận thanh toán đơn hàng',
  ORDER_CANCEL: 'Huỷ đơn hàng',
  TICKET_REPLY: 'Phản hồi yêu cầu bảo hành',
  BROADCAST_SEND: 'Gửi tin nhắn Broadcast',
  STAFF_CREATE: 'Tạo tài khoản nhân sự',
  STAFF_UPDATE: 'Cập nhật phân quyền nhân sự',
  STAFF_DELETE: 'Xoá tài khoản nhân sự',
  EXPORT_ORDERS_CSV: 'Xuất file CSV đơn hàng',
  EXPORT_USERS_CSV: 'Xuất file CSV khách hàng',
};

function getActionMeta(action: string) {
  if (action === 'ADMIN_LOGIN') {
    return {
      icon: LogIn,
      cls: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
    };
  }
  if (action.includes('PASSWORD') || action.includes('REVEAL') || action.includes('EXPORT')) {
    return {
      icon: KeyRound,
      cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
    };
  }
  if (action.includes('PLAN') || action.includes('SUBSCRIPTION')) {
    return {
      icon: Layers,
      cls: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
    };
  }
  if (action.includes('PROFILE')) {
    return {
      icon: UserPen,
      cls: 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300',
    };
  }
  if (action.includes('DELETE') || action.includes('CANCEL')) {
    return {
      icon: Shield,
      cls: 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400',
    };
  }
  if (action.includes('ORDER') || action.includes('TICKET') || action.includes('BROADCAST')) {
    return {
      icon: ShoppingCart,
      cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
    };
  }
  if (action.includes('BOT') || action.includes('PRODUCT') || action.includes('CATEGORY')) {
    return {
      icon: Store,
      cls: 'bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300',
    };
  }
  return {
    icon: Activity,
    cls: 'bg-neutral-100 text-[#55615d] dark:bg-white/[0.08] dark:text-slate-300',
  };
}

function formatMetadata(meta: Record<string, unknown> | null): string {
  if (!meta || Object.keys(meta).length === 0) return '—';
  return Object.entries(meta)
    .map(([k, v]) => {
      const val =
        Array.isArray(v)
          ? v.join(', ')
          : typeof v === 'object' && v !== null
            ? JSON.stringify(v)
            : String(v);
      return `${k}: ${val}`;
    })
    .join(' · ');
}

const CATEGORIES = [
  { id: 'all', label: 'Tất cả' },
  { id: 'security', label: 'Bảo mật' },
  { id: 'account', label: 'Tài khoản' },
  { id: 'store', label: 'Cửa hàng' },
  { id: 'operations', label: 'Vận hành' },
] as const;

export function AccountActivityPage() {
  const [category, setCategory] = useState<string>('all');
  const [actionFilter, setActionFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['account-activity', category, actionFilter, search, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '20',
      });
      if (category !== 'all') qs.set('category', category);
      if (actionFilter) qs.set('action', actionFilter);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<ActivityResponse>(
        `/admin/account/activity?${qs.toString()}`,
      );
    },
  });

  const summary = data?.summary;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Lịch sử hoạt động"
        subtitle="Theo dõi toàn bộ phiên đăng nhập, thay đổi hồ sơ và các thao tác quản trị được thực hiện bởi tài khoản của bạn."
      />

      {error && <QueryFailure error={error} retry={() => refetch()} busy={isFetching} />}
      {/* Summary KPI Strip */}
      {!error && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SurfaceCard className="p-4">
          <div className="flex items-center justify-between text-xs text-[#64706c] dark:text-slate-400">
            <span>Tổng hoạt động</span>
            <Activity className="h-4 w-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#1c2220] dark:text-white">
            {(summary?.totalCount ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 text-[11px] text-[#8b9490]">
            Ghi nhận bất biến trên hệ thống
          </div>
        </SurfaceCard>

        <SurfaceCard className="p-4">
          <div className="flex items-center justify-between text-xs text-[#64706c] dark:text-slate-400">
            <span>Hoạt động hôm nay</span>
            <Clock className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#1c2220] dark:text-white">
            {(summary?.todayCount ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 text-[11px] text-[#8b9490]">
            Tính từ 00:00 hôm nay
          </div>
        </SurfaceCard>

        <SurfaceCard className="p-4">
          <div className="flex items-center justify-between text-xs text-[#64706c] dark:text-slate-400">
            <span>Số lần đăng nhập</span>
            <LogIn className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#1c2220] dark:text-white">
            {(summary?.loginCount ?? 0).toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 text-[11px] text-[#8b9490]">
            Phiên xác thực thành công
          </div>
        </SurfaceCard>

        <SurfaceCard className="p-4">
          <div className="flex items-center justify-between text-xs text-[#64706c] dark:text-slate-400">
            <span>Hoạt động gần nhất</span>
            <Globe className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-sm font-bold text-[#1c2220] dark:text-white">
            {summary?.lastActiveAt
              ? new Date(summary.lastActiveAt).toLocaleString('vi-VN')
              : '—'}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#8b9490]">
            IP: {summary?.lastIpAddress || 'Nội bộ / Local'}
          </div>
        </SurfaceCard>
      </div>}

      {/* Filters */}
      <SurfaceCard className="flex flex-wrap items-center gap-2.5 p-3.5">
        <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-neutral-200 p-0.5 dark:bg-white/[0.06]">
          {CATEGORIES.map((cat) => (
            <Button size="toolbar" variant="ghost"
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.id);
                setPage(1);
              }}
              className={`px-3 font-semibold cursor-pointer ${
                category === cat.id
                  ? 'bg-white text-[#1c2220] shadow-2xs dark:bg-[#1d2724] dark:text-white'
                  : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-400'
              }`}
            >
              {cat.label}
            </Button>
          ))}
        </div>

        <Select value={actionFilter || 'all'} onValueChange={value => {
          setActionFilter(value === 'all' ? '' : value);
          setPage(1);
        }}>
          <SelectTrigger size="sm" aria-label="Hành động" className="sm:w-72"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tất cả hành động</SelectItem>
            {(data?.actions ?? []).map((act) => (
              <SelectItem key={act} value={act}>
                {ACTION_LABELS[act] ? `${ACTION_LABELS[act]} (${act})` : act}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa39f]" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm hành động, đối tượng, địa chỉ IP..."
            className={`${botInput} pl-8.5`}
          />
        </div>

        <span className="text-xs text-[#64706c]">
          {data?.pagination.total ?? 0} bản ghi
        </span>
      </SurfaceCard>

      {/* Activity Table */}
      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3">Hoạt động</th>
                <th className="px-4 py-3">Phạm vi / Bot</th>
                <th className="px-4 py-3">Địa chỉ IP</th>
                <th className="px-4 py-3">Chi tiết</th>
              </tr>
            </thead>
            <tbody>
              {error ? null : isLoading ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-[#8b9490]"
                  >
                    Đang tải lịch sử hoạt động...
                  </td>
                </tr>
              ) : (data?.items.length ?? 0) === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-[#8b9490]"
                  >
                    Chưa có lịch sử hoạt động phù hợp với bộ lọc.
                  </td>
                </tr>
              ) : (
                data?.items.map((item) => {
                  const meta = getActionMeta(item.action);
                  const Icon = meta.icon;
                  return (
                    <tr
                      key={item.id}
                      className="border-t border-neutral-100 transition hover:bg-neutral-50 dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${meta.cls}`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <div>
                            <div className="text-xs font-semibold text-[#1c2220] dark:text-white">
                              {ACTION_LABELS[item.action] ?? item.action}
                            </div>
                            <div className="font-mono text-[10.5px] text-[#8b9490]">
                              {item.action}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                        <div>
                          {item.targetType}
                          {item.targetId ? ` #${item.targetId}` : ''}
                        </div>
                        {item.bot && (
                          <div className="text-[11px] text-[#8b9490]">
                            Bot #{item.bot.id} · {item.bot.name}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#64706c] whitespace-nowrap">
                        {item.ipAddress || '—'}
                      </td>
                      <td
                        className="max-w-md truncate px-4 py-3 text-[11.5px] text-[#55615d] dark:text-slate-300"
                        title={formatMetadata(item.metadataRedacted)}
                      >
                        {formatMetadata(item.metadataRedacted)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {(data?.pagination.totalPages ?? 1) > 1 && (
          <div className="flex items-center justify-between border-t border-neutral-200 px-4 py-3 text-xs text-[#64706c] dark:border-white/[0.07]">
            <span>
              Trang {data?.pagination.page} / {data?.pagination.totalPages}
            </span>
            <div className="space-x-1.5">
              <Button size="toolbar" variant="toolbarSecondary"
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Trước
              </Button>
              <Button size="toolbar" variant="toolbarSecondary"
                type="button"
                disabled={page >= (data?.pagination.totalPages ?? 1)}
                onClick={() => setPage((p) => p + 1)}
              >
                Sau
              </Button>
            </div>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
