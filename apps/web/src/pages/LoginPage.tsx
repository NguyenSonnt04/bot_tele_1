import { Button } from '../components/ui/button';
import { FormEvent, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, Eye, EyeOff, Moon, Sun } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { clearQuerySessionCache } from '../lib/queryCache';
import { useTheme } from '../lib/theme';

const BRAND_NAME = import.meta.env.VITE_BRAND_NAME || 'BotDesk';

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Kết nối bot Telegram',
    desc: 'Gắn token từ @BotFather, cấu hình lời chào /start, menu nút bấm và mẫu tin giao hàng.',
  },
  {
    num: '02',
    title: 'Tổ chức danh mục & kho',
    desc: 'Phân loại danh mục 2 cấp, đặt giá VND, ghim sản phẩm nổi bật ★ và nạp hàng loạt user:pass.',
  },
  {
    num: '03',
    title: 'Vận hành & bảo hành 24/7',
    desc: 'Theo dõi đơn hàng, giữ kho chống bán trùng, trả tài khoản tự động và xử lý bảo hành 1-1.',
  },
];

const CAPABILITIES = [
  {
    title: 'Kho 1-1 & Kho vô hạn (∞)',
    detail: 'Nạp lô hàng nghìn dòng lọc trùng tức thì, tự khoá giữ kho 10 phút khi khách tạo đơn.',
  },
  {
    title: 'Báo hàng về tự động',
    detail: 'Khách bấm đăng ký chờ khi hết hàng, hệ thống tự xếp hàng đợi gửi tin khi bạn nạp thêm kho.',
  },
  {
    title: 'Bảo hành đổi mới 1-1',
    detail: 'Nhận yêu cầu lỗi trực tiếp trong bot, cách ly dòng lỗi và cấp dòng sạch mới chỉ bằng 1 bấm.',
  },
  {
    title: 'Độc lập dữ liệu đa bot',
    detail: 'Toàn bộ tệp khách, kho tài khoản và doanh thu tách biệt hoàn toàn theo từng bot quản lý.',
  },
];

const RENTAL_PLANS = [
  {
    name: 'Gói Cơ bản',
    price: '199,000đ',
    period: '/tháng',
    detail: '1 Bot riêng · Không giới hạn sản phẩm, kho & đơn hàng',
  },
  {
    name: 'Gói Mở rộng',
    price: '499,000đ',
    period: '/tháng',
    detail: 'Tới 5 Bot · Phân quyền nhân viên & báo hàng về tự động',
  },
];

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const sessionExpired = searchParams.get('expired') === '1';
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<'login' | 'rent'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      clearQuerySessionCache();
      qc.clear();
      setAuthToken(res.accessToken);
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen grid-cols-1 bg-white text-[#191f1d] lg:grid-cols-12 dark:bg-[#0c100f] dark:text-slate-100">
      {/* Left Column: Preserved exact Login + Bảng giá thuê bot */}
      <div className="flex flex-col justify-between px-6 py-6 sm:px-10 lg:col-span-5 lg:border-r lg:border-neutral-200 dark:lg:border-white/[0.08]">
        {/* Brand Top Bar */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#0f766e] text-xs font-bold text-white">
              {BRAND_NAME.slice(0, 1)}
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.02em]">
              {BRAND_NAME}
            </span>
            <span className="hidden sm:inline text-xs text-[#8a938f]">
              · Cho thuê Bot bán hàng
            </span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Đổi giao diện sáng/tối"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#6b7571] transition hover:bg-neutral-100 hover:text-[#191f1d] dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Center Main Block */}
        <div className="mx-auto my-8 w-full max-w-[390px] space-y-6">
          {/* Segmented Mode Switcher */}
          <div className="inline-flex rounded-lg border border-neutral-200 bg-neutral-50 p-0.5 text-xs font-medium dark:border-white/10 dark:bg-white/[0.04]">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`rounded-md px-4 py-1.5 transition cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-[#191f1d] shadow-2xs dark:bg-[#19221f] dark:text-white'
                  : 'text-[#6b7571] hover:text-[#191f1d] dark:text-slate-400'
              }`}
            >
              Đăng nhập
            </button>
            <button
              type="button"
              onClick={() => setMode('rent')}
              className={`rounded-md px-4 py-1.5 transition cursor-pointer ${
                mode === 'rent'
                  ? 'bg-white text-[#191f1d] shadow-2xs dark:bg-[#19221f] dark:text-white'
                  : 'text-[#6b7571] hover:text-[#191f1d] dark:text-slate-400'
              }`}
            >
              Bảng giá thuê bot
            </button>
          </div>

          {mode === 'login' ? (
            <>
              <div>
                <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-[#191f1d] dark:text-white">
                  Đăng nhập quản trị
                </h1>
                <p className="mt-1.5 text-sm text-[#6b7571] dark:text-slate-400">
                  Quản lý danh mục, kho tài khoản, đơn hàng và bảo hành cho các bot của bạn.
                </p>
              </div>

              {sessionExpired && !error && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-800 dark:border-amber-400/20 dark:bg-amber-500/10 dark:text-amber-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.</span>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-[13px] text-red-700 dark:border-red-400/20 dark:bg-red-500/10 dark:text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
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
                    className="h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-[#191f1d] transition placeholder:text-[#9ca39f] focus:border-[#0f766e] focus:outline-none dark:border-white/15 dark:bg-[#131917] dark:text-white dark:focus:border-[#3eb8a0]"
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
                      className="h-10 w-full rounded-lg border border-neutral-300 bg-white pl-3 pr-9 text-sm text-[#191f1d] transition placeholder:text-[#9ca39f] focus:border-[#0f766e] focus:outline-none dark:border-white/15 dark:bg-[#131917] dark:text-white dark:focus:border-[#3eb8a0]"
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

                <Button size="toolbar" variant="toolbarPrimary" className="w-full"
                  type="submit"
                  disabled={loading}
                >
                  {loading ? 'Đang đăng nhập...' : 'Tiếp tục'}
                </Button>
              </form>

              {/* Rental Summary Strip */}
              <div className="border-t border-neutral-200 pt-5 dark:border-white/[0.08]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#191f1d] dark:text-white">
                    Chưa có hệ thống bán hàng riêng?
                  </span>
                  <button
                    type="button"
                    onClick={() => setMode('rent')}
                    className="font-semibold text-[#0f766e] hover:underline dark:text-[#4fc5b1] cursor-pointer"
                  >
                    Chi tiết gói thuê →
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  {RENTAL_PLANS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => setMode('rent')}
                      className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-left transition hover:border-[#0f766e]/50 dark:border-white/10 dark:bg-[#131917] cursor-pointer"
                    >
                      <div className="text-[11px] font-medium text-[#6b7571] dark:text-slate-400">
                        {p.name}
                      </div>
                      <div className="mt-0.5 text-sm font-bold text-[#191f1d] dark:text-white">
                        {p.price}
                        <span className="text-[11px] font-normal text-[#8a938f]">
                          {p.period}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-[#191f1d] dark:text-white">
                  Thuê bot riêng cho shop
                </h1>
                <p className="mt-1.5 text-sm text-[#6b7571] dark:text-slate-400">
                  Vận hành hoàn toàn dưới tên bot và thương hiệu của bạn, không chia % doanh thu.
                </p>
              </div>

              <div className="space-y-3">
                {RENTAL_PLANS.map((plan) => (
                  <div
                    key={plan.name}
                    className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-white/10 dark:bg-[#131917]"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[#191f1d] dark:text-white">
                        {plan.name}
                      </span>
                      <span className="text-base font-bold text-[#0f766e] dark:text-[#4fc5b1]">
                        {plan.price}
                        <span className="text-xs font-normal text-[#8a938f]">
                          {plan.period}
                        </span>
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#6b7571] dark:text-slate-400">
                      {plan.detail}
                    </p>
                  </div>
                ))}
              </div>

              <ul className="space-y-2 text-xs text-[#525c58] dark:text-slate-300">
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#0f766e]" />
                  Cấp tài khoản quản trị riêng, tách biệt 100% dữ liệu kho & khách
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#0f766e]" />
                  Tùy biến lời chào /start, menu nút bấm và mẫu tin giao hàng
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#0f766e]" />
                  Hỗ trợ cài đặt ban đầu và chuyển đổi dữ liệu sản phẩm miễn phí
                </li>
              </ul>

              <Button size="toolbar" variant="toolbarPrimary" className="w-full"
                type="button"
                onClick={() => setMode('login')}
              >
                Quay lại đăng nhập
              </Button>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-neutral-100 pt-4 text-xs text-[#8a938f] dark:border-white/[0.06] dark:text-slate-500">
          <span>© 2026 {BRAND_NAME}</span>
          <span>Không thu phí giao dịch · Hỗ trợ 24/7</span>
        </div>
      </div>

      {/* Right Column: Management Focus Only (no "thuê bot" wording) */}
      <div className="hidden overflow-hidden bg-white lg:col-span-7 lg:flex lg:flex-col lg:justify-center lg:gap-8 lg:py-10 lg:pl-12 dark:bg-[#111715]">
        {/* Header Copy */}
        <div className="pr-10">
          <h2 className="font-display text-[40px] font-medium leading-[1.12] tracking-[-0.02em] text-[#191f1d] dark:text-slate-50">
            Quản lý bot bán hàng Telegram,{' '}
            <em className="italic font-normal text-[#0f766e] dark:text-[#4fc5b1]">
              chủ động
            </em>{' '}
            từ kho đến đơn.
          </h2>
          <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-[#5c6662] dark:text-slate-400">
            Hệ thống quản trị tập trung cho kinh doanh tài khoản số, key bản quyền và công cụ số —
            kết nối bot, nạp kho và kiểm soát toàn bộ luồng giao hàng 24/7 trên một màn hình.
          </p>
        </div>

        {/* 3-Step Management Workflow */}
        <div className="mr-10 grid grid-cols-3 gap-5 border-y border-neutral-200 py-4 dark:border-white/[0.08]">
          {WORKFLOW_STEPS.map((s) => (
            <div key={s.num}>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] font-semibold text-[#0f766e] dark:text-[#4fc5b1]">
                  {s.num}
                </span>
                <span className="text-[13px] font-semibold text-[#191f1d] dark:text-white">
                  {s.title}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#646e6a] dark:text-slate-400">
                {s.desc}
              </p>
            </div>
          ))}
        </div>

        {/* 4 Core Management Capabilities */}
        <div className="mr-10 grid grid-cols-2 gap-x-8 gap-y-3.5">
          {CAPABILITIES.map((cap) => (
            <div key={cap.title}>
              <div className="text-[13px] font-semibold text-[#191f1d] dark:text-white">
                {cap.title}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-[#646e6a] dark:text-slate-400">
                {cap.detail}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
