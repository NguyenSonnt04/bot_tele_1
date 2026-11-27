import { FormEvent, ReactNode, useEffect, useState } from 'react';
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  ChevronDown,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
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
  label?: string;
  items: {
    label: string;
    to: string;
    badge?: string;
    disabled?: boolean;
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    items: [
      { label: 'Tổng quan', to: '/admin/dashboard' },
      { label: 'Đơn hàng', to: '/admin/orders' },
      { label: 'Kho hàng & Sản phẩm', to: '/admin/products' },
      { label: 'Danh mục', to: '/admin/categories' },
      { label: 'Khách hàng', to: '/admin/users' },
      { label: 'Bảo hành', to: '/admin/tickets' },
    ],
  },
  {
    label: 'BOT',
    items: [
      { label: 'Kết nối & Giao diện bot', to: '/admin/bots' },
    ],
  },
  {
    label: 'THANH TOÁN',
    items: [
      {
        label: 'VietQR & Đối soát',
        to: '/admin/payments',
        badge: 'Làm sau',
        disabled: true,
      },
    ],
  },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');

  const currentBotId = searchParams.get('bot_id') ?? '';

  const { data: bots = [] } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotItem[]>('/admin/bots'),
  });

  const { data: me } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () =>
      apiFetch<{ username: string; isSuperAdmin: boolean }>('/auth/me'),
  });

  useEffect(() => {
    if (!currentBotId && bots.length > 0) {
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
    navigate('/login');
  };

  const botQuery = currentBotId ? `?bot_id=${currentBotId}` : '';

  const SidebarContent = (
    <div className="flex h-full flex-col">
      <nav className="thin-scroll flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {NAV_GROUPS.map((group, idx) => (
          <div key={group.label ?? idx}>
            {group.label && (
              <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9aa3a3] dark:text-slate-500">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active =
                  !item.disabled && location.pathname.startsWith(item.to);

                if (item.disabled) {
                  return (
                    <div
                      key={item.to}
                      className="flex items-center justify-between rounded-lg px-3 py-2 text-[13.5px] text-[#a0a8a8] dark:text-slate-600 cursor-not-allowed"
                    >
                      <span>{item.label}</span>
                      {item.badge && (
                        <span className="rounded-full bg-[#f5f5f5] px-2 py-0.5 text-[10px] font-medium text-[#6d7878] dark:bg-white/[0.06] dark:text-slate-400">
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
                    className={`flex items-center justify-between rounded-lg px-3 py-2 text-[13.5px] transition-colors ${
                      active
                        ? 'bg-[#f2f3f5] font-semibold text-[#252b31] dark:bg-white/[0.08] dark:text-white'
                        : 'font-normal text-[#6d7878] hover:bg-[#f7f7f8] hover:text-[#252b31] dark:text-slate-400 dark:hover:bg-white/[0.04] dark:hover:text-white'
                    }`}
                  >
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Subtle footer */}
      <div className="border-t border-[#ececec] p-3 dark:border-white/[0.07]">
        <button
          onClick={handleLogout}
          className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium text-[#6d7878] transition hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
        >
          <span>Đăng xuất ({me?.username ?? 'admin'})</span>
          <LogOut className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#fafafa] text-[#252b31] dark:bg-[#0b0e14] dark:text-slate-100">
      {/* Full-width minimal Top Header (exact partner.roboticvn.com layout) */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-[#e6e6e6] bg-white/95 px-4 backdrop-blur-md sm:px-5 dark:border-white/[0.08] dark:bg-[#12161f]/95">
        {/* Left: Brand mark + Bot selector */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setMobileOpen(true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6d7878] hover:bg-[#f5f5f5] lg:hidden dark:text-slate-300"
            aria-label="Mở menu"
          >
            <Menu className="h-4.5 w-4.5" />
          </button>

          <Link
            to={`/admin/dashboard${botQuery}`}
            className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-lg bg-primary-500 text-white"
            title="TeleShop Partner"
          >
            <span className="flex gap-[2.5px]">
              <span className="h-2.5 w-[2.5px] rounded-full bg-white" />
              <span className="h-2.5 w-[2.5px] rounded-full bg-white" />
            </span>
          </Link>

          <div className="relative flex items-center">
            <select
              value={currentBotId}
              onChange={(e) => handleBotChange(e.target.value)}
              className="appearance-none rounded-lg bg-transparent py-1 pl-1 pr-6 text-sm font-semibold text-[#252b31] hover:bg-[#f5f5f5] focus:outline-none dark:text-white dark:hover:bg-white/[0.06] cursor-pointer"
            >
              {bots.length === 0 ? (
                <option value="">Chưa có Bot</option>
              ) : (
                bots.map((b) => (
                  <option
                    key={b.id}
                    value={b.id}
                    className="bg-white text-[#252b31] dark:bg-[#12161f] dark:text-white"
                  >
                    {b.name}
                  </option>
                ))
              )}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 h-3.5 w-3.5 text-[#6d7878]" />
          </div>
        </div>

        {/* Center: Command search bar (⌘K) */}
        <form
          onSubmit={handleQuickSearch}
          className="hidden md:flex w-full max-w-md items-center rounded-xl border border-[#e6e6e6] bg-[#f6f7f8] px-3 py-1.5 transition focus-within:border-primary-500 focus-within:bg-white dark:border-white/10 dark:bg-white/[0.04] dark:focus-within:bg-[#171c28]"
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-[#9aa3a3]" />
          <input
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
            placeholder="Tìm đơn, khách, sản phẩm..."
            className="w-full bg-transparent px-2.5 text-xs text-[#252b31] placeholder:text-[#9aa3a3] focus:outline-none dark:text-white"
          />
          <kbd className="rounded border border-[#e0e0e0] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#6d7878] dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-400">
            ⌘K
          </kbd>
        </form>

        {/* Right: Quick link + Bell + Theme + Avatar */}
        <div className="flex items-center gap-2">
          <Link
            to={`/admin/products${botQuery}`}
            className="hidden sm:inline-flex items-center rounded-full px-3 py-1.5 text-xs font-medium text-[#252b31] transition hover:bg-[#f5f5f5] dark:text-slate-200 dark:hover:bg-white/[0.06]"
          >
            Nạp kho
          </Link>

          <Link
            to={`/admin/tickets${botQuery ? `${botQuery}&unread=true` : '?unread=true'}`}
            title="Ticket chưa đọc"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#6d7878] transition hover:bg-[#f5f5f5] hover:text-[#252b31] dark:text-slate-400 dark:hover:bg-white/[0.06]"
          >
            <Bell className="h-4 w-4" />
          </Link>

          <button
            type="button"
            onClick={toggleTheme}
            title="Chuyển sáng / tối"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#6d7878] transition hover:bg-[#f5f5f5] hover:text-[#252b31] dark:text-slate-400 dark:hover:bg-white/[0.06] cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <div
            title={me?.username ?? 'admin'}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold uppercase text-primary-600 dark:bg-primary-500/20 dark:text-primary-300"
          >
            {(me?.username ?? 'A').slice(0, 1)}
          </div>
        </div>
      </header>

      {/* Body: Minimal Sidebar + Workspace Canvas */}
      <div className="flex flex-1 min-h-0">
        {/* Desktop Sidebar */}
        <aside className="hidden w-56 shrink-0 border-r border-[#e6e6e6] bg-white lg:block dark:border-white/[0.08] dark:bg-[#12161f]">
          <div className="sticky top-14 h-[calc(100vh-3.5rem)]">
            {SidebarContent}
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/30 backdrop-blur-xs"
              onClick={() => setMobileOpen(false)}
            />
            <aside className="relative z-10 w-60 bg-white shadow-2xl dark:bg-[#12161f]">
              <div className="flex h-14 items-center justify-between border-b border-[#e6e6e6] px-4 dark:border-white/[0.08]">
                <span className="text-sm font-semibold">Menu</span>
                <button
                  onClick={() => setMobileOpen(false)}
                  className="rounded-lg p-1 text-[#6d7878]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {SidebarContent}
            </aside>
          </div>
        )}

        <main className="mx-auto w-full max-w-[1280px] flex-1 p-5 sm:p-7">
          {children}
        </main>
      </div>
    </div>
  );
}
