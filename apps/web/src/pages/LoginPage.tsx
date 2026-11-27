import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Check, Eye, EyeOff, Moon, Sun } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { useTheme } from '../lib/theme';

const BRAND_NAME = import.meta.env.VITE_BRAND_NAME || 'BotDesk';

const SAMPLE_ROWS = [
  {
    code: 'NT1F4A',
    name: 'Tài khoản AI Pro 1 Tháng',
    qty: '×1',
    amount: '45,000đ',
    status: 'Đã giao',
    done: true,
  },
  {
    code: 'NT1F49',
    name: 'Gói Team Workspace 30N',
    qty: '×2',
    amount: '240,000đ',
    status: 'Đã giao',
    done: true,
  },
  {
    code: 'NT1F48',
    name: 'Key Phần mềm Tự động (∞)',
    qty: '×1',
    amount: '590,000đ',
    status: 'Giữ kho',
    done: false,
  },
  {
    code: 'NT1F47',
    name: 'Tài khoản Mail Offer BH2D',
    qty: '×3',
    amount: '135,000đ',
    status: 'Đã giao',
    done: true,
  },
];

const RENTAL_STEPS = [
  {
    num: '01',
    title: 'Tạo bot riêng',
    desc: 'Lấy token từ @BotFather và gắn trực tiếp vào trang quản trị.',
  },
  {
    num: '02',
    title: 'Nạp kho & định giá',
    desc: 'Tổ chức danh mục, giá bán VND và kho tài khoản theo từng gói.',
  },
  {
    num: '03',
    title: 'Giao tự động 24/7',
    desc: 'Khách đặt mua trên Telegram, giữ kho, trả hàng và bảo hành tức thì.',
  },
];

const RENTAL_PLANS = [
  {
    name: 'Gói Cơ bản',
    price: '199,000đ/tháng',
    detail: '1 Bot riêng · Không giới hạn sản phẩm & đơn hàng',
  },
  {
    name: 'Gói Mở rộng',
    price: '499,000đ/tháng',
    detail: 'Tới 5 Bot · Phân quyền nhân viên & báo hàng về tự động',
  },
];

export function LoginPage() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<'login' | 'rent'>('login');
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
      {/* Left: Focused Auth & Rental Inquiry Column */}
      <div className="flex flex-col justify-between px-6 py-7 sm:px-12 lg:col-span-5 lg:border-r lg:border-[#e8e6e0] dark:lg:border-white/[0.08]">
        {/* Brand bar */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#0f766e] text-xs font-bold text-white">
              {BRAND_NAME.slice(0, 1)}
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.02em]">
              {BRAND_NAME}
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

        {/* Center Switchable Auth / Rent Panel */}
        <div className="mx-auto my-10 w-full max-w-[360px]">
          {/* Clean segmented switcher */}
          <div className="mb-7 inline-flex rounded-lg border border-[#e4e2dc] bg-[#f7f6f2] p-0.5 text-xs font-medium dark:border-white/10 dark:bg-white/[0.04]">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`rounded-md px-3.5 py-1.5 transition cursor-pointer ${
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
              className={`rounded-md px-3.5 py-1.5 transition cursor-pointer ${
                mode === 'rent'
                  ? 'bg-white text-[#191f1d] shadow-2xs dark:bg-[#19221f] dark:text-white'
                  : 'text-[#6b7571] hover:text-[#191f1d] dark:text-slate-400'
              }`}
            >
              Thuê bot bán hàng
            </button>
          </div>

          {mode === 'login' ? (
            <>
              <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-[#191f1d] dark:text-white">
                Đăng nhập quản trị
              </h1>
              <p className="mt-1.5 text-sm text-[#6b7571] dark:text-slate-400">
                Truy cập bảng điều khiển shop và kho tài khoản của bạn.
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

              <div className="mt-6 flex items-center justify-between border-t border-[#efede8] pt-4 text-xs text-[#6b7571] dark:border-white/[0.07] dark:text-slate-400">
                <span>Chưa có shop riêng?</span>
                <button
                  type="button"
                  onClick={() => setMode('rent')}
                  className="font-semibold text-[#0f766e] hover:underline dark:text-[#4fc5b1] cursor-pointer"
                >
                  Xem gói thuê bot →
                </button>
              </div>
            </>
          ) : (
            <>
              <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-[#191f1d] dark:text-white">
                Thuê bot riêng cho shop
              </h1>
              <p className="mt-1.5 text-sm text-[#6b7571] dark:text-slate-400">
                Dùng tên bot, thương hiệu và tệp khách của riêng bạn. Khởi tạo trong vài phút.
              </p>

              <div className="mt-5 space-y-3">
                {RENTAL_PLANS.map((plan) => (
                  <div
                    key={plan.name}
                    className="rounded-xl border border-[#e4e2dc] bg-[#faf9f6] p-4 dark:border-white/10 dark:bg-[#131917]"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[#191f1d] dark:text-white">
                        {plan.name}
                      </span>
                      <span className="text-sm font-bold text-[#0f766e] dark:text-[#4fc5b1]">
                        {plan.price}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#6b7571] dark:text-slate-400">
                      {plan.detail}
                    </p>
                  </div>
                ))}
              </div>

              <ul className="mt-4 space-y-1.5 text-xs text-[#525c58] dark:text-slate-300">
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-[#0f766e]" />
                  Tách biệt hoàn toàn dữ liệu khách, kho tài khoản và đơn hàng
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-[#0f766e]" />
                  Tuỳ chỉnh lời chào, menu nút bấm và mẫu tin trả hàng
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-[#0f766e]" />
                  Không thu hoa hồng trên doanh thu đơn bán
                </li>
              </ul>

              <button
                type="button"
                onClick={() => setMode('login')}
                className="mt-5 h-10 w-full rounded-lg bg-[#0f766e] text-sm font-medium text-white transition hover:bg-[#0c625b] cursor-pointer"
              >
                Đã có tài khoản? Đăng nhập ngay
              </button>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between text-xs text-[#8a938f] dark:text-slate-500">
          <span>© 2026 {BRAND_NAME}</span>
          <span>Hệ thống cho thuê Bot Telegram</span>
        </div>
      </div>

      {/* Right: Filled, Balanced Editorial Showcase + Rich Workspace Frame */}
      <div className="relative hidden overflow-hidden bg-[#f2f0e9] lg:col-span-7 lg:flex lg:flex-col lg:justify-between lg:pt-12 lg:pl-12 dark:bg-[#111715]">
        {/* Top Editorial Copy + 3-Step Self-Serve Rental Strip */}
        <div className="pr-10 space-y-6">
          <div className="max-w-xl">
            <h2 className="font-display text-[42px] font-medium leading-[1.12] tracking-[-0.02em] text-[#191f1d] dark:text-slate-50">
              Thuê bot bán hàng Telegram,{' '}
              <em className="italic font-normal text-[#0f766e] dark:text-[#4fc5b1]">
                chủ động
              </em>{' '}
              từ kho đến đơn.
            </h2>
            <p className="mt-3 text-[14.5px] leading-relaxed text-[#5c6662] dark:text-slate-400">
              Cung cấp hệ thống quản trị trọn gói cho chủ shop kinh doanh tài khoản số, key bản quyền
              và công cụ số — gắn bot riêng của bạn và mở bán ngay không cần lập trình.
            </p>
          </div>

          {/* 3-step horizontal rail fills middle space purposefully */}
          <div className="grid grid-cols-3 gap-5 border-t border-[#dfddd6] pt-5 dark:border-white/[0.08]">
            {RENTAL_STEPS.map((s) => (
              <div key={s.num}>
                <div className="font-mono text-[11px] font-semibold text-[#0f766e] dark:text-[#4fc5b1]">
                  {s.num}
                </div>
                <div className="mt-1 text-[13px] font-semibold text-[#191f1d] dark:text-white">
                  {s.title}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#6b7571] dark:text-slate-400">
                  {s.desc}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Rich Cropped Workspace Window (with mini sidebar + trend + orders) */}
        <div className="mt-8 translate-x-4 translate-y-1 overflow-hidden rounded-tl-2xl border-l border-t border-[#dfddd6] bg-white shadow-[0_24px_60px_-20px_rgba(25,31,29,0.14)] dark:border-white/10 dark:bg-[#0c100f]">
          {/* Window chrome */}
          <div className="flex items-center justify-between border-b border-[#eceae4] bg-[#faf9f6] px-5 py-3 dark:border-white/[0.07] dark:bg-[#121816]">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#191f1d] dark:text-white">
              <span className="h-2 w-2 rounded-full bg-[#0f766e]" />
              Shop Của Bạn
              <span className="font-normal text-[#8a938f]">/ Tổng quan</span>
            </div>
            <div className="flex items-center gap-3 pr-4 text-[11px] text-[#6b7571] dark:text-slate-400">
              <span>Bot đang chạy</span>
              <span>·</span>
              <span>28/11/2026</span>
            </div>
          </div>

          <div className="grid grid-cols-12">
            {/* Mini Sidebar inside preview */}
            <div className="col-span-3 border-r border-[#eceae4] bg-[#faf9f6]/60 p-3.5 text-xs dark:border-white/[0.07] dark:bg-[#101513]">
              <div className="space-y-1">
                {[
                  { label: 'Tổng quan', active: true },
                  { label: 'Danh mục', active: false },
                  { label: 'Sản phẩm & Kho', active: false },
                  { label: 'Đơn hàng', active: false },
                  { label: 'Khách hàng', active: false },
                  { label: 'Bảo hành', active: false },
                ].map((nav) => (
                  <div
                    key={nav.label}
                    className={`rounded-md px-2.5 py-1.5 ${
                      nav.active
                        ? 'bg-[#0f766e]/10 font-semibold text-[#0f766e] dark:bg-[#0f766e]/20 dark:text-[#4fc5b1]'
                        : 'text-[#6b7571] dark:text-slate-400'
                    }`}
                  >
                    {nav.label}
                  </div>
                ))}
              </div>
            </div>

            {/* Main preview area */}
            <div className="col-span-9">
              {/* Metrics + Sparkline */}
              <div className="grid grid-cols-3 divide-x divide-[#eceae4] border-b border-[#eceae4] dark:divide-white/[0.07] dark:border-white/[0.07]">
                <div className="px-4 py-3.5">
                  <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                    Doanh thu ngày
                  </div>
                  <div className="mt-1 text-base font-semibold tracking-tight text-[#191f1d] dark:text-white">
                    1,420,000đ
                  </div>
                  <svg viewBox="0 0 110 24" className="mt-1.5 h-5 w-24">
                    <path
                      d="M 2 20 C 18 19, 24 12, 40 14 C 56 16, 66 7, 82 9 C 94 10, 100 4, 108 3"
                      fill="none"
                      stroke="#0f766e"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
                <div className="px-4 py-3.5">
                  <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                    Tồn kho sẵn bán
                  </div>
                  <div className="mt-1 text-base font-semibold tracking-tight text-[#0f766e] dark:text-[#4fc5b1]">
                    384 acc
                  </div>
                  <div className="mt-1.5 text-[11px] text-[#8a938f]">
                    12 sản phẩm đang bật
                  </div>
                </div>
                <div className="px-4 py-3.5">
                  <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                    Đơn hoàn tất
                  </div>
                  <div className="mt-1 text-base font-semibold tracking-tight text-[#191f1d] dark:text-white">
                    32 đơn
                  </div>
                  <div className="mt-1.5 text-[11px] text-[#8a938f]">
                    Giao tự động 100%
                  </div>
                </div>
              </div>

              {/* Orders preview */}
              <div className="px-4 py-3.5">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#8a938f]">
                  Đơn phát sinh gần đây
                </div>
                <div className="divide-y divide-[#f2f1ec] dark:divide-white/[0.06]">
                  {SAMPLE_ROWS.map((row) => (
                    <div
                      key={row.code}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono text-[11px] text-[#8a938f]">
                          {row.code}
                        </span>
                        <span className="truncate font-medium text-[#191f1d] dark:text-slate-200">
                          {row.name}
                        </span>
                        <span className="text-[11px] text-[#8a938f]">{row.qty}</span>
                      </div>
                      <div className="flex items-center gap-3.5 shrink-0 pr-5">
                        <span className="font-semibold text-[#191f1d] dark:text-white">
                          {row.amount}
                        </span>
                        <span
                          className={`inline-block w-14 text-right text-[11px] font-medium ${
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
      </div>
    </div>
  );
}
