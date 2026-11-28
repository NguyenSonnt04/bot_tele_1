import { FormEvent, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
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
  {
    code: 'NT1F46',
    name: 'Key Gia hạn 90 Ngày BHF',
    qty: '×1',
    amount: '190,000đ',
    status: 'Đã giao',
    done: true,
  },
];

const SAMPLE_STOCK_ROWS = [
  { id: '#8421', cred: 'buyer01***@gmail.com:******', status: 'Còn lại', order: '—', tone: 'teal' },
  { id: '#8420', cred: 'buyer02***@gmail.com:******', status: 'Còn lại', order: '—', tone: 'teal' },
  { id: '#8419', cred: 'team_pro***@mail.com:******', status: 'Đang giữ', order: 'NT1F48', tone: 'amber' },
  { id: '#8418', cred: 'client88***@gmail.com:******', status: 'Đã bán', order: 'NT1F4A', tone: 'muted' },
  { id: '#8417', cred: 'client87***@gmail.com:******', status: 'Đã bán', order: 'NT1F49', tone: 'muted' },
];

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

type PreviewTab = 'overview' | 'stock' | 'bot';

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const sessionExpired = searchParams.get('expired') === '1';
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<'login' | 'rent'>('login');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('overview');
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
      qc.clear();
      setAuthToken(res.accessToken);
      navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen grid-cols-1 bg-white text-[#191f1d] lg:grid-cols-12 dark:bg-[#0c100f] dark:text-slate-100">
      {/* Left Column: Preserved exact Login + Bảng giá thuê bot */}
      <div className="flex flex-col justify-between px-6 py-6 sm:px-10 lg:col-span-5 lg:border-r lg:border-[#e6e4de] dark:lg:border-white/[0.08]">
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
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#6b7571] transition hover:bg-[#f4f3ee] hover:text-[#191f1d] dark:text-slate-400 dark:hover:bg-white/[0.06] dark:hover:text-white cursor-pointer"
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
          <div className="inline-flex rounded-lg border border-[#e4e2dc] bg-[#f7f6f2] p-0.5 text-xs font-medium dark:border-white/10 dark:bg-white/[0.04]">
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
                  className="h-10 w-full rounded-lg bg-[#191f1d] text-sm font-medium text-white transition hover:bg-[#0f766e] disabled:opacity-50 dark:bg-[#0f766e] dark:hover:bg-[#138c82] cursor-pointer"
                >
                  {loading ? 'Đang đăng nhập...' : 'Tiếp tục'}
                </button>
              </form>

              {/* Rental Summary Strip */}
              <div className="border-t border-[#eceae4] pt-5 dark:border-white/[0.08]">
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
                      className="rounded-lg border border-[#e6e4de] bg-[#faf9f6] p-3 text-left transition hover:border-[#0f766e]/50 dark:border-white/10 dark:bg-[#131917] cursor-pointer"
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
                    className="rounded-xl border border-[#e4e2dc] bg-[#faf9f6] p-4 dark:border-white/10 dark:bg-[#131917]"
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

              <button
                type="button"
                onClick={() => setMode('login')}
                className="h-10 w-full rounded-lg bg-[#0f766e] text-sm font-medium text-white transition hover:bg-[#0c625b] cursor-pointer"
              >
                Quay lại đăng nhập
              </button>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#f0eee9] pt-4 text-xs text-[#8a938f] dark:border-white/[0.06] dark:text-slate-500">
          <span>© 2026 {BRAND_NAME}</span>
          <span>Không thu phí giao dịch · Hỗ trợ 24/7</span>
        </div>
      </div>

      {/* Right Column: Management Focus Only (no "thuê bot" wording) */}
      <div className="hidden overflow-hidden bg-[#f2f0e9] lg:col-span-7 lg:flex lg:flex-col lg:gap-6 lg:pt-10 lg:pl-12 dark:bg-[#111715]">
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
        <div className="mr-10 grid grid-cols-3 gap-5 border-y border-[#dfddd6] py-4 dark:border-white/[0.08]">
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

        {/* Interactive Workspace Preview Frame */}
        <div className="mt-auto flex flex-1 flex-col overflow-hidden rounded-tl-2xl border-l border-t border-[#dcdad2] bg-white shadow-[0_20px_50px_-20px_rgba(25,31,29,0.14)] dark:border-white/10 dark:bg-[#0c100f]">
          <div className="flex items-center justify-between border-b border-[#eceae4] bg-[#faf9f6] px-5 py-2.5 dark:border-white/[0.07] dark:bg-[#121816]">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#191f1d] dark:text-white">
              <span className="h-2 w-2 rounded-full bg-[#0f766e]" />
              Shop Của Bạn
            </div>

            <div className="flex items-center gap-1 pr-3 text-[11px] font-medium">
              {(
                [
                  { id: 'overview', label: 'Tổng quan' },
                  { id: 'stock', label: 'Kho tài khoản' },
                  { id: 'bot', label: 'Menu Bot' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPreviewTab(tab.id)}
                  className={`rounded-md px-2.5 py-1 transition cursor-pointer ${
                    previewTab === tab.id
                      ? 'bg-[#0f766e] text-white'
                      : 'text-[#6b7571] hover:bg-[#eceae4] dark:text-slate-400 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid flex-1 grid-cols-12">
            <div className="col-span-3 border-r border-[#eceae4] bg-[#faf9f6]/70 p-3 text-xs dark:border-white/[0.07] dark:bg-[#101513]">
              <div className="space-y-1">
                {[
                  { label: 'Tổng quan', active: previewTab === 'overview', tab: 'overview' as PreviewTab },
                  { label: 'Danh mục', active: false, tab: 'overview' as PreviewTab },
                  { label: 'Kho tài khoản', active: previewTab === 'stock', tab: 'stock' as PreviewTab },
                  { label: 'Đơn hàng', active: false, tab: 'overview' as PreviewTab },
                  { label: 'Menu Telegram', active: previewTab === 'bot', tab: 'bot' as PreviewTab },
                  { label: 'Bảo hành 1-1', active: false, tab: 'overview' as PreviewTab },
                ].map((nav) => (
                  <button
                    key={nav.label}
                    type="button"
                    onClick={() => setPreviewTab(nav.tab)}
                    className={`block w-full rounded-md px-2.5 py-1.5 text-left transition cursor-pointer ${
                      nav.active
                        ? 'bg-[#0f766e]/10 font-semibold text-[#0f766e] dark:bg-[#0f766e]/20 dark:text-[#4fc5b1]'
                        : 'text-[#6b7571] hover:text-[#191f1d] dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    {nav.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="col-span-9 flex flex-col">
              {previewTab === 'overview' && (
                <>
                  <div className="grid grid-cols-3 divide-x divide-[#eceae4] border-b border-[#eceae4] dark:divide-white/[0.07] dark:border-white/[0.07]">
                    <div className="px-4 py-3">
                      <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                        Doanh thu ngày
                      </div>
                      <div className="mt-0.5 text-base font-semibold text-[#191f1d] dark:text-white">
                        1,420,000đ
                      </div>
                      <svg viewBox="0 0 110 22" className="mt-1 h-4 w-24">
                        <path
                          d="M 2 18 C 18 17, 26 10, 42 12 C 58 14, 68 6, 84 8 C 94 9, 100 4, 108 3"
                          fill="none"
                          stroke="#0f766e"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        />
                      </svg>
                    </div>
                    <div className="px-4 py-3">
                      <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                        Tồn kho sẵn bán
                      </div>
                      <div className="mt-0.5 text-base font-semibold text-[#0f766e] dark:text-[#4fc5b1]">
                        384 acc
                      </div>
                      <div className="mt-1 text-[11px] text-[#8a938f]">
                        12 sản phẩm đang bật
                      </div>
                    </div>
                    <div className="px-4 py-3">
                      <div className="text-[11px] text-[#6b7571] dark:text-slate-400">
                        Đơn hoàn tất
                      </div>
                      <div className="mt-0.5 text-base font-semibold text-[#191f1d] dark:text-white">
                        32 đơn
                      </div>
                      <div className="mt-1 text-[11px] text-[#8a938f]">
                        Giao tự động 100%
                      </div>
                    </div>
                  </div>

                  <div className="px-4 py-3">
                    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8a938f]">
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
                </>
              )}

              {previewTab === 'stock' && (
                <>
                  <div className="grid grid-cols-4 divide-x divide-[#eceae4] border-b border-[#eceae4] text-center dark:divide-white/[0.07] dark:border-white/[0.07]">
                    {[
                      { label: 'Còn lại', val: '142', cls: 'text-[#0f766e] dark:text-[#4fc5b1]' },
                      { label: 'Đang giữ', val: '3', cls: 'text-amber-600' },
                      { label: 'Đã bán', val: '418', cls: 'text-[#191f1d] dark:text-white' },
                      { label: 'Tổng cộng', val: '563', cls: 'text-[#6b7571] dark:text-slate-300' },
                    ].map((c) => (
                      <div key={c.label} className="py-3">
                        <div className="text-[10.5px] text-[#8a938f]">{c.label}</div>
                        <div className={`mt-0.5 text-base font-bold ${c.cls}`}>{c.val}</div>
                      </div>
                    ))}
                  </div>
                  <div className="px-4 py-3">
                    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8a938f]">
                      Danh sách kho tài khoản (che mật khẩu mặc định)
                    </div>
                    <div className="divide-y divide-[#f2f1ec] dark:divide-white/[0.06]">
                      {SAMPLE_STOCK_ROWS.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between py-2 text-xs pr-5"
                        >
                          <div className="flex items-center gap-3">
                            <span className="font-mono text-[11px] text-[#8a938f]">{r.id}</span>
                            <span className="font-mono text-[#191f1d] dark:text-slate-200">{r.cred}</span>
                          </div>
                          <div className="flex items-center gap-4">
                            <span className="font-mono text-[11px] text-[#8a938f]">{r.order}</span>
                            <span
                              className={`text-[11px] font-medium ${
                                r.tone === 'teal'
                                  ? 'text-[#0f766e] dark:text-[#4fc5b1]'
                                  : r.tone === 'amber'
                                    ? 'text-amber-600'
                                    : 'text-[#6b7571]'
                              }`}
                            >
                              {r.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {previewTab === 'bot' && (
                <div className="flex flex-1 items-center justify-center bg-[#f6f7f4] p-5 dark:bg-[#0f1513]">
                  <div className="w-full max-w-sm space-y-2">
                    <div className="rounded-xl rounded-tl-xs border border-[#e5e3dd] bg-white p-3.5 text-xs leading-relaxed text-[#191f1d] shadow-2xs dark:border-white/10 dark:bg-[#17201d] dark:text-slate-100">
                      🛒 Chào mừng đến với <strong>Shop Của Bạn</strong>. Vui lòng chọn danh mục
                      hoặc sản phẩm nổi bật bên dưới:
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-center text-[11px] font-medium text-white">
                      <div className="rounded-lg bg-[#24322e] py-2">🤖 Tài khoản AI</div>
                      <div className="rounded-lg bg-[#24322e] py-2">🛠️ Công cụ số</div>
                      <div className="col-span-2 rounded-lg bg-[#24322e] py-2">
                        ⭐ Tài khoản AI Pro 1 Tháng · 45,000đ (Còn 142)
                      </div>
                      <div className="col-span-2 rounded-lg bg-[#24322e] py-2">
                        ⭐ Key Phần mềm Tự động · 590,000đ (Còn ∞)
                      </div>
                      <div className="rounded-lg bg-[#24322e] py-2">📦 Đơn của tôi</div>
                      <div className="rounded-lg bg-[#24322e] py-2">🛠 Bảo hành</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
