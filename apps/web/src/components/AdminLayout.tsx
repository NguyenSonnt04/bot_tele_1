import { ReactNode, useEffect } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bot,
  FolderTree,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Package,
  ShoppingCart,
  Users,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';

export interface BotItem {
  id: number;
  name: string;
  username: string | null;
  isActive: boolean;
}

const navItems = [
  { label: 'Dashboard', to: '/admin/dashboard', icon: LayoutDashboard },
  { label: 'Bots & Giao diện', to: '/admin/bots', icon: Bot },
  { label: 'Danh mục', to: '/admin/categories', icon: FolderTree },
  { label: 'Sản phẩm', to: '/admin/products', icon: Package },
  { label: 'Đơn hàng', to: '/admin/orders', icon: ShoppingCart },
  { label: 'Người dùng', to: '/admin/users', icon: Users },
  { label: 'Báo lỗi & Bảo hành', to: '/admin/tickets', icon: LifeBuoy },
];

export function AdminLayout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentBotId = searchParams.get('bot_id') ?? '';

  const { data: bots = [] } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotItem[]>('/admin/bots'),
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

  const handleLogout = () => {
    setAuthToken(null);
    navigate('/login');
  };

  const botQuery = currentBotId ? `?bot_id=${currentBotId}` : '';

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <aside className="w-64 bg-slate-900 text-slate-100 flex flex-col shrink-0">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-800">
          <div className="w-8 h-8 rounded-lg bg-indigo-500 flex items-center justify-center font-bold text-white">
            B
          </div>
          <div>
            <div className="font-semibold text-sm leading-tight">
              Bot Telegram Admin
            </div>
            <div className="text-[11px] text-slate-400">
              P0 · Đa Bot & Kho 1-1
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={`${item.to}${botQuery}`}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800">
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Đăng xuất
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Bot đang xem:
            </span>
            <select
              value={currentBotId}
              onChange={(e) => handleBotChange(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {bots.length === 0 ? (
                <option value="">Chưa có Bot</option>
              ) : (
                bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    #{b.id} · {b.name}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="text-xs text-slate-500">
            Múi giờ: Asia/Ho_Chi_Minh · Thanh toán: Chế độ Dev/Thủ công
          </div>
        </header>

        <main className="flex-1 p-6 overflow-auto">{children}</main>
      </div>
    </div>
  );
}
