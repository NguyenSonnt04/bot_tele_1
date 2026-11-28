import { FormEvent, ReactNode, useEffect, useState } from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  ChevronDown,
  CreditCard,
  FolderTree,
  History,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Package,
  Palette,
  Search,
  Send,
  ShoppingCart,
  Sun,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { useTheme } from '../lib/theme';

export interface BotItem {
  id: number;
  name: string;
  username: string | null;
  isActive: boolean;
}

interface NavGroup {
  label: string;
  items: {
    label: string;
    to: string;
    icon: typeof LayoutDashboard;
    badge?: string;
    disabled?: boolean;
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Tổng quan',
    items: [
      { label: 'Bảng điều khiển', to: '/admin/dashboard', icon: LayoutDashboard },
    ],
  },
  {
    label: 'Cửa hàng',
    items: [
      { label: 'Danh mục', to: '/admin/categories', icon: FolderTree },
      { label: 'Sản phẩm & Kho', to: '/admin/products', icon: Package },
      { label: 'Quản lý Bot', to: '/admin/bots', icon: Send },
      { label: 'Giao diện Bot', to: '/admin/bot-ui', icon: Palette },
    ],
  },
  {
    label: 'Vận hành',
    items: [
      { label: 'Đơn hàng', to: '/admin/orders', icon: ShoppingCart },
      { label: 'Khách hàng', to: '/admin/users', icon: Users },
      { label: 'Bảo hành', to: '/admin/tickets', icon: LifeBuoy },
      { label: 'Gửi tin Broadcast', to: '/admin/broadcast', icon: Megaphone },
    ],
  },
  {
    label: 'Hệ thống',
    items: [
      { label: 'Nhân sự & Phân quyền', to: '/admin/staff', icon: UserCog },
      { label: 'Nhật ký Audit', to: '/admin/audit', icon: History },
    ],
  },
  {
    label: 'Thanh toán',
    items: [
      {
        label: 'VietQR & Đối soát',
        to: '/admin/payments',
        icon: CreditCard,
        badge: 'Bước 4',
        disabled: true,
      },
    ],
  },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { theme, toggleTheme } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');

  const currentBotId = searchParams.get('bot_id') ?? '';

  const { data: bots = [] } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotItem[]>('/admin/bots'),
    refetchOnWindowFocus: true,
    retry: 2,
  });

  const { data: me } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () =>
      apiFetch<{ username: string; isSuperAdmin: boolean }>('/auth/me'),
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    retry: false,
  });

  useEffect(() => {
    if (bots.length === 0) return;
    const exists = bots.some((b) => String(b.id) === currentBotId);
    if (!currentBotId || !exists) {
      const next = new URLSearchParams(searchParams);
      next.set('bot_id', String(bots[0].id));
      setSearchParams(next, { replace: true });
    }
  }, [bots, currentBotId, searchParams, setSearchParams]);

  const handleBotChange = (botId: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('bot_id', botId);
    setSearchParams(next);
  };

  const handleQuickSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = quickSearch.trim();
    if (!q) return;
    const base = currentBotId ? `?bot_id=${currentBotId}` : '?';
    if (/^NT/i.test(q)) {
      navigate(`/admin/orders${base}`);
    } else {
      navigate(`/admin/products${base}`);
    }
    setQuickSearch('');
  };

  const handleLogout = () => {
    setAuthToken(null);
    qc.clear();
    navigate('/login', { replace: true });
  };

  const botQuery = currentBotId ? `?bot_id=${currentBotId}` : '';

  const SidebarContent = (
    <div className="flex h-full flex-col">
      {/* Brand Header inside Sidebar */}
      <div className="flex h-16 items-center justify-between px-4">
        <Link
          to={`/admin/dashboard${botQuery}`}
          className="flex items-center gap-2.5"
        >
          <div className="flex h-8.5 w-8.5 items-center justify-center rounded-xl bg-primary-500 text-white shadow-xs">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-[#1c2220] dark:text-white">
              {import.meta.env.VITE_BRAND_NAME || 'BotDesk'}
            </div>
            <div className="text-[10px] font-medium text-[#64706c] dark:text-slate-500">
              Telegram Bot Platform
            </div>
          </div>
        </Link>
        <button
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1 text-[#64706c] lg:hidden"
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* Bot Switcher Card inside Sidebar (distinct from top-left header switcher) */}
      <div className="px-3 pb-3">
        <div className="relative rounded-xl border border-[#e3e1db] bg-white px-3 py-2 dark:border-white/10 dark:bg-[#17201d]">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
            Bot đang xem
          </div>
          <select
            value={currentBotId}
            onChange={(e) => handleBotChange(e.target.value)}
            className="mt-0.5 w-full appearance-none bg-transparent pr-5 text-xs font-bold text-[#1c2220] focus:outline-none dark:text-white cursor-pointer"
          >
            {bots.length === 0 ? (
              <option value="">Chưa có Bot</option>
            ) : (
              bots.map((b) => (
                <option
                  key={b.id}
                  value={b.id}
                  className="bg-white text-[#1c2220] dark:bg-[#121816] dark:text-white"
                >
                  #{b.id} · {b.name}
                </option>
              ))
            )}
          </select>
          <ChevronDown className="pointer-events-none absolute bottom-2.5 right-2.5 h-3.5 w-3.5 text-[#64706c]" />
        </div>
      </div>

      {/* Grouped Navigation */}
      <nav className="thin-scroll flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="mb-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#8b9490] dark:text-slate-500">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active =
                  !item.disabled && location.pathname.startsWith(item.to);

                if (item.disabled) {
                  return (
                    <div
                      key={item.to}
                      className="flex items-center justify-between rounded-xl px-2.5 py-2 text-[13px] text-[#9aa39f] dark:text-slate-600 cursor-not-allowed"
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4" />
                        {item.label}
                      </span>
                      {item.badge && (
                        <span className="rounded-md bg-[#ecebe6] px-1.5 py-0.5 text-[10px] font-medium text-[#64706c] dark:bg-white/[0.06] dark:text-slate-400">
                          {item.badge}
                        </span>
                      )}
                    </div>
                  );
                }

                return (
                  <Link
                    key={item.to}
                    to={`${item.to}${botQuery}`}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] transition-colors ${
                      active
                        ? 'bg-primary-500/12 font-semibold text-primary-700 dark:bg-primary-500/20 dark:text-primary-300'
                        : 'font-medium text-[#525e5a] hover:bg-black/[0.04] hover:text-[#1c2220] dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-white'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 ${
                        active
                          ? 'text-primary-600 dark:text-primary-300'
                          : 'text-[#8b9490] dark:text-slate-500'
                      }`}
                    />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Account Footer */}
      <div className="border-t border-[#e7e5e0] p-3 dark:border-white/[0.07]">
        <div className="flex items-center justify-between rounded-xl bg-white/80 px-2.5 py-2 dark:bg-white/[0.04]">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-lg bg-[#1c2220] text-xs font-bold uppercase text-white dark:bg-primary-500">
              {(me?.username ?? 'A').slice(0, 1)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#1c2220] dark:text-white">
                {me?.username ?? 'admin'}
              </div>
              <div className="text-[10.5px] text-[#64706c] dark:text-slate-400">
                Quản trị viên
              </div>
            </div>
          </div>
          <button
            onClick={handleLogout}
            title="Đăng xuất"
            className="rounded-lg p-1.5 text-[#64706c] transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#f2f1ec] text-[#1c2220] dark:bg-[#0b0f0e] dark:text-slate-100">
      {/* Warm Stone Inset Sidebar */}
      <aside className="hidden w-60 shrink-0 lg:block">
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/30 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 bg-[#f2f1ec] shadow-2xl dark:bg-[#121816]">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Floating White Workspace Sheet */}
      <div className="flex min-w-0 flex-1 flex-col lg:p-2.5 lg:pl-0">
        <div className="flex min-h-[calc(100vh-1.25rem)] flex-1 flex-col overflow-hidden bg-[#fafaf8] lg:rounded-3xl lg:border lg:border-[#e5e3dd] lg:shadow-[0_2px_16px_rgba(28,34,32,0.04)] dark:bg-[#0f1412] dark:lg:border-white/[0.08]">
          {/* Compact Workspace Topbar */}
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[#eceae4] bg-[#fafaf8]/90 px-4 backdrop-blur-md sm:px-6 dark:border-white/[0.07] dark:bg-[#0f1412]/90">
            <div className="flex items-center gap-3 flex-1">
              <button
                onClick={() => setMobileOpen(true)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#e3e1db] bg-white text-[#64706c] lg:hidden dark:border-white/10 dark:bg-white/[0.04]"
                aria-label="Mở menu"
              >
                <Menu className="h-4 w-4" />
              </button>

              <form
                onSubmit={handleQuickSearch}
                className="flex w-full max-w-sm items-center rounded-xl border border-[#e5e3dd] bg-white px-3 py-1.5 transition focus-within:border-primary-500 dark:border-white/10 dark:bg-white/[0.04]"
              >
                <Search className="h-3.5 w-3.5 shrink-0 text-[#8b9490]" />
                <input
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  placeholder="Tìm mã đơn NT..., sản phẩm..."
                  className="w-full bg-transparent px-2 text-xs text-[#1c2220] placeholder:text-[#96a09c] focus:outline-none dark:text-white"
                />
                <kbd className="hidden sm:inline rounded border border-[#e5e3dd] bg-[#f7f7f4] px-1.5 py-0.5 font-mono text-[10px] text-[#64706c] dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-400">
                  ⌘K
                </kbd>
              </form>
            </div>

            <div className="flex items-center gap-2">
              <Link
                to={`/admin/tickets${botQuery ? `${botQuery}&unread=true` : '?unread=true'}`}
                title="Ticket chưa đọc"
                className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-xl border border-[#e5e3dd] bg-white text-[#64706c] transition hover:text-primary-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400"
              >
                <Bell className="h-4 w-4" />
              </Link>

              <button
                type="button"
                onClick={toggleTheme}
                title="Đổi giao diện sáng / tối"
                className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-xl border border-[#e5e3dd] bg-white text-[#64706c] transition hover:text-primary-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400 cursor-pointer"
              >
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </button>
            </div>
          </header>

          <main className="w-full flex-1 p-5 sm:p-6">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
