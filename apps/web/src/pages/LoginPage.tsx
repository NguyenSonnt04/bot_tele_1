import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Moon,
  ShieldCheck,
  Sun,
  Zap,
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
    <div className="hero-mesh relative flex min-h-screen flex-col text-[#1c2220] dark:text-white">
      <div className="subtle-dots pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />

      {/* Top Navigation */}
      <header className="relative z-10 mx-auto flex h-18 w-full max-w-6xl items-center justify-between px-5 sm:px-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-500 text-white shadow-xs">
            <Layers className="h-4.5 w-4.5" />
          </div>
          <div>
            <span className="block text-[15px] font-bold tracking-tight text-[#1c2220] dark:text-white">
              Nexora Admin
            </span>
            <span className="block text-[10px] font-medium uppercase tracking-[0.14em] text-[#64706c] dark:text-slate-400">
              Telegram Commerce Console
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Đổi giao diện sáng/tối"
          className="inline-flex h-9 items-center gap-2 rounded-xl border border-[#e3e1db] bg-white/80 px-3 text-xs font-medium text-[#64706c] backdrop-blur transition hover:text-[#1c2220] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 cursor-pointer"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5" /> Sáng
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5" /> Tối
            </>
          )}
        </button>
      </header>

      {/* Main Reversed Layout: Login Card on Left, Editorial Bento Showcase on Right */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center px-5 py-8 sm:px-8">
        <div className="grid w-full grid-cols-1 items-center gap-10 lg:grid-cols-12">
          {/* Left: Clean Login Card */}
          <section className="mx-auto w-full max-w-[430px] lg:col-span-5 lg:mx-0">
            <div className="rounded-3xl border border-[#e7e5e0] bg-white/95 p-7 shadow-dashboard backdrop-blur-xl dark:border-white/10 dark:bg-[#121816]/95 sm:p-8">
              <div className="mb-6">
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-primary-50 px-2.5 py-1 text-[11px] font-semibold text-primary-600 dark:bg-primary-500/15 dark:text-primary-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Khu vực quản trị
                </span>
                <h1 className="mt-3 text-2xl font-bold tracking-[-0.02em] text-[#1c2220] dark:text-white">
                  Đăng nhập hệ thống
                </h1>
                <p className="mt-1 text-sm text-[#64706c] dark:text-slate-400">
                  Quản lý đa bot bán hàng, kho tài khoản 1-1 và bảo hành tập trung.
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
                    className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-300"
                  >
                    Tài khoản
                  </label>
                  <input
                    id="username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    required
                    className="h-11 w-full rounded-xl border border-[#e3e1db] bg-[#faf9f6] px-3.5 text-sm text-[#1c2220] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="password"
                    className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-300"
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
                      className="h-11 w-full rounded-xl border border-[#e3e1db] bg-[#faf9f6] pl-3.5 pr-10 text-sm text-[#1c2220] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label="Hiện/ẩn mật khẩu"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#64706c] hover:text-[#1c2220] dark:hover:text-white cursor-pointer"
                    >
                      {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary-500 text-sm font-semibold text-white shadow-[0_10px_24px_-10px_rgba(15,118,110,0.7)] transition hover:bg-primary-600 disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Đang xác thực...' : 'Vào trang quản trị'}
                  {!loading && <ArrowRight className="h-4 w-4" />}
                </button>
              </form>

              <div className="mt-6 flex items-center justify-between border-t border-[#efede8] pt-4 text-xs text-[#64706c] dark:border-white/[0.07] dark:text-slate-500">
                <span>Local dev</span>
                <span className="font-mono font-medium text-[#1c2220] dark:text-slate-300">
                  admin / Admin@123456
                </span>
              </div>
            </div>
          </section>

          {/* Right: Editorial Headline + 2x2 Operational Bento Grid */}
          <section className="hidden lg:col-span-7 lg:block space-y-7">
            <div>
              <h2 className="font-display text-[54px] font-medium leading-[1.08] tracking-[-0.025em] text-[#1c2220] dark:text-white">
                Điều phối kho số{' '}
                <em className="italic font-normal text-primary-500 dark:text-primary-400">
                  chính xác
                </em>
                <br />
                cho mọi bot Telegram.
              </h2>
              <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-[#64706c] dark:text-slate-400">
                Thiết kế cho shop bán tài khoản số quy mô lớn: giữ kho nguyên tử chống bán trùng,
                lọc trùng hàng chục nghìn dòng trong tích tắc và đổi bảo hành 1-1 không lệch tồn.
              </p>
            </div>

            {/* Distinct Bento Showcase Tiles */}
            <div className="grid grid-cols-2 gap-4">
              <div className="rounded-2xl border border-[#e7e5e0] bg-white/85 p-4.5 backdrop-blur dark:border-white/10 dark:bg-[#121816]/85">
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-300">
                    <KeyRound className="h-4.5 w-4.5" />
                  </div>
                  <span className="rounded-md bg-primary-50 px-2 py-0.5 text-[11px] font-semibold text-primary-600 dark:bg-primary-500/15 dark:text-primary-300">
                    AES-256-GCM
                  </span>
                </div>
                <div className="mt-3 text-sm font-semibold text-[#1c2220] dark:text-white">
                  Kho tài khoản 4 trạng thái
                </div>
                <div className="mt-2 flex gap-1.5 text-[11px] font-medium">
                  <span className="rounded-md bg-primary-50 px-2 py-0.5 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                    Còn lại
                  </span>
                  <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                    Đang giữ
                  </span>
                  <span className="rounded-md bg-[#f2f1ec] px-2 py-0.5 text-[#64706c] dark:bg-white/[0.06] dark:text-slate-300">
                    Đã bán
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-[#e7e5e0] bg-white/85 p-4.5 backdrop-blur dark:border-white/10 dark:bg-[#121816]/85">
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                    <Zap className="h-4.5 w-4.5" />
                  </div>
                  <span className="text-[11px] font-semibold text-[#64706c] dark:text-slate-400">
                    SKIP LOCKED
                  </span>
                </div>
                <div className="mt-3 text-sm font-semibold text-[#1c2220] dark:text-white">
                  Chống bán trùng tuyệt đối
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#64706c] dark:text-slate-400">
                  Khóa dòng nguyên tử khi khách chốt đơn, tự nhả kho sau 10 phút quá hạn.
                </p>
              </div>

              <div className="col-span-2 flex items-center justify-between gap-4 rounded-2xl border border-[#e7e5e0] bg-white/85 px-5 py-4 backdrop-blur dark:border-white/10 dark:bg-[#121816]/85">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1c2220] text-white dark:bg-primary-500">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#1c2220] dark:text-white">
                      Kiến trúc đa bot độc lập theo bot_id
                    </div>
                    <div className="text-xs text-[#64706c] dark:text-slate-400">
                      Chuyển đổi shop tức thì, báo hàng về hàng đợi chống giới hạn Telegram.
                    </div>
                  </div>
                </div>
                <span className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-primary-50 px-3 py-1 text-xs font-semibold text-primary-600 dark:bg-primary-500/15 dark:text-primary-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary-500" />
                  Sẵn sàng
                </span>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
