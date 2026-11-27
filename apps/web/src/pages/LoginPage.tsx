import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff, Moon, Sun } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { useTheme } from '../lib/theme';

const SAMPLE_ROWS = [
  {
    code: 'NT1F4A',
    name: 'ChatGPT Business Offer Gmail',
    qty: '×1',
    amount: '45,000đ',
    status: 'Đã giao',
    done: true,
  },
  {
    code: 'NT1F49',
    name: 'Claude Pro Private 1 Tháng',
    qty: '×2',
    amount: '240,000đ',
    status: 'Đã giao',
    done: true,
  },
  {
    code: 'NT1F48',
    name: 'Tool Reg Trial GPT (∞)',
    qty: '×1',
    amount: '1,000,000đ',
    status: 'Giữ kho',
    done: false,
  },
  {
    code: 'NT1F47',
    name: 'ChatGPT Plus Shared BH2D',
    qty: '×3',
    amount: '135,000đ',
    status: 'Đã giao',
    done: true,
  },
];

export function LoginPage() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('Admin@123456');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(res.accessToken);
      navigate('/admin/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen grid-cols-1 bg-white text-[#191f1d] lg:grid-cols-12 dark:bg-[#0c100f] dark:text-slate-100">
      {/* Left: Focused, borderless Auth Column */}
      <div className="flex flex-col justify-between px-6 py-7 sm:px-12 lg:col-span-5 lg:border-r lg:border-[#e8e6e0] dark:lg:border-white/[0.08]">
        {/* Brand */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#0f766e] text-xs font-bold text-white">
              N
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.02em]">
              Nexora
            </span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Đổi giao diện sáng/tối"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#6b7571] transition hover:bg-[#f4f3ee] hover:text-[#191f1d] dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Center Form */}
        <div className="mx-auto my-12 w-full max-w-[340px]">
          <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-[#191f1d] dark:text-white">
            Đăng nhập
          </h1>
          <p className="mt-1.5 text-sm text-[#6b7571] dark:text-slate-400">
            Nhập tài khoản quản trị để vào hệ thống bán hàng.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-[13px] text-red-700 dark:border-red-400/20 dark:bg-red-500/10 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="username"
                className="mb-1.5 block text-[13px] font-medium text-[#2d3532] dark:text-slate-300"
              >
                Tài khoản
              </label>
              <input
                id="username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="h-10 w-full rounded-lg border border-[#d8d6cf] bg-white px-3 text-sm text-[#191f1d] transition placeholder:text-[#9ca39f] focus:border-[#0f766e] focus:outline-none dark:border-white/15 dark:bg-[#131917] dark:text-white dark:focus:border-[#3eb8a0]"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="mb-1.5 block text-[13px] font-medium text-[#2d3532] dark:text-slate-300"
              >
                Mật khẩu
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPass ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="h-10 w-full rounded-lg border border-[#d8d6cf] bg-white pl-3 pr-9 text-sm text-[#191f1d] transition placeholder:text-[#9ca39f] focus:border-[#0f766e] focus:outline-none dark:border-white/15 dark:bg-[#131917] dark:text-white dark:focus:border-[#3eb8a0]"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label="Hiện/ẩn mật khẩu"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#7b8581] hover:text-[#191f1d] dark:hover:text-white cursor-pointer"
                >
                  {showPass ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-1 h-10 w-full rounded-lg bg-[#191f1d] text-sm font-medium text-white transition hover:bg-[#0f766e] disabled:opacity-50 dark:bg-[#0f766e] dark:hover:bg-[#138c82] cursor-pointer"
            >
              {loading ? 'Đang đăng nhập...' : 'Tiếp tục'}
            </button>
          </form>

          <p className="mt-6 text-xs text-[#8a938f] dark:text-slate-500">
            Mặc định local:{' '}
            <code className="font-mono text-[#2d3532] dark:text-slate-300">
              admin
            </code>{' '}
            /{' '}
            <code className="font-mono text-[#2d3532] dark:text-slate-300">
              Admin@123456
            </code>
          </p>
        </div>

        {/* Quiet Footer */}
        <div className="flex items-center justify-between text-xs text-[#8a938f] dark:text-slate-500">
          <span>© 2026 Nexora</span>
          <span>Múi giờ UTC+7</span>
        </div>
      </div>

      {/* Right: Warm Editorial Surface + Cropped Realistic Product Peek */}
      <div className="relative hidden overflow-hidden bg-[#f2f0e9] lg:col-span-7 lg:flex lg:flex-col lg:justify-between lg:pt-14 lg:pl-14 dark:bg-[#111715]">
        {/* Headline */}
        <div className="max-w-lg pr-10">
          <h2 className="font-display text-[44px] font-medium leading-[1.12] tracking-[-0.02em] text-[#191f1d] dark:text-slate-50">
            Bán hàng tự động trên Telegram,{' '}
            <em className="italic font-normal text-[#0f766e] dark:text-[#4fc5b1]">
              gọn gàng
            </em>{' '}
            từ kho đến đơn.
          </h2>
          <p className="mt-4 text-[15px] leading-relaxed text-[#5c6662] dark:text-slate-400">
            Quản lý nhiều bot trên một bảng điều khiển duy nhất — theo dõi tồn kho
            theo thời gian thực, xử lý đơn và bảo hành ngay khi phát sinh.
          </p>
        </div>

        {/* Cropped Real Workspace Frame (anchored bottom-right like Stripe / Linear) */}
        <div className="mt-10 translate-x-6 translate-y-2 rounded-tl-2xl border-l border-t border-[#dfddd6] bg-white shadow-[0_20px_60px_-20px_rgba(25,31,29,0.12)] dark:border-white/10 dark:bg-[#0c100f]">
          {/* Window top bar */}
          <div className="flex items-center justify-between border-b border-[#eceae4] px-5 py-3.5 dark:border-white/[0.07]">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#191f1d] dark:text-white">
              <span className="h-2 w-2 rounded-full bg-[#0f766e]" />
              Nexora Hub Store
              <span className="font-normal text-[#8a938f]">/ Tổng quan</span>
            </div>
            <span className="text-[11px] font-medium text-[#6b7571] dark:text-slate-400">
              Hôm nay · 28/11/2026
            </span>
          </div>

          {/* Mini metrics strip */}
          <div className="grid grid-cols-3 divide-x divide-[#eceae4] border-b border-[#eceae4] dark:divide-white/[0.07] dark:border-white/[0.07]">
            <div className="px-5 py-4">
              <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                Doanh thu ngày
              </div>
              <div className="mt-1 text-lg font-semibold tracking-tight text-[#191f1d] dark:text-white">
                1,420,000đ
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                Tài khoản còn lại
              </div>
              <div className="mt-1 text-lg font-semibold tracking-tight text-[#0f766e] dark:text-[#4fc5b1]">
                384
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                Đơn đã giao
              </div>
              <div className="mt-1 text-lg font-semibold tracking-tight text-[#191f1d] dark:text-white">
                32
              </div>
            </div>
          </div>

          {/* Realistic order list preview */}
          <div className="px-5 py-4">
            <div className="mb-3 text-xs font-semibold text-[#6b7571] dark:text-slate-400">
              Giao dịch mới nhất
            </div>
            <div className="divide-y divide-[#f2f1ec] dark:divide-white/[0.06]">
              {SAMPLE_ROWS.map((row) => (
                <div
                  key={row.code}
                  className="flex items-center justify-between gap-4 py-2.5 text-[13px]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono text-xs text-[#8a938f]">
                      {row.code}
                    </span>
                    <span className="truncate font-medium text-[#191f1d] dark:text-slate-200">
                      {row.name}
                    </span>
                    <span className="text-xs text-[#8a938f]">{row.qty}</span>
                  </div>
                  <div className="flex items-center gap-4 shrink-0 pr-6">
                    <span className="font-semibold text-[#191f1d] dark:text-white">
                      {row.amount}
                    </span>
                    <span
                      className={`inline-block w-16 text-right text-xs font-medium ${
                        row.done
                          ? 'text-[#0f766e] dark:text-[#4fc5b1]'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {row.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
