import { FormEvent, ReactNode, useEffect, useState } from 'react';
import {
  Link,
  matchPath,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { useIsFetching, useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  Layers,
  LogOut,
  Menu,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { apiFetch, forceLogout } from '../lib/api';
import { cn } from '../lib/utils';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './ui/dialog';
import { SettingsContent } from '../pages/SettingsPage';
import { NotificationBell } from './NotificationBell';
import { BrowserTicketNotices } from './BrowserTicketNotices';
import { BotSwitcher } from './BotSwitcher';
import { AdminNavIcon, type AdminNavIconName } from './AdminNavIcon';

export interface BotItem {
  id: number;
  name: string;
  username: string | null;
  isActive: boolean;
  pollingRunning?: boolean;
}

export interface AdminIdentity {
  id: string;
  username: string;
  fullName?: string | null;
  isSuperAdmin: boolean;
  internalMode: boolean;
  permissions?: { botId: string | number; role: string }[];
}

interface NavGroup {
  label: string;
  icon: AdminNavIconName;
  dividerBefore?: boolean;
  items: { label: string; to: string; hostedOnly?: boolean }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Bot Telegram',
    icon: 'telegram',
    items: [
      { label: 'Quản lý bot', to: '/admin/bots' },
      { label: 'Cài đặt chung', to: '/admin/bot-settings' },
      { label: 'Giao diện bot', to: '/admin/bot-ui' },
      { label: 'Kênh thông báo', to: '/admin/channel' },
      { label: 'Mời bạn & phần thưởng', to: '/admin/referrals' },
    ],
  },
  {
    label: 'Bán hàng',
    icon: 'sales',
    items: [
      { label: 'Đơn hàng', to: '/admin/orders' },
      { label: 'Sản phẩm & kho', to: '/admin/products' },
      { label: 'Nguồn hàng API', to: '/admin/suppliers' },
      { label: 'API đối tác', to: '/admin/partner-api' },
      { label: 'Danh mục sản phẩm', to: '/admin/categories' },
    ],
  },
  {
    label: 'Khách hàng',
    icon: 'customers',
    items: [
      { label: 'Danh sách khách hàng', to: '/admin/users' },
      { label: 'Yêu cầu bảo hành', to: '/admin/tickets' },
      { label: 'Gửi tin hàng loạt', to: '/admin/broadcast' },
    ],
  },
  {
    label: 'Thanh toán',
    icon: 'wallet',
    items: [
      { label: 'Cài đặt chung', to: '/admin/payments/settings' },
      { label: 'Tùy chỉnh QR', to: '/admin/payments/qr' },
      { label: 'Thanh toán nội địa', to: '/admin/payments' },
      { label: 'Thanh toán quốc tế', to: '/admin/payments/international' },
    ],
  },
  {
    label: 'Quản trị hệ thống',
    icon: 'system',
    dividerBefore: true,
    items: [
      { label: 'Nhân sự & phân quyền', to: '/admin/staff', hostedOnly: true },
      { label: 'Cảnh báo hệ thống', to: '/admin/financial-alerts' },
      { label: 'Nhật ký hệ thống', to: '/admin/audit' },
    ],
  },
  {
    label: 'Tài khoản',
    icon: 'account',
    items: [
      { label: 'Hồ sơ cá nhân', to: '/admin/account/profile' },
      { label: 'Gói đăng ký', to: '/admin/account/subscription', hostedOnly: true },
      { label: 'Lịch sử hoạt động', to: '/admin/account/activity' },
    ],
  },
];

const navRow = 'h-10 w-full cursor-pointer justify-start gap-2.5 rounded-lg text-[13px] font-semibold leading-5 transition-colors lg:h-9';
const navIdle = 'text-foreground/85 hover:bg-black/[0.045] hover:text-foreground dark:hover:bg-white/[0.06]';
const navCurrent = 'text-primary-600 hover:text-primary-600 dark:text-primary-300 dark:hover:text-primary-300';
const navHighlight = 'bg-primary-500/10 hover:bg-primary-500/15 dark:bg-primary-400/15 dark:hover:bg-primary-400/20';

export function AdminLayout({ children, admin }: { children: ReactNode; admin?: AdminIdentity }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [logoutError, setLogoutError] = useState(false);
  const isFetching = useIsFetching();
  const [searchParams, setSearchParams] = useSearchParams();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const navGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => (!item.hostedOnly || admin?.internalMode === false)
      && (item.to !== '/admin/financial-alerts' || admin?.isSuperAdmin || admin?.permissions?.some(p =>
        String(p.botId) === searchParams.get('bot_id') && ['OWNER', 'ACCOUNTANT'].includes(p.role)))),
  }));
  const isNavItemActive = (to: string) => to === '/admin/payments'
    ? location.pathname === '/admin/payments' || location.pathname === '/admin/payments/domestic'
    : Boolean(matchPath({ path: to, end: false }, location.pathname));
  const currentGroup = navGroups.find((group) =>
    group.items.some((item) => isNavItemActive(item.to)),
  )?.label;
  const [openGroups, setOpenGroups] = useState<string[]>(() => currentGroup ? [currentGroup] : []);

  useEffect(() => {
    if (currentGroup) {
      setOpenGroups(groups => groups.includes(currentGroup) ? groups : [...groups, currentGroup]);
    }
  }, [currentGroup, location.pathname]);

  const currentBotId = searchParams.get('bot_id') ?? '';

  const { data: bots = [] } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotItem[]>('/admin/bots'),
    refetchOnWindowFocus: true,
    retry: 2,
  });

  useEffect(() => {
    if (bots.length === 0) return;
    const exists = bots.some((b) => String(b.id) === currentBotId);
    if (!currentBotId || !exists) {
      const next = new URLSearchParams(searchParams);
      next.set('bot_id', String(bots[0].id));
      if (currentBotId) { next.delete('ticket_id'); next.delete('category_id'); }
      setSearchParams(next, { replace: true });
    }
  }, [bots, currentBotId, searchParams, setSearchParams]);

  const handleBotChange = (botId: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('bot_id', botId);
    next.delete('ticket_id');
    next.delete('category_id');
    next.delete('page');
    if (/^\/admin\/products\/\d+\/accounts\/?$/.test(location.pathname)) {
      navigate('/admin/products?bot_id=' + botId);
      return;
    }
    setSearchParams(next);
  };

  const handleQuickSearch = (e: FormEvent) => {
    e.preventDefault();
    const q = quickSearch.trim();
    if (!q) return;
    const params = new URLSearchParams({ search: q });
    if (currentBotId) params.set('bot_id', currentBotId);
    const base = '?' + params;
    if (/^NT/i.test(q)) {
      navigate(`/admin/orders${base}`);
    } else {
      navigate(`/admin/products${base}`);
    }
    setQuickSearch('');
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
      forceLogout('manual');
    } catch {
      setLogoutError(true);
    }
  };

  const botQuery = currentBotId ? `?bot_id=${currentBotId}` : '';
  const onDashboard = Boolean(matchPath('/admin/dashboard', location.pathname));

  const SidebarContent = (
    <div className="flex h-full flex-col">
      {/* Brand Header inside Sidebar */}
      <div className="flex h-16 items-center justify-between px-4">
        <Link
          to={`/admin/dashboard${botQuery}`}
          onClick={() => setMobileOpen(false)}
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
          aria-label="Đóng menu"
          className="rounded-lg p-1 text-[#64706c] lg:hidden"
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>

      <nav aria-label="Điều hướng chính" className="thin-scroll flex-1 space-y-1 overflow-y-auto px-3 py-3">
        <Button
          asChild
          variant="ghost"
          className={cn(navRow, onDashboard ? [navCurrent, navHighlight] : navIdle)}
        >
          <Link
            to={`/admin/dashboard${botQuery}`}
            aria-current={onDashboard ? 'page' : undefined}
            onClick={() => setMobileOpen(false)}
          >
            <AdminNavIcon name="overview" current={onDashboard} />
            Tổng quan
          </Link>
        </Button>
        {navGroups.map(({ label, icon, items, dividerBefore }) => {
          const expanded = openGroups.includes(label);
          const current = currentGroup === label;
          return (
            <div key={label} className={cn(dividerBefore && 'mt-3 border-t border-border pt-3 dark:border-white/10')}>
              <Button
                type="button"
                variant="ghost"
                aria-expanded={expanded}
                onClick={() => setOpenGroups(groups =>
                  groups.includes(label) ? groups.filter(group => group !== label) : [...groups, label]
                )}
                className={cn(navRow, navIdle, current && navCurrent, current && !expanded && navHighlight)}
              >
                <AdminNavIcon name={icon} current={current} />
                {label}
                <ChevronDown className={cn('ml-auto size-3.5 opacity-65 motion-safe:transition-transform', !expanded && '-rotate-90')} />
              </Button>
              {expanded && (
                <ul className="my-1 ml-[21px] space-y-0.5 border-l border-border pl-2 dark:border-white/10">
                  {items.map((item) => {
                    const active = isNavItemActive(item.to);
                    return (
                      <li key={item.to}>
                        <Button
                          asChild
                          variant="ghost"
                          size="toolbar"
                          className={cn(
                            'h-9 w-full justify-start px-3 transition-colors lg:h-8',
                            active
                              ? [navCurrent, navHighlight, 'relative font-semibold before:absolute before:-left-2.5 before:h-4 before:w-[3px] before:rounded-full before:bg-primary-500 dark:before:bg-primary-400']
                              : [navIdle, 'text-muted-foreground'],
                          )}
                        >
                          <Link
                            to={`${item.to}${botQuery}`}
                            aria-current={active ? 'page' : undefined}
                            onClick={() => setMobileOpen(false)}
                          >
                            {item.label}
                          </Link>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      {logoutError && <p role="alert" className="px-3 text-xs text-destructive">Chưa đăng xuất được. Vui lòng thử lại.</p>}
      {/* Account Footer */}
      <div className="border-t border-neutral-200 p-3 dark:border-white/[0.07]">
        <div className="flex items-center justify-between rounded-xl bg-white/80 px-2.5 py-2 dark:bg-white/[0.04]">
          <Link
            to={`/admin/account/profile${botQuery}`}
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2 min-w-0 flex-1 group"
          >
            <div className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-lg bg-[#1c2220] text-xs font-bold uppercase text-white dark:bg-primary-500">
              {(admin?.fullName || admin?.username || 'A').slice(0, 1)}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#1c2220] group-hover:text-primary-700 dark:text-white dark:group-hover:text-primary-300 transition-colors">
                {admin?.fullName || admin?.username || 'admin'}
              </div>
              <div className="text-[10.5px] text-[#64706c] dark:text-slate-400">
                {admin?.isSuperAdmin ? 'Quản trị viên' : 'Nhân sự vận hành'}
              </div>
            </div>
          </Link>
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
    <div className="animate-app-shell-in flex min-h-screen bg-neutral-50 text-[#1c2220] dark:bg-[#0b0f0e] dark:text-slate-100">
      {/* Subtle Top Progress Hairline during background / reload fetch */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px] overflow-hidden transition-opacity duration-300 ${
          isFetching > 0 ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="animate-top-progress h-full w-1/2 rounded-full bg-primary-500/80" />
      </div>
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
          <aside className="relative z-10 w-64 bg-white shadow-2xl dark:bg-[#121816]">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Floating White Workspace Sheet */}
      <div className="flex min-w-0 flex-1 flex-col lg:p-2.5 lg:pl-0">
        <div className="flex min-h-[calc(100vh-1.25rem)] flex-1 flex-col overflow-hidden has-[[data-bot-editor]]:overflow-clip bg-white lg:rounded-3xl lg:border lg:border-neutral-200 lg:shadow-[0_2px_16px_rgba(28,34,32,0.04)] dark:bg-[#0f1412] dark:lg:border-white/[0.08]">
          {/* Compact Workspace Topbar */}
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-neutral-200 bg-white/90 px-4 backdrop-blur-md sm:px-6 dark:border-white/[0.07] dark:bg-[#0f1412]/90">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <button
                onClick={() => setMobileOpen(true)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-white text-[#64706c] lg:hidden dark:border-white/10 dark:bg-white/[0.04]"
                aria-label="Mở menu"
              >
                <Menu className="h-4 w-4" />
              </button>

              <form
                onSubmit={handleQuickSearch}
                className="flex min-w-0 w-full max-w-sm items-center rounded-xl border border-neutral-200 bg-white px-3 py-1.5 transition focus-within:border-primary-500 dark:border-white/10 dark:bg-white/[0.04]"
              >
                <Search className="h-3.5 w-3.5 shrink-0 text-[#8b9490]" />
                <input
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  placeholder="Tìm mã đơn NT..., sản phẩm..."
                  className="min-w-0 w-full bg-transparent px-2 text-xs text-[#1c2220] placeholder:text-[#96a09c] focus:outline-none dark:text-white"
                />
                <kbd className="hidden sm:inline rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-mono text-[10px] text-[#64706c] dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-400">
                  ⌘K
                </kbd>
              </form>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <BotSwitcher
                bots={bots}
                currentBotId={currentBotId}
                onSelect={handleBotChange}
                manageHref={`/admin/bots${botQuery}`}
              />
              <BrowserTicketNotices key={`notices-${currentBotId}`} botId={currentBotId} adminId={String(admin?.id ?? '')} />
              <NotificationBell key={`bell-${currentBotId}`} botId={currentBotId} />

              <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
                <DialogTrigger asChild>
                  <Button variant="ghost" size="icon-lg" className="rounded-xl text-muted-foreground" title="Cài đặt hệ thống" aria-label="Cài đặt hệ thống">
                    <Settings aria-hidden="true" />
                  </Button>
                </DialogTrigger>
                <DialogContent aria-describedby={undefined} className="flex h-[88dvh] w-[calc(100%-1.25rem)] max-w-none flex-col gap-0 rounded-2xl p-0 sm:h-[84dvh] sm:max-h-[53rem] sm:w-[80vw] sm:max-w-[98rem]">
                  <DialogTitle className="shrink-0 border-b border-border px-5 py-4 pr-12 sm:px-8 sm:py-5">Cài đặt hệ thống</DialogTitle>
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-2xl">
                    <SettingsContent onNavigate={() => setSettingsOpen(false)} />
                  </div>
                </DialogContent>
              </Dialog>
            </div>
          </header>

          <main className="w-full flex-1 p-5 sm:p-6">
            <div key={JSON.stringify([location.pathname, currentBotId, searchParams.get('search')])} className="animate-page-enter">
              {children}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
