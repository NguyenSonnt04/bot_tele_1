import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Moon,
  Sun,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { useTheme } from '../lib/theme';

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
    <div className="hero-mesh flex min-h-screen flex-col text-[#252b31] dark:text-white">
      {/* Minimal top nav matching partner.roboticvn.com */}
      <header className="mx-auto flex h-18 w-full max-w-6xl items-center justify-between px-5 sm:px-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-500 text-white shadow-xs">
            <span className="flex gap-[3px]">
              <span className="h-3 w-[3px] rounded-full bg-white" />
              <span className="h-3 w-[3px] rounded-full bg-white" />
            </span>
          </div>
          <span className="text-[15px] font-semibold tracking-tight text-[#252b31] dark:text-white">
            TeleShop Partner
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="rounded-full border border-[#e6e6e6] bg-white/80 px-3 py-1 text-xs font-medium text-[#6d7878] backdrop-blur dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
            VI / EN
          </span>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Đổi giao diện sáng/tối"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#e6e6e6] bg-white/80 text-[#6d7878] transition hover:text-[#252b31] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Main Editorial Split Hero + Login Card */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-5 py-8 sm:px-8">
        <div className="grid w-full grid-cols-1 items-center gap-12 lg:grid-cols-12">
          {/* Left editorial headline + floating Telegram preview */}
          <section className="hidden lg:col-span-7 lg:block space-y-8">
            <h1 className="font-display text-[68px] leading-[1.02] tracking-[-0.03em] text-[#252b31] dark:text-white">
              Bot bán hàng
              <br />
              <em className="italic font-normal">tự động</em> từ
              <br />
              kho tổng
            </h1>

            <p className="max-w-md text-[15px] leading-relaxed text-[#6d7878] dark:text-slate-400">
              Dán token bot, tổ chức danh mục và nạp kho tài khoản 1-1.
              Giữ kho chống bán trùng, giao hàng 24/7 và bảo hành đổi mới gọn trong một màn hình.
            </p>

            {/* Floating mini Telegram preview card inspired by partner.roboticvn.com */}
            <div className="max-w-sm rounded-2xl border border-[#e6e6e6] bg-white/95 p-4 shadow-dashboard backdrop-blur dark:border-white/10 dark:bg-[#12161f]/95">
              <div className="mb-3 flex items-center gap-2.5 border-b border-[#f0f0f0] pb-2.5 dark:border-white/[0.06]">
                <span className="h-6 w-6 rounded-full bg-primary-100 dark:bg-primary-500/20" />
                <div className="h-2.5 w-24 rounded-full bg-[#eef0f2] dark:bg-white/10" />
                <span className="ml-auto rounded-full bg-[#e8f7ef] px-2 py-0.5 text-[10px] font-semibold text-[#24945f] dark:bg-emerald-500/15 dark:text-emerald-400">
                  Đang chạy
                </span>
              </div>
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-end">
                  <span className="rounded-full bg-primary-500 px-3.5 py-1.5 font-medium text-white">
                    /start
                  </span>
                </div>
                <div className="max-w-[85%] rounded-2xl border border-[#eceef0] bg-[#fafafa] px-3 py-2 text-[#252b31] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200">
                  Chào bạn, mời chọn sản phẩm.
                </div>
                <div className="flex items-start gap-2 rounded-2xl border border-[#eceef0] bg-white px-3 py-2 text-[#252b31] shadow-2xs dark:border-white/10 dark:bg-[#171c28] dark:text-slate-200">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#24945f]" />
                  <span>Đơn đã giao. Tài khoản của bạn sẵn sàng trong mục Đơn của tôi.</span>
                </div>
              </div>
            </div>
          </section>

          {/* Right Clean White Login Card */}
          <section className="mx-auto w-full max-w-[420px] lg:col-span-5">
            <div className="rounded-3xl border border-[#e6e6e6] bg-white p-7 shadow-dashboard dark:border-white/10 dark:bg-[#12161f] sm:p-8">
              <div className="mb-6">
                <h2 className="text-2xl font-semibold tracking-[-0.025em] text-[#252b31] dark:text-white">
                  Đăng nhập
                </h2>
                <p className="mt-1.5 text-sm text-[#6d7878] dark:text-slate-400">
                  Truy cập không gian quản trị đa bot & kho tài khoản.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-400/20 dark:bg-red-500/10 dark:text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="username"
                    className="mb-1.5 block text-xs font-medium text-[#252b31] dark:text-slate-300"
                  >
                    Tài khoản quản trị
                  </label>
                  <input
                    id="username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    required
                    className="h-11 w-full rounded-xl border border-[#e6e6e6] bg-[#fafafa] px-3.5 text-sm text-[#252b31] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="password"
                    className="mb-1.5 block text-xs font-medium text-[#252b31] dark:text-slate-300"
                  >
                    Mật khẩu
                  </label>
                  <div className="relative">
                    <input
                      id="password"
                      type={showPass ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      className="h-11 w-full rounded-xl border border-[#e6e6e6] bg-[#fafafa] pl-3.5 pr-10 text-sm text-[#252b31] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label="Hiện/ẩn mật khẩu"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#6d7878] hover:text-[#252b31] dark:hover:text-white cursor-pointer"
                    >
                      {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 h-11 w-full rounded-full bg-[#252b31] text-sm font-medium text-white transition hover:bg-[#171c20] disabled:opacity-50 dark:bg-primary-500 dark:hover:bg-primary-600 cursor-pointer"
                >
                  {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
                </button>
              </form>

              <p className="mt-6 text-center text-xs text-[#6d7878] dark:text-slate-500">
                Mặc định local dev: <span className="font-mono text-[#252b31] dark:text-slate-300">admin / Admin@123456</span>
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
