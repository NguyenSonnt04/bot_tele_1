import { Button } from '../components/ui/button';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  History,
  Layers,
  Loader2,
  ShieldCheck,
  Tag,
  Wallet,
  X,
} from 'lucide-react';
import {
  BILLING_CYCLE_LABELS,
  BillingCycle,
  formatVnd,
  getPlanCyclePricing,
  PLAN_LABELS,
  PlanCode,
  PlanEntitlements,
  SubscriptionPlanMeta,
} from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  Modal,
  Toast,
  ToastState,
  ToggleSwitch,
} from '../components/ui';

interface SubscriptionResponse {
  current: {
    planCode: PlanCode;
    planName: string;
    billingCycle: BillingCycle;
    durationDays: number;
    priceVnd: number;
    status: 'ACTIVE' | 'EXPIRED';
    startedAt: string;
    expiresAt: string | null;
    autoRenew: boolean;
    limits: {
      maxBots: number;
      maxProducts: number;
      maxStaff: number;
      maxOrdersPerMonth: number;
    };
    entitlements: PlanEntitlements;
  };
  usage: {
    botsCount: number;
    productsCount: number;
    staffCount: number;
    ordersThisMonth: number;
  };
  plans: SubscriptionPlanMeta[];
  history: {
    id: number;
    action: string;
    metadataRedacted: {
      fromPlan?: string;
      toPlan?: string;
      billingCycle?: string;
      durationDays?: number;
      originalPriceVnd?: number;
      couponCode?: string | null;
      couponDiscountVnd?: number;
      paymentMethod?: SubscriptionPaymentMethod;
      priceVnd?: number;
      autoRenew?: boolean;
    } | null;
    createdAt: string;
  }[];
}

type SubscriptionPaymentMethod = 'VIETQR' | 'USDT_BINANCE' | 'WALLET_BALANCE';

const PAYMENT_METHOD_LABELS: Record<SubscriptionPaymentMethod, string> = {
  VIETQR: 'Chuyển khoản VietQR',
  USDT_BINANCE: 'USDT (Binance / TRC20)',
  WALLET_BALANCE: 'Ví tài khoản VND',
};

const USDT_VND_RATE = 25500;

function PaymentMethodBrandIcon({
  method,
}: {
  method: SubscriptionPaymentMethod;
}) {
  if (method === 'VIETQR') {
    return (
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-neutral-200 bg-white p-1.5 shadow-2xs dark:border-white/15 dark:bg-white">
        <img
          src="/logos/vietqr-mark.svg"
          alt="VietQR"
          className="h-6 w-6 object-contain"
        />
      </span>
    );
  }

  if (method === 'USDT_BINANCE') {
    return (
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#181A20] p-1.5 shadow-2xs ring-1 ring-[#F3BA2F]/35">
        <img
          src="/logos/binance.svg"
          alt="Binance"
          className="h-6 w-6 object-contain"
        />
      </span>
    );
  }

  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0f766e] to-[#0d9488] text-white shadow-2xs">
      <Wallet className="h-5 w-5" />
    </span>
  );
}

const DEMO_TRC20_ADDRESS = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';

function emvField(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildVietQrPayload(params: {
  bankBin: string;
  accountNumber: string;
  amountVnd: number;
  memo: string;
}): string {
  const beneficiary =
    emvField('00', params.bankBin) + emvField('01', params.accountNumber);
  const merchantInfo =
    emvField('00', 'A000000727') +
    emvField('01', beneficiary) +
    emvField('02', 'QRIBFTTA');

  const body =
    emvField('00', '01') +
    emvField('01', '12') +
    emvField('38', merchantInfo) +
    emvField('53', '704') +
    emvField('54', String(Math.max(0, Math.trunc(params.amountVnd)))) +
    emvField('58', 'VN') +
    emvField('62', emvField('08', params.memo)) +
    '6304';

  return body + crc16CcittFalse(body);
}

function RealPaymentQrCode({
  payload,
  method,
  filename,
}: {
  payload: string;
  method: SubscriptionPaymentMethod;
  filename: string;
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'H',
      margin: 2,
      width: 400,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [payload]);

  const handleDownload = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="flex flex-col items-center">
      <div className="relative flex h-[204px] w-[204px] items-center justify-center rounded-xl border border-neutral-200 bg-white p-2 shadow-2xs">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={
              method === 'USDT_BINANCE'
                ? 'Mã QR thanh toán USDT TRC20'
                : 'Mã QR chuyển khoản VietQR'
            }
            className="h-full w-full object-contain [image-rendering:pixelated]"
          />
        ) : (
          <div className="skeleton-shimmer h-full w-full rounded-lg" />
        )}

        {/* Compact Center Brand Mark (safe within QR High Error Correction) */}
        <div
          className={`absolute flex h-9 w-9 items-center justify-center rounded-lg border-2 border-white shadow-xs ${
            method === 'USDT_BINANCE' ? 'bg-[#181A20] p-1.5' : 'bg-white p-1'
          }`}
        >
          <img
            src={
              method === 'USDT_BINANCE'
                ? '/logos/binance.svg'
                : '/logos/vietqr-mark.svg'
            }
            alt={method === 'USDT_BINANCE' ? 'Binance' : 'VietQR'}
            className="h-full w-full object-contain"
          />
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-3 text-[11px] text-[#64706c] dark:text-slate-400">
        <span>
          {method === 'USDT_BINANCE'
            ? 'Quét bằng Binance hoặc ví TRC20'
            : 'Quét bằng app Ngân hàng bất kỳ'}
        </span>
        <span className="text-[#d6d4cd] dark:text-white/15">|</span>
        <button
          type="button"
          onClick={handleDownload}
          disabled={!dataUrl}
          className="inline-flex items-center gap-1 font-medium text-[#1c2220] transition hover:text-primary-700 disabled:opacity-40 dark:text-slate-200 dark:hover:text-primary-300 cursor-pointer"
        >
          <Download className="h-3 w-3" />
          Tải QR
        </button>
      </div>
    </div>
  );
}

interface AppliedCouponState {
  code: string;
  description: string | null;
  discountType: 'PERCENT' | 'FIXED_VND';
  discountValue: number;
  originalVnd: number;
  discountVnd: number;
  finalVnd: number;
}

const DISPLAY_ORDER: PlanCode[] = ['LITE', 'BASIC', 'PREMIUM'];

interface ClaudeCardCopy {
  displayName: string;
  subtitle: string;
  ctaLabel: string;
  hasSubNote?: boolean;
}

const CLAUDE_CARD_COPY: Record<PlanCode, ClaudeCardCopy> = {
  LITE: {
    displayName: 'Lite',
    subtitle: 'Phù hợp cho nhu cầu cơ bản, ít tùy biến hoặc muốn trải nghiệm',
    ctaLabel: 'Chọn gói Lite',
  },
  BASIC: {
    displayName: 'Basic',
    subtitle: 'Đầy đủ các tính năng để bắt đầu kinh doanh',
    ctaLabel: 'Đăng ký gói Basic',
    hasSubNote: true,
  },
  PREMIUM: {
    displayName: 'Premium',
    subtitle: 'Gói nâng cao, ưu tiên hỗ trợ và phát triển tính năng mới',
    ctaLabel: 'Đăng ký gói Premium',
    hasSubNote: true,
  },
};

const PLAN_ICON_SRC: Record<PlanCode, string> = {
  LITE: '/logos/plan-lite.svg',
  BASIC: '/logos/plan-basic.svg',
  PREMIUM: '/logos/plan-premium.svg',
};

function PlanLineArt({ code }: { code: PlanCode }) {
  return (
    <img
      src={PLAN_ICON_SRC[code]}
      alt={`Biểu tượng gói ${code}`}
      className="h-10.5 w-10.5 shrink-0 select-none rounded-[11px] object-contain shadow-[0_4px_14px_-6px_rgba(16,24,20,0.22)]"
      draggable={false}
    />
  );
}

export function AccountSubscriptionPage() {
  const qc = useQueryClient();
  const [periodMode, setPeriodMode] = useState<'MONTHLY_GROUP' | 'YEARLY'>(
    'MONTHLY_GROUP',
  );
  const [monthlySubCycle, setMonthlySubCycle] = useState<'MONTHLY' | 'QUARTERLY'>(
    'MONTHLY',
  );
  const [confirmSelection, setConfirmSelection] = useState<{
    plan: SubscriptionPlanMeta;
    cycle: BillingCycle;
  } | null>(null);
  const [modalStep, setModalStep] = useState<'summary' | 'payment' | 'qr'>(
    'summary',
  );
  const [paymentMethod, setPaymentMethod] =
    useState<SubscriptionPaymentMethod>('VIETQR');
  const [paymentRefCode, setPaymentRefCode] = useState('');
  const [qrSecondsLeft, setQrSecondsLeft] = useState(900);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [modalAutoRenew, setModalAutoRenew] = useState(true);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCouponState | null>(
    null,
  );
  const [couponError, setCouponError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    if (!confirmSelection || modalStep !== 'qr') return;
    const timer = setInterval(() => {
      setQrSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [confirmSelection, modalStep]);

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (msg: string, tone: ToastState['tone'] = 'success') => {
    setToast({ id: Date.now(), msg, tone });
  };

  const { data, isLoading } = useQuery({
    queryKey: ['account-subscription'],
    queryFn: () => apiFetch<SubscriptionResponse>('/admin/account/subscription'),
  });

  const validateCouponMutation = useMutation({
    mutationFn: (payload: {
      code: string;
      planCode: PlanCode;
      billingCycle: BillingCycle;
    }) =>
      apiFetch<{
        valid: boolean;
        coupon: {
          code: string;
          description: string | null;
          discountType: 'PERCENT' | 'FIXED_VND';
          discountValue: number;
        };
        originalVnd: number;
        discountVnd: number;
        finalVnd: number;
      }>('/admin/account/subscription/validate-coupon', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setCouponError(null);
      setCouponInput(res.coupon.code);
      setAppliedCoupon({
        code: res.coupon.code,
        description: res.coupon.description,
        discountType: res.coupon.discountType,
        discountValue: res.coupon.discountValue,
        originalVnd: res.originalVnd,
        discountVnd: res.discountVnd,
        finalVnd: res.finalVnd,
      });
    },
    onError: (err) => {
      setAppliedCoupon(null);
      setCouponError(
        err instanceof Error ? err.message : 'Mã giảm giá không hợp lệ',
      );
    },
  });

  const handleApplyCoupon = (codeOverride?: string) => {
    if (!confirmSelection) return;
    const raw = (codeOverride ?? couponInput).trim().toUpperCase();
    if (!raw) {
      setCouponError('Vui lòng nhập mã giảm giá');
      return;
    }
    setCouponError(null);
    validateCouponMutation.mutate({
      code: raw,
      planCode: confirmSelection.plan.code,
      billingCycle: confirmSelection.cycle,
    });
  };

  const handleSelectModalCycle = (
    plan: SubscriptionPlanMeta,
    nextCycle: BillingCycle,
  ) => {
    setConfirmSelection({ plan, cycle: nextCycle });
    if (appliedCoupon) {
      validateCouponMutation.mutate({
        code: appliedCoupon.code,
        planCode: plan.code,
        billingCycle: nextCycle,
      });
    } else {
      setCouponError(null);
    }
  };

  useEffect(() => {
    if (!data?.current) return;
    if (data.current.billingCycle === 'YEARLY') {
      setPeriodMode('YEARLY');
    } else if (data.current.billingCycle === 'QUARTERLY') {
      setPeriodMode('MONTHLY_GROUP');
      setMonthlySubCycle('QUARTERLY');
    } else {
      setPeriodMode('MONTHLY_GROUP');
      setMonthlySubCycle('MONTHLY');
    }
  }, [data?.current.billingCycle]);

  const orderedPlans = useMemo(() => {
    if (!data?.plans) return [];
    const byCode = new Map(data.plans.map((p) => [p.code, p]));
    return DISPLAY_ORDER.map((code) => byCode.get(code)).filter(
      (p): p is SubscriptionPlanMeta => Boolean(p),
    );
  }, [data?.plans]);

  const updateMutation = useMutation({
    mutationFn: (payload: {
      planCode?: PlanCode;
      billingCycle?: BillingCycle;
      autoRenew?: boolean;
      couponCode?: string;
      paymentMethod?: SubscriptionPaymentMethod;
    }) =>
      apiFetch<SubscriptionResponse>('/admin/account/subscription', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated, vars) => {
      qc.setQueryData(['account-subscription'], updated);
      qc.invalidateQueries({ queryKey: ['auth-me'] });
      qc.invalidateQueries({ queryKey: ['account-profile'] });
      qc.invalidateQueries({ queryKey: ['account-activity'] });
      qc.invalidateQueries({ queryKey: ['subscription-coupons'] });
      setConfirmSelection(null);
      setModalStep('summary');
      setCouponInput('');
      setAppliedCoupon(null);
      setCouponError(null);
      if (vars.planCode) {
        const cycleText =
          BILLING_CYCLE_LABELS[vars.billingCycle ?? 'MONTHLY'] ??
          '1 tháng (30 ngày)';
        const couponSuffix = vars.couponCode
          ? ` (áp dụng mã ${vars.couponCode})`
          : '';
        showToast(
          `Đã chuyển sang gói ${PLAN_LABELS[vars.planCode] ?? vars.planCode} · chu kỳ ${cycleText}${couponSuffix}.`,
          'success',
        );
      }
    },
    onError: (err) => {
      showToast(
        err instanceof Error ? err.message : 'Không thể cập nhật gói đăng ký',
        'error',
      );
    },
  });

  const current = data?.current;
  const usage = data?.usage;

  const selectedPricing = confirmSelection
    ? getPlanCyclePricing(confirmSelection.plan, confirmSelection.cycle)
    : null;

  const downgradeWarnings: string[] = [];
  if (confirmSelection && usage) {
    if (
      confirmSelection.plan.limits.maxBots < 999 &&
      usage.botsCount > confirmSelection.plan.limits.maxBots
    ) {
      downgradeWarnings.push(
        `Bạn đang có ${usage.botsCount} Bot, vượt giới hạn ${confirmSelection.plan.limits.maxBots} Bot của gói ${confirmSelection.plan.name} (sẽ không thể tạo thêm Bot mới).`,
      );
    }
    if (
      confirmSelection.plan.limits.maxProducts < 99999 &&
      usage.productsCount > confirmSelection.plan.limits.maxProducts
    ) {
      downgradeWarnings.push(
        `Bạn đang có ${usage.productsCount} sản phẩm, vượt giới hạn ${confirmSelection.plan.limits.maxProducts} sản phẩm của gói ${confirmSelection.plan.name}.`,
      );
    }
    if (confirmSelection.plan.code === 'LITE') {
      downgradeWarnings.push(
        'Gói Lite không bao gồm Kiểm tra trùng khi nhập kho, Tùy biến giao diện Bot, Ticket bảo hành và Phân quyền nhân sự.',
      );
    }
  }

  return (
    <div className="space-y-3">
      {isLoading || !current || !usage ? (
        <div className="rounded-2xl border border-neutral-200 bg-gradient-to-b from-neutral-50 via-neutral-50 to-white px-4 pt-4 pb-6 sm:px-7 sm:pt-5 sm:pb-7 dark:border-white/[0.07] dark:from-white/[0.03] dark:via-[#111715] dark:to-[#0f1412]">
          <div className="mb-5 flex flex-col items-center gap-2.5">
            <div className="skeleton-shimmer h-7 w-72 rounded-lg" />
            <div className="skeleton-shimmer h-3.5 w-96 max-w-full rounded-md" />
            <div className="skeleton-shimmer mt-1 h-9 w-52 rounded-full" />
          </div>
          <div className="mx-auto grid max-w-[975px] grid-cols-1 gap-4 lg:grid-cols-3">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="flex flex-col rounded-2xl border border-neutral-200 bg-white p-5 dark:border-white/[0.09] dark:bg-[#131917]"
              >
                <div className="skeleton-shimmer h-10 w-10 rounded-xl" />
                <div className="skeleton-shimmer mt-4 h-6 w-24 rounded-md" />
                <div className="skeleton-shimmer mt-2 h-3.5 w-full rounded-md" />
                <div className="skeleton-shimmer mt-5 h-8 w-36 rounded-md" />
                <div className="skeleton-shimmer mt-4 h-9.5 w-full rounded-xl" />
                <div className="mt-5 space-y-2.5 border-t border-neutral-100 pt-4 dark:border-white/[0.08]">
                  {[0, 1, 2, 3, 4, 5].map((line) => (
                    <div
                      key={line}
                      className="skeleton-shimmer h-3.5 rounded-md"
                      style={{ width: `${88 - (line % 3) * 12}%` }}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-neutral-200 bg-gradient-to-b from-neutral-50 via-neutral-50 to-white px-4 pt-4 pb-6 sm:px-7 sm:pt-5 sm:pb-7 dark:border-white/[0.07] dark:from-white/[0.03] dark:via-[#111715] dark:to-[#0f1412]">
          {/* Compact Top Header Row: Left page label + Centered hero heading & toggle */}
          <div className="relative mb-5 text-center">
            <span className="hidden text-xs font-semibold uppercase tracking-[0.08em] text-[#8b9490] sm:absolute sm:left-0 sm:top-1 sm:inline dark:text-slate-500">
              Gói đăng ký
            </span>
            <h1 className="text-xl font-bold tracking-[-0.025em] text-[#111827] sm:text-[26px] sm:leading-tight dark:text-white">
              Chọn gói để tiếp tục sử dụng
            </h1>
            <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-[#64706c] dark:text-slate-400">
              Mỗi gói có bộ tính năng riêng phù hợp từng nhu cầu, bạn có thể chọn nhiều mốc thời hạn và mức giá khác nhau.
            </p>

            {/* Centered Pill Switcher: Hàng tháng | Hàng năm */}
            <div className="mt-3.5 inline-flex items-center rounded-full border border-neutral-200 bg-white p-0.5 shadow-[0_4px_14px_-6px_rgba(17,24,39,0.14)] dark:border-white/12 dark:bg-[#161e1b]">
              <button
                type="button"
                onClick={() => setPeriodMode('MONTHLY_GROUP')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  periodMode === 'MONTHLY_GROUP'
                    ? 'bg-[#141923] text-white shadow-xs dark:bg-white dark:text-[#111827]'
                    : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                Hàng tháng
              </button>
              <button
                type="button"
                onClick={() => setPeriodMode('YEARLY')}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  periodMode === 'YEARLY'
                    ? 'bg-[#141923] text-white shadow-xs dark:bg-white dark:text-[#111827]'
                    : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <span>Hàng năm</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    periodMode === 'YEARLY'
                      ? 'bg-primary-400/25 text-primary-200 dark:bg-primary-600/15 dark:text-primary-700'
                      : 'bg-primary-500/12 text-primary-700 dark:bg-primary-500/20 dark:text-primary-300'
                  }`}
                >
                  -20%
                </span>
              </button>
            </div>
          </div>

          <div className="mx-auto max-w-[975px]">
            {/* 3-Column Compact Claude-Style Pricing Grid: Lite | Basic | Premium */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {orderedPlans.map((plan) => {
                const copy = CLAUDE_CARD_COPY[plan.code];
                const requestedCycle: BillingCycle =
                  periodMode === 'YEARLY' ? 'YEARLY' : monthlySubCycle;
                const effectiveCycle: BillingCycle =
                  plan.supportedCycles.includes(requestedCycle)
                    ? requestedCycle
                    : plan.supportedCycles[0];
                const pricing = getPlanCyclePricing(plan, effectiveCycle);
                const isCurrentPlan = current.planCode === plan.code;
                const isExactCurrent =
                  isCurrentPlan && current.billingCycle === effectiveCycle;
                const isEntryTier = plan.code === 'LITE';

                return (
                  <div
                    key={plan.code}
                    className="flex flex-col rounded-2xl border border-neutral-200 bg-white shadow-[0_6px_24px_-12px_rgba(24,30,28,0.12)] transition hover:border-neutral-300 dark:border-white/[0.09] dark:bg-[#131917] dark:shadow-[0_12px_32px_-16px_rgba(0,0,0,0.6)] dark:hover:border-white/[0.16]"
                  >
                    {/* Upper Section: Icon + Cycle Pill + Title + Price + CTA */}
                    <div className="flex flex-col p-5 pb-4">
                      {/* Top Row: Line Art Icon + Compact 1m/3m Sub-Toggle on Basic (when Hàng tháng mode) */}
                      <div className="flex min-h-[42px] items-center justify-between gap-2">
                        <PlanLineArt code={plan.code} />

                        {plan.code === 'BASIC' &&
                        periodMode === 'MONTHLY_GROUP' ? (
                          <div className="inline-flex items-center rounded-full bg-neutral-100 p-0.5 dark:bg-white/[0.06]">
                            <button
                              type="button"
                              onClick={() => setMonthlySubCycle('MONTHLY')}
                              className={`rounded-full px-2.5 py-1 text-[10.5px] font-medium leading-tight transition cursor-pointer ${
                                monthlySubCycle === 'MONTHLY'
                                  ? 'border border-neutral-200 bg-white text-[#1c2220] shadow-2xs dark:border-white/15 dark:bg-[#1e2824] dark:text-white'
                                  : 'border border-transparent text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
                              }`}
                            >
                              1 tháng
                            </button>
                            <button
                              type="button"
                              onClick={() => setMonthlySubCycle('QUARTERLY')}
                              className={`rounded-full px-2.5 py-1 text-[10.5px] font-medium leading-tight transition cursor-pointer ${
                                monthlySubCycle === 'QUARTERLY'
                                  ? 'border border-neutral-200 bg-white text-[#1c2220] shadow-2xs dark:border-white/15 dark:bg-[#1e2824] dark:text-white'
                                  : 'border border-transparent text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
                              }`}
                            >
                              <span>3 tháng · </span>
                              <span className="font-semibold text-primary-600 dark:text-primary-400">
                                -10%
                              </span>
                            </button>
                          </div>
                        ) : isCurrentPlan ? (
                          <span className="rounded-full border border-primary-200 bg-primary-50/90 px-2 py-0.5 text-[10.5px] font-semibold text-primary-700 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300">
                            Đang dùng
                          </span>
                        ) : null}
                      </div>

                      {/* Plan Title + Subtitle */}
                      <div className="mt-4">
                        <div className="flex items-center gap-2">
                          <h3 className="text-[20px] font-bold tracking-[-0.02em] text-[#1c2220] dark:text-white">
                            {copy.displayName}
                          </h3>
                          {plan.code === 'BASIC' &&
                            periodMode === 'MONTHLY_GROUP' &&
                            isCurrentPlan && (
                              <span className="rounded-full border border-primary-200 bg-primary-50/90 px-2 py-0.5 text-[10px] font-semibold text-primary-700 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300">
                                Đang dùng
                              </span>
                            )}
                        </div>
                        <p className="mt-1 min-h-[34px] text-[12.5px] leading-snug text-[#64706c] dark:text-slate-400">
                          {copy.subtitle}
                        </p>
                      </div>

                      {/* Price Row */}
                      <div className="mt-4 flex items-center gap-2">
                        <span className="text-[26px] font-bold leading-none tracking-[-0.03em] text-[#1c2220] dark:text-white">
                          {formatVnd(pricing.priceVnd)}
                        </span>
                        <div className="text-[10.5px] leading-[1.3] text-[#6d7874] dark:text-slate-400">
                          <div>VND / {pricing.durationDays} ngày</div>
                          <div>
                            {effectiveCycle === 'YEARLY'
                              ? 'thanh toán hàng năm'
                              : effectiveCycle === 'QUARTERLY'
                                ? 'thanh toán mỗi 3 tháng'
                                : 'thanh toán hàng tháng'}
                          </div>
                        </div>
                      </div>

                      {/* Primary Action Button */}
                      <div className="mt-4">
                        {isExactCurrent ? (
                          <Button size="toolbar" variant="toolbarSecondary" className="w-full"
                            type="button"
                            disabled
                          >
                            Đang sử dụng gói này
                          </Button>
                        ) : (
                          <Button size="toolbar" variant={isEntryTier ? "toolbarSecondary" : "toolbarPrimary"} className="w-full"
                            type="button"
                            onClick={() => {
                              setModalAutoRenew(current.autoRenew);
                              setModalStep('summary');
                              setPaymentMethod('VIETQR');
                              setPaymentRefCode(
                                `BD${plan.code.slice(0, 3)}${Date.now().toString(36).slice(-5).toUpperCase()}`,
                              );
                              setCouponInput('');
                              setAppliedCoupon(null);
                              setCouponError(null);
                              setConfirmSelection({ plan, cycle: effectiveCycle });
                            }}
                          >
                            {isCurrentPlan
                              ? `Chuyển sang chu kỳ ${pricing.label}`
                              : copy.ctaLabel}
                          </Button>
                        )}

                        <div className="mt-2 min-h-[15px] text-center text-[10.5px] text-[#7c8783] dark:text-slate-500">
                          {copy.hasSubNote
                            ? 'Không ràng buộc · Đổi gói bất kỳ lúc nào'
                            : 'Phù hợp trải nghiệm · Nâng cấp bất kỳ lúc nào'}
                        </div>
                      </div>
                    </div>

                    {/* Divider + Included Features List */}
                    <div className="flex-1 border-t border-neutral-100 px-5 py-4 dark:border-white/[0.08]">
                      <div className="mb-3 text-[12px] font-semibold text-[#1c2220] dark:text-white">
                        Tính năng
                      </div>
                      <ul className="space-y-2.5">
                        {plan.features
                          .filter((feat) => feat.included)
                          .map((feat) => (
                            <li
                              key={feat.key}
                              className="flex items-start gap-2 text-[11.5px] leading-snug"
                            >
                              <CheckCircle2
                                strokeWidth={1.75}
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4b5652] dark:text-primary-400"
                              />
                              <div className="min-w-0">
                                <div className="text-[#313b38] dark:text-slate-200">
                                  {feat.label}
                                </div>
                                {feat.note && (
                                  <div className="mt-0.5 text-[10.5px] leading-relaxed text-[#858f8b] dark:text-slate-400">
                                    {feat.note}
                                  </div>
                                )}
                              </div>
                            </li>
                          ))}
                      </ul>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Subtle Collapsible History Drawer Below */}
            <div className="mt-6 flex flex-col items-center">
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#64706c] transition hover:bg-black/[0.04] hover:text-[#1c2220] dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-white cursor-pointer"
              >
                <History className="h-3.5 w-3.5" />
                <span>Lịch sử thay đổi gói ({data.history.length})</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    showHistory ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showHistory && (
                <div className="mt-3 w-full overflow-hidden rounded-2xl border border-neutral-200 bg-white dark:border-white/[0.08] dark:bg-[#131917]">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
                        <tr>
                          <th className="px-5 py-3">Thời gian</th>
                          <th className="px-5 py-3">Thay đổi</th>
                          <th className="px-5 py-3">Chu kỳ</th>
                          <th className="px-5 py-3 text-right">Mức phí</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.history.length === 0 ? (
                          <tr>
                            <td
                              colSpan={4}
                              className="px-5 py-7 text-center text-xs text-[#8b9490]"
                            >
                              Chưa có thay đổi gói đăng ký nào được ghi nhận.
                            </td>
                          </tr>
                        ) : (
                          data.history.map((row) => {
                            const meta = row.metadataRedacted ?? {};
                            const isPlanChange =
                              row.action === 'ACCOUNT_PLAN_CHANGE';
                            return (
                              <tr
                                key={row.id}
                                className="border-t border-neutral-100 text-xs dark:border-white/[0.06]"
                              >
                                <td className="whitespace-nowrap px-5 py-3 text-[#64706c]">
                                  {new Date(row.createdAt).toLocaleString(
                                    'vi-VN',
                                  )}
                                </td>
                                <td className="px-5 py-3 font-medium text-[#1c2220] dark:text-white">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span>
                                      {isPlanChange
                                        ? `Chuyển gói ${PLAN_LABELS[meta.fromPlan ?? ''] ?? meta.fromPlan ?? '—'} → ${PLAN_LABELS[meta.toPlan ?? ''] ?? meta.toPlan ?? '—'}`
                                        : meta.autoRenew
                                          ? 'Bật tự động gia hạn gói'
                                          : 'Tắt tự động gia hạn gói'}
                                    </span>
                                    {meta.couponCode && (
                                      <span className="inline-flex items-center gap-1 rounded-md bg-primary-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                                        <Tag className="h-2.5 w-2.5" />
                                        {meta.couponCode}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-5 py-3 text-[#64706c]">
                                  {BILLING_CYCLE_LABELS[
                                    meta.billingCycle ?? ''
                                  ] ??
                                    meta.billingCycle ??
                                    '1 tháng (30 ngày)'}
                                </td>
                                <td className="px-5 py-3 text-right font-semibold text-[#1c2220] dark:text-white">
                                  {typeof meta.priceVnd === 'number'
                                    ? meta.priceVnd === 0
                                      ? 'Miễn phí'
                                      : formatVnd(meta.priceVnd)
                                    : '—'}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Rich Full-Detail Confirmation & Payment Modal */}
      <Modal
        open={Boolean(confirmSelection)}
        onClose={() => {
          setConfirmSelection(null);
          setModalStep('summary');
        }}
        maxWidthClass="max-w-[1280px]"
        title={
          confirmSelection
            ? modalStep === 'qr'
              ? `Quét mã QR thanh toán gói ${CLAUDE_CARD_COPY[confirmSelection.plan.code].displayName}`
              : modalStep === 'payment'
                ? `Thanh toán gói ${CLAUDE_CARD_COPY[confirmSelection.plan.code].displayName}`
                : `Chi tiết đăng ký gói ${CLAUDE_CARD_COPY[confirmSelection.plan.code].displayName}`
            : ''
        }
        subtitle={
          modalStep === 'qr'
            ? 'Mở ứng dụng ngân hàng hoặc Binance để quét mã QR bên phải, sau đó bấm xác nhận hoàn tất.'
            : modalStep === 'payment'
              ? 'Chọn phương thức thanh toán phù hợp để hoàn tất kích hoạt gói dịch vụ.'
              : 'Kiểm tra đầy đủ hạn mức, quyền lợi tính năng, thời hạn sử dụng và chi phí trước khi xác nhận.'
        }
        icon={<Layers className="h-4.5 w-4.5" />}
        footer={
          <>
            <span className="inline-flex items-center gap-1.5 text-xs text-[#64706c] dark:text-slate-400">
              <ShieldCheck className="h-4 w-4 text-primary-600 dark:text-primary-400" />
              {modalStep === 'qr'
                ? 'Bước 3 / 3 · Quét mã QR & xác nhận đã chuyển khoản'
                : modalStep === 'payment'
                  ? 'Bước 2 / 3 · Chọn phương thức thanh toán'
                  : 'Bước 1 / 3 · Kiểm tra quyền lợi & chu kỳ đăng ký'}
            </span>
            <div className="flex items-center gap-2.5">
              {modalStep === 'qr' ? (
                <>
                  <Button size="toolbar" variant="toolbarSecondary"
                    type="button"
                    disabled={updateMutation.isPending}
                    onClick={() => setModalStep('payment')}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Đổi phương thức
                  </Button>
                  <Button size="toolbar" variant="toolbarPrimary"
                    type="button"
                    disabled={updateMutation.isPending || !confirmSelection}
                    onClick={() =>
                      confirmSelection &&
                      updateMutation.mutate({
                        planCode: confirmSelection.plan.code,
                        billingCycle: confirmSelection.cycle,
                        autoRenew: modalAutoRenew,
                        paymentMethod,
                        ...(appliedCoupon
                          ? { couponCode: appliedCoupon.code }
                          : {}),
                      })
                    }
                  >
                    {updateMutation.isPending ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Đang xác thực...
                      </>
                    ) : (
                      'Tôi đã chuyển khoản · Kích hoạt ngay'
                    )}
                  </Button>
                </>
              ) : modalStep === 'payment' ? (
                <>
                  <Button size="toolbar" variant="toolbarSecondary"
                    type="button"
                    disabled={updateMutation.isPending}
                    onClick={() => setModalStep('summary')}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Quay lại
                  </Button>
                  <Button size="toolbar" variant="toolbarPrimary"
                    type="button"
                    disabled={updateMutation.isPending || !confirmSelection}
                    onClick={() => {
                      if (!confirmSelection) return;
                      if (paymentMethod === 'WALLET_BALANCE') {
                        updateMutation.mutate({
                          planCode: confirmSelection.plan.code,
                          billingCycle: confirmSelection.cycle,
                          autoRenew: modalAutoRenew,
                          paymentMethod,
                          ...(appliedCoupon
                            ? { couponCode: appliedCoupon.code }
                            : {}),
                        });
                      } else {
                        setQrSecondsLeft(900);
                        setModalStep('qr');
                      }
                    }}
                  >
                    {updateMutation.isPending
                      ? 'Đang kích hoạt...'
                      : paymentMethod === 'WALLET_BALANCE'
                        ? `Thanh toán ví · ${formatVnd(appliedCoupon ? appliedCoupon.finalVnd : (selectedPricing?.priceVnd ?? 0))}`
                        : `Xác nhận thanh toán · ${formatVnd(appliedCoupon ? appliedCoupon.finalVnd : (selectedPricing?.priceVnd ?? 0))}`}
                  </Button>
                </>
              ) : (
                <>
                  <Button size="toolbar" variant="toolbarSecondary"
                    type="button"
                    onClick={() => {
                      setConfirmSelection(null);
                      setModalStep('summary');
                    }}
                  >
                    Huỷ
                  </Button>
                  <Button size="toolbar" variant="toolbarPrimary"
                    type="button"
                    disabled={
                      !confirmSelection ||
                      (current?.planCode === confirmSelection.plan.code &&
                        current?.billingCycle === confirmSelection.cycle &&
                        current?.autoRenew === modalAutoRenew)
                    }
                    onClick={() => setModalStep('payment')}
                  >
                    {selectedPricing
                      ? `Xác nhận · ${formatVnd(appliedCoupon ? appliedCoupon.finalVnd : selectedPricing.priceVnd)}`
                      : 'Xác nhận'}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
            </div>
          </>
        }
      >
        {confirmSelection && selectedPricing && current && usage && (() => {
          const { plan, cycle } = confirmSelection;
          const copy = CLAUDE_CARD_COPY[plan.code];
          const includedFeatures = plan.features.filter((f) => f.included);
          const now = new Date();
          const newExpiry = new Date(
            now.getTime() + selectedPricing.durationDays * 24 * 60 * 60 * 1000,
          );
          const monthsCount =
            cycle === 'YEARLY' ? 12 : cycle === 'QUARTERLY' ? 3 : 1;
          const baseTotalVnd = plan.monthlyPriceVnd * monthsCount;
          const savingsVnd = Math.max(0, baseTotalVnd - selectedPricing.priceVnd);

          const quotaCards = [
            {
              label: 'Bot Telegram',
              used: usage.botsCount,
              limit: plan.limits.maxBots,
              unlimited: plan.limits.maxBots >= 999,
            },
            {
              label: 'Sản phẩm đang bán',
              used: usage.productsCount,
              limit: plan.limits.maxProducts,
              unlimited: plan.limits.maxProducts >= 99999,
            },
            {
              label: 'Nhân sự quản trị',
              used: usage.staffCount,
              limit: plan.limits.maxStaff,
              unlimited: plan.limits.maxStaff >= 999,
            },
            {
              label: 'Đơn hàng / tháng',
              used: usage.ordersThisMonth,
              limit: plan.limits.maxOrdersPerMonth,
              unlimited: plan.limits.maxOrdersPerMonth >= 999999,
            },
          ];

          return (
            <div className="grid grid-cols-1 gap-6 lg:h-[630px] lg:grid-cols-12">
              {/* Left Column: Plan Overview, Live Quotas & Full Included Features */}
              <div className="flex flex-col space-y-5 lg:col-span-8 lg:min-h-0">
                {/* Plan Header Banner */}
                <div className="flex items-start gap-3.5 rounded-2xl border border-neutral-200 bg-neutral-50 p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <PlanLineArt code={plan.code} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-[#1c2220] dark:text-white">
                        Gói {copy.displayName}
                      </span>
                      <span className="rounded-md bg-neutral-200 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#525e5a] dark:bg-white/10 dark:text-slate-300">
                        {plan.code}
                      </span>
                      {current.planCode !== plan.code && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-primary-700 dark:bg-primary-500/20 dark:text-primary-300">
                          {CLAUDE_CARD_COPY[current.planCode].displayName}
                          <ArrowRight className="h-3 w-3" />
                          {copy.displayName}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#64706c] dark:text-slate-400">
                      {copy.subtitle}
                    </p>
                  </div>
                </div>

                {/* Resource Quotas Comparison */}
                <div>
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                    Hạn mức tài nguyên so với hiện tại
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {quotaCards.map((q) => {
                      const exceeded = !q.unlimited && q.used > q.limit;
                      return (
                        <div
                          key={q.label}
                          className={`rounded-xl border px-3.5 py-2.5 ${
                            exceeded
                              ? 'border-amber-300 bg-amber-50/70 dark:border-amber-500/35 dark:bg-amber-500/10'
                              : 'border-neutral-200 bg-white dark:border-white/[0.08] dark:bg-white/[0.02]'
                          }`}
                        >
                          <div className="text-[11px] text-[#64706c] dark:text-slate-400">
                            {q.label}
                          </div>
                          <div className="mt-1 text-xs font-semibold text-[#1c2220] dark:text-white">
                            {q.used.toLocaleString('vi-VN')}{' '}
                            <span className="font-normal text-[#8b9490]">
                              /{' '}
                              {q.unlimited
                                ? 'Không giới hạn'
                                : q.limit.toLocaleString('vi-VN')}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Full Included Features (Compact Grid + Detailed Highlights) */}
                {(() => {
                  const compactFeatures = includedFeatures.filter(
                    (f) => !f.note || f.note.length <= 24,
                  );
                  const detailedFeatures = includedFeatures.filter(
                    (f) => f.note && f.note.length > 24,
                  );
                  return (
                    <div className="thin-scroll flex flex-1 flex-col rounded-2xl border border-neutral-200 bg-white p-4 lg:min-h-0 lg:overflow-y-auto dark:border-white/[0.08] dark:bg-white/[0.02]">
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#1c2220] dark:text-white">
                          Quyền lợi bao gồm trong gói
                        </span>
                        <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[10.5px] font-semibold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                          {includedFeatures.length} tính năng
                        </span>
                      </div>

                      <ul className="grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2 xl:grid-cols-3">
                        {compactFeatures.map((feat) => (
                          <li
                            key={feat.key}
                            className="flex items-start gap-2 text-xs leading-snug"
                          >
                            <CheckCircle2
                              strokeWidth={1.75}
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-400"
                            />
                            <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-[#2b3431] dark:text-slate-200">
                                {feat.label}
                              </span>
                              {feat.note && (
                                <span className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-[#525e5a] dark:bg-white/10 dark:text-slate-300">
                                  {feat.note}
                                </span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>

                      {detailedFeatures.length > 0 && (
                        <div className="mt-3.5 space-y-2 border-t border-neutral-100 pt-3.5 dark:border-white/[0.07]">
                          {detailedFeatures.map((feat) => (
                            <div
                              key={feat.key}
                              className="flex items-start gap-2.5 rounded-xl bg-neutral-50 px-3 py-2 text-xs dark:bg-white/[0.03]"
                            >
                              <CheckCircle2
                                strokeWidth={1.75}
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-600 dark:text-primary-400"
                              />
                              <div className="min-w-0 leading-relaxed">
                                <span className="font-medium text-[#2b3431] dark:text-slate-200">
                                  {feat.label}
                                </span>
                                {feat.note && (
                                  <span className="text-[#7c8783] dark:text-slate-400">
                                    {' '}
                                    — {feat.note}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Right Column: Switches smoothly between Summary (Step 1), Payment Method (Step 2), and Big QR (Step 3) */}
              <div
                key={modalStep}
                className="animate-page-enter thin-scroll flex flex-col space-y-4 lg:col-span-4 lg:min-h-0 lg:overflow-y-auto"
              >
                {modalStep === 'qr' ? (() => {
                  const payableVnd = appliedCoupon
                    ? appliedCoupon.finalVnd
                    : selectedPricing.priceVnd;
                  const usdtAmount = (payableVnd / USDT_VND_RATE).toFixed(2);
                  const isBinance = paymentMethod === 'USDT_BINANCE';
                  const qrPayload = isBinance
                    ? DEMO_TRC20_ADDRESS
                    : buildVietQrPayload({
                        bankBin: '970422',
                        accountNumber: '0988123456789',
                        amountVnd: payableVnd,
                        memo: paymentRefCode,
                      });

                  return (
                    <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white dark:border-white/[0.09] dark:bg-[#141a18]">
                      {/* Clean Gateway Header Bar */}
                      <div
                        className={`flex items-center justify-between gap-2 border-b px-4 py-3 ${
                          isBinance
                            ? 'border-white/10 bg-[#181A20] text-white'
                            : 'border-neutral-100 bg-neutral-50 dark:border-white/[0.07] dark:bg-white/[0.03]'
                        }`}
                      >
                        {isBinance ? (
                          <div className="flex items-center gap-2">
                            <img
                              src="/logos/binance.svg"
                              alt="Binance"
                              className="h-4.5 w-4.5 object-contain"
                            />
                            <span className="text-xs font-bold tracking-tight text-white">
                              Binance Pay
                            </span>
                            <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#F3BA2F]">
                              TRC20
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <img
                              src="/logos/vietqr.svg"
                              alt="VietQR"
                              className="h-4 object-contain"
                            />
                            <span className="text-[11px] text-[#8b9490]">
                              · NAPAS 247
                            </span>
                          </div>
                        )}

                        <div
                          className={`text-right font-mono text-xs font-semibold tabular-nums ${
                            isBinance
                              ? 'text-[#F3BA2F]'
                              : qrSecondsLeft <= 120
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-[#3f4a46] dark:text-slate-300'
                          }`}
                        >
                          {formatCountdown(qrSecondsLeft)}
                        </div>
                      </div>

                      {/* QR Code Stage */}
                      <div className="flex flex-col items-center border-b border-neutral-100 bg-white px-4 py-4 dark:border-white/[0.07] dark:bg-white/[0.015]">
                        <RealPaymentQrCode
                          payload={qrPayload}
                          method={paymentMethod}
                          filename={`${paymentRefCode}-${isBinance ? 'USDT' : 'VietQR'}.png`}
                        />
                      </div>

                      {/* Structured Transfer Details Table */}
                      <div className="flex flex-1 flex-col justify-between px-4 py-3.5 text-xs">
                        <div className="divide-y divide-neutral-100 dark:divide-white/[0.06]">
                          <div className="flex items-center justify-between gap-2 py-2 first:pt-0">
                            <span className="text-[#6d7874] dark:text-slate-400">
                              {isBinance ? 'Mạng lưới' : 'Ngân hàng'}
                            </span>
                            <span className="font-semibold text-[#1c2220] dark:text-white">
                              {isBinance
                                ? 'TRON (TRC20)'
                                : 'MB Bank (Quân Đội)'}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 py-2">
                            <span className="text-[#6d7874] dark:text-slate-400">
                              {isBinance ? 'Binance Pay ID' : 'Chủ tài khoản'}
                            </span>
                            {isBinance ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyText('qr_pid', '884920156')
                                }
                                className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#1c2220] hover:text-primary-700 dark:text-white cursor-pointer"
                              >
                                <span>884920156</span>
                                {copiedField === 'qr_pid' ? (
                                  <Check className="h-3.5 w-3.5 text-primary-600" />
                                ) : (
                                  <Copy className="h-3 w-3 text-[#8b9490]" />
                                )}
                              </button>
                            ) : (
                              <span className="font-semibold text-[#1c2220] dark:text-white">
                                BOTDESK PLATFORM
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 py-2">
                            <span className="text-[#6d7874] dark:text-slate-400">
                              {isBinance ? 'Địa chỉ ví' : 'Số tài khoản'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyText(
                                  'qr_acc',
                                  isBinance
                                    ? DEMO_TRC20_ADDRESS
                                    : '0988123456789',
                                )
                              }
                              className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#1c2220] hover:text-primary-700 dark:text-white cursor-pointer"
                            >
                              <span>
                                {isBinance
                                  ? `${DEMO_TRC20_ADDRESS.slice(0, 8)}...${DEMO_TRC20_ADDRESS.slice(-6)}`
                                  : '0988 123 456 789'}
                              </span>
                              {copiedField === 'qr_acc' ? (
                                <Check className="h-3.5 w-3.5 text-primary-600" />
                              ) : (
                                <Copy className="h-3 w-3 text-[#8b9490]" />
                              )}
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2 py-2">
                            <span className="text-[#6d7874] dark:text-slate-400">
                              Số tiền
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyText(
                                  'qr_amount',
                                  isBinance ? usdtAmount : String(payableVnd),
                                )
                              }
                              className="inline-flex items-center gap-1.5 font-mono font-bold text-[#1c2220] hover:text-primary-700 dark:text-white cursor-pointer"
                            >
                              <span>
                                {isBinance
                                  ? `${usdtAmount} USDT`
                                  : formatVnd(payableVnd)}
                              </span>
                              {copiedField === 'qr_amount' ? (
                                <Check className="h-3.5 w-3.5 text-primary-600" />
                              ) : (
                                <Copy className="h-3 w-3 text-[#8b9490]" />
                              )}
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2 py-2 last:pb-0">
                            <span className="text-[#6d7874] dark:text-slate-400">
                              Nội dung CK
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyText('qr_memo', paymentRefCode)
                              }
                              className="inline-flex items-center gap-1.5 font-mono font-bold text-[#1c2220] hover:text-primary-700 dark:text-white cursor-pointer"
                            >
                              <span>{paymentRefCode}</span>
                              {copiedField === 'qr_memo' ? (
                                <Check className="h-3.5 w-3.5 text-primary-600" />
                              ) : (
                                <Copy className="h-3 w-3 text-[#8b9490]" />
                              )}
                            </button>
                          </div>
                        </div>

                        {/* Subtle Authoritative Status Footer */}
                        <div className="mt-3 flex items-center justify-center gap-2 border-t border-neutral-100 pt-2.5 text-[11px] text-[#6d7874] dark:border-white/[0.07] dark:text-slate-400">
                          <Loader2 className="h-3 w-3 animate-spin text-[#8b9490]" />
                          <span>
                            Tự động đối soát sau khi chuyển khoản thành công
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })() : modalStep === 'payment' ? (() => {
                  const payableVnd = appliedCoupon
                    ? appliedCoupon.finalVnd
                    : selectedPricing.priceVnd;
                  const usdtAmount = (payableVnd / USDT_VND_RATE).toFixed(2);
                  const methods: {
                    id: SubscriptionPaymentMethod;
                    title: string;
                    desc: string;
                    badge?: string;
                    badgeCls?: string;
                    selectedCls: string;
                  }[] = [
                    {
                      id: 'VIETQR',
                      title: 'Chuyển khoản ngân hàng (VietQR)',
                      desc: 'Quét QR 24/7, đối soát tự động sau 1–2 phút',
                      badge: 'Khuyên dùng',
                      badgeCls:
                        'bg-rose-500/12 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
                      selectedCls:
                        'border-[#dc2626]/70 bg-white shadow-2xs ring-1 ring-[#dc2626]/15 dark:border-rose-400/70 dark:bg-[#1e1719]',
                    },
                    {
                      id: 'USDT_BINANCE',
                      title: 'USDT (Binance Pay / TRC20)',
                      desc: `Thanh toán Crypto · ~${usdtAmount} USDT`,
                      badge: 'USDT',
                      badgeCls:
                        'bg-[#26A17B]/15 text-[#1b7f60] dark:bg-[#26A17B]/25 dark:text-[#4ade80]',
                      selectedCls:
                        'border-[#F0B90B] bg-white shadow-2xs ring-1 ring-[#F0B90B]/25 dark:border-[#F0B90B]/80 dark:bg-[#1f1c14]',
                    },
                    {
                      id: 'WALLET_BALANCE',
                      title: 'Ví tài khoản VND',
                      desc: 'Khấu trừ số dư nội bộ · Kích hoạt tức thì',
                      selectedCls:
                        'border-primary-500 bg-white shadow-2xs ring-1 ring-primary-500/20 dark:border-primary-400 dark:bg-[#18221e]',
                    },
                  ];

                  return (
                    <>
                      {/* Payment Method Selector */}
                      <div className="rounded-2xl border border-neutral-200 bg-neutral-50 p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
                        <div className="mb-2.5 flex items-center justify-between">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                            Chọn phương thức thanh toán
                          </span>
                          <span className="rounded-full bg-primary-500/12 px-2 py-0.5 text-[10px] font-semibold text-primary-700 dark:bg-primary-500/20 dark:text-primary-300">
                            Bước 2/3
                          </span>
                        </div>
                        <div className="space-y-2">
                          {methods.map((m) => {
                            const selected = paymentMethod === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => setPaymentMethod(m.id)}
                                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                                  selected
                                    ? m.selectedCls
                                    : 'border-neutral-200 bg-white/70 hover:border-neutral-300 dark:border-white/10 dark:bg-white/[0.02] dark:hover:border-white/20'
                                }`}
                              >
                                <PaymentMethodBrandIcon method={m.id} />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1c2220] dark:text-white">
                                    <span className="truncate">{m.title}</span>
                                    {m.badge && (
                                      <span
                                        className={`shrink-0 rounded-full px-1.5 py-0.2 text-[9.5px] font-bold ${
                                          m.badgeCls ??
                                          'bg-primary-500/12 text-primary-700'
                                        }`}
                                      >
                                        {m.badge}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-[#7c8783] dark:text-slate-400">
                                    {m.desc}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Payment Instructions Card */}
                      <div className="flex flex-1 flex-col justify-between space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 text-xs text-[#525e5a] dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-300">
                        {paymentMethod === 'VIETQR' && (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                                Thông tin chuyển khoản VietQR
                              </span>
                              <span className="inline-flex items-center rounded-md border border-neutral-200 bg-white px-2 py-0.5">
                                <img
                                  src="/logos/vietqr.svg"
                                  alt="VietQR"
                                  className="h-3.5 object-contain"
                                />
                              </span>
                            </div>

                            <div className="space-y-2 rounded-xl border border-neutral-100 bg-neutral-50 p-3 dark:border-white/[0.07] dark:bg-white/[0.03]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Ngân hàng</span>
                                <strong className="text-[#1c2220] dark:text-white">
                                  MB Bank (Quân Đội)
                                </strong>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Số tài khoản</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText('bank_acc', '0988123456789')
                                  }
                                  className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#1c2220] hover:text-primary-700 dark:text-white dark:hover:text-primary-300 cursor-pointer"
                                >
                                  <span>0988 123 456 789</span>
                                  {copiedField === 'bank_acc' ? (
                                    <Check className="h-3 w-3 text-primary-600" />
                                  ) : (
                                    <Copy className="h-3 w-3 text-[#8b9490]" />
                                  )}
                                </button>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Chủ tài khoản</span>
                                <strong className="text-[#1c2220] dark:text-white">
                                  BOTDESK PLATFORM
                                </strong>
                              </div>
                              <div className="flex items-center justify-between gap-2 border-t border-neutral-200 pt-2 dark:border-white/[0.07]">
                                <span className="text-[#7c8783]">Nội dung CK</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText('memo', paymentRefCode)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-md bg-primary-50 px-2 py-0.5 font-mono font-bold text-primary-700 hover:bg-primary-100 dark:bg-primary-500/15 dark:text-primary-300 cursor-pointer"
                                >
                                  <span>{paymentRefCode}</span>
                                  {copiedField === 'memo' ? (
                                    <Check className="h-3 w-3" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <p className="text-[11px] leading-relaxed text-[#7c8783] dark:text-slate-400">
                              Chuyển đúng số tiền và nội dung{' '}
                              <span className="font-mono font-semibold text-[#1c2220] dark:text-white">
                                {paymentRefCode}
                              </span>{' '}
                              để hệ thống tự động đối soát và kích hoạt gói ngay lập tức.
                            </p>
                          </div>
                        )}

                        {paymentMethod === 'USDT_BINANCE' && (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                                Thông tin thanh toán USDT
                              </span>
                              <span className="inline-flex items-center gap-1.5 rounded bg-[#181A20] px-2 py-0.5 font-mono text-[10px] font-bold text-[#F3BA2F]">
                                <img
                                  src="/logos/binance.svg"
                                  alt="Binance"
                                  className="h-3 w-3 object-contain"
                                />
                                Binance Pay · TRC20
                              </span>
                            </div>

                            <div className="space-y-2 rounded-xl border border-neutral-100 bg-neutral-50 p-3 dark:border-white/[0.07] dark:bg-white/[0.03]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Mạng / Kênh</span>
                                <strong className="text-[#1c2220] dark:text-white">
                                  Binance Pay / TRC20
                                </strong>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Số lượng USDT</span>
                                <strong className="font-mono text-[#26A17B] dark:text-[#4ade80]">
                                  {usdtAmount} USDT
                                </strong>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Binance Pay ID</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText('binance_id', '884920156')
                                  }
                                  className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#1c2220] hover:text-primary-700 dark:text-white cursor-pointer"
                                >
                                  <span>884920156</span>
                                  {copiedField === 'binance_id' ? (
                                    <Check className="h-3 w-3 text-primary-600" />
                                  ) : (
                                    <Copy className="h-3 w-3 text-[#8b9490]" />
                                  )}
                                </button>
                              </div>
                              <div className="flex items-center justify-between gap-2 border-t border-neutral-200 pt-2 dark:border-white/[0.07]">
                                <span className="text-[#7c8783]">Ghi chú đơn</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText('memo_usdt', paymentRefCode)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-md bg-primary-50 px-2 py-0.5 font-mono font-bold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300 cursor-pointer"
                                >
                                  <span>{paymentRefCode}</span>
                                  {copiedField === 'memo_usdt' ? (
                                    <Check className="h-3 w-3" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <p className="text-[11px] leading-relaxed text-[#7c8783] dark:text-slate-400">
                              Tỷ giá quy đổi tham chiếu{' '}
                              <strong className="text-[#1c2220] dark:text-white">
                                1 USDT = {formatVnd(USDT_VND_RATE)}
                              </strong>
                              . Hệ thống tự động xác nhận sau 1 confirmation.
                            </p>
                          </div>
                        )}

                        {paymentMethod === 'WALLET_BALANCE' && (
                          <div className="space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                                Thanh toán bằng ví tài khoản
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary-700 dark:text-primary-300">
                                <Wallet className="h-3.5 w-3.5" />
                                Tức thì
                              </span>
                            </div>

                            <div className="space-y-2 rounded-xl border border-neutral-100 bg-neutral-50 p-3 dark:border-white/[0.07] dark:bg-white/[0.03]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Nguồn thanh toán</span>
                                <strong className="text-[#1c2220] dark:text-white">
                                  Ví tài khoản VND
                                </strong>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Phí giao dịch</span>
                                <strong className="text-primary-700 dark:text-primary-300">
                                  Miễn phí (0đ)
                                </strong>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#7c8783]">Thời gian kích hoạt</span>
                                <strong className="text-[#1c2220] dark:text-white">
                                  Ngay lập tức
                                </strong>
                              </div>
                              <div className="flex items-center justify-between gap-2 border-t border-neutral-200 pt-2 dark:border-white/[0.07]">
                                <span className="text-[#7c8783]">Mã giao dịch</span>
                                <span className="rounded-md bg-primary-50 px-2 py-0.5 font-mono font-bold text-primary-700 dark:bg-primary-500/15 dark:text-primary-300">
                                  {paymentRefCode}
                                </span>
                              </div>
                            </div>

                            <p className="text-[11px] leading-relaxed text-[#7c8783] dark:text-slate-400">
                              Hệ thống khấu trừ trực tiếp từ số dư ví VND của tài khoản quản trị và nâng cấp gói ngay sau khi xác nhận.
                            </p>
                          </div>
                        )}

                        {/* Compact Payable Summary Footer (Fixed Height Across All Methods) */}
                        <div className="space-y-1.5 border-t border-neutral-100 pt-3 dark:border-white/[0.07]">
                          <div className="flex items-center justify-between text-[11px] text-[#7c8783]">
                            <span>
                              Gói {copy.displayName} · {selectedPricing.label}
                              {appliedCoupon ? ` (${appliedCoupon.code})` : ''}
                            </span>
                            <span>{PAYMENT_METHOD_LABELS[paymentMethod]}</span>
                          </div>
                          <div className="flex items-baseline justify-between">
                            <span className="font-semibold text-[#1c2220] dark:text-white">
                              Cần thanh toán
                            </span>
                            <div className="text-right">
                              <div className="text-lg font-extrabold tracking-tight text-primary-700 dark:text-primary-300">
                                {formatVnd(payableVnd)}
                              </div>
                              <div className="text-[10.5px] text-[#8b9490]">
                                {paymentMethod === 'USDT_BINANCE'
                                  ? `≈ ${usdtAmount} USDT · ${selectedPricing.durationDays} ngày`
                                  : `cho ${selectedPricing.durationDays} ngày sử dụng`}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })() : (
                  <>
                {/* Cycle Switcher inside Modal */}
                <div className="rounded-2xl border border-neutral-200 bg-neutral-50 p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                    Chọn chu kỳ thanh toán
                  </div>
                  <div className="space-y-2">
                    {plan.supportedCycles.map((optCycle) => {
                      const opt = getPlanCyclePricing(plan, optCycle);
                      const isSelected = cycle === optCycle;
                      return (
                        <button
                          key={optCycle}
                          type="button"
                          onClick={() => handleSelectModalCycle(plan, optCycle)}
                          className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                            isSelected
                              ? 'border-primary-500 bg-white shadow-2xs ring-1 ring-primary-500/20 dark:border-primary-400 dark:bg-[#18221e]'
                              : 'border-neutral-200 bg-white/70 hover:border-neutral-300 dark:border-white/10 dark:bg-white/[0.02] dark:hover:border-white/20'
                          }`}
                        >
                          <div>
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1c2220] dark:text-white">
                              <span>{opt.label}</span>
                              {opt.savingsBadge && (
                                <span className="rounded-full bg-primary-500/12 px-1.5 py-0.5 text-[10px] font-bold text-primary-700 dark:bg-primary-500/20 dark:text-primary-300">
                                  {opt.savingsBadge}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#8b9490]">
                              {opt.durationDays} ngày sử dụng
                            </div>
                          </div>
                          <div className="text-right text-xs font-bold text-[#1c2220] dark:text-white">
                            {formatVnd(opt.priceVnd)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Billing Summary Breakdown */}
                <div className="flex flex-1 flex-col justify-between space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 text-xs text-[#525e5a] dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-300">
                  <div className="space-y-2.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                      Tóm tắt đăng ký
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-[#8b9490]" />
                        Ngày hiệu lực
                      </span>
                      <strong className="text-[#1c2220] dark:text-white">
                        {now.toLocaleDateString('vi-VN')}
                      </strong>
                    </div>

                    <div className="flex items-center justify-between">
                      <span>Hết hạn dự kiến</span>
                      <strong className="text-[#1c2220] dark:text-white">
                        {newExpiry.toLocaleDateString('vi-VN')}
                      </strong>
                    </div>

                    <div className="flex items-center justify-between">
                      <span>Tạm tính ({monthsCount} tháng)</span>
                      <span
                        className={
                          savingsVnd > 0
                            ? 'text-[#8b9490] line-through'
                            : 'font-medium text-[#1c2220] dark:text-white'
                        }
                      >
                        {formatVnd(baseTotalVnd)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span>
                        Ưu đãi chu kỳ
                        {selectedPricing.savingsBadge
                          ? ` (${selectedPricing.savingsBadge})`
                          : ''}
                      </span>
                      {savingsVnd > 0 ? (
                        <strong className="text-primary-700 dark:text-primary-300">
                          -{formatVnd(savingsVnd)}
                        </strong>
                      ) : (
                        <span className="text-[#9aa39f]">0đ</span>
                      )}
                    </div>

                    <div className="flex items-center justify-between border-t border-neutral-100 pt-2.5 dark:border-white/[0.07]">
                      <div>
                        <div className="font-medium text-[#1c2220] dark:text-white">
                          Tự động gia hạn
                        </div>
                        <div className="text-[10.5px] text-[#8b9490]">
                          {modalAutoRenew
                            ? 'Tự gia hạn khi hết chu kỳ'
                            : 'Dừng gia hạn cuối kỳ'}
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={modalAutoRenew}
                        label="Bật tắt tự động gia hạn"
                        onChange={() => setModalAutoRenew((v) => !v)}
                      />
                    </div>

                    {/* Promo / Coupon Code Input */}
                    <div className="border-t border-neutral-100 pt-3 dark:border-white/[0.07]">
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[#1c2220] dark:text-white">
                          <Tag className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
                          Mã giảm giá
                        </span>
                        {appliedCoupon && (
                          <button
                            type="button"
                            onClick={() => {
                              setAppliedCoupon(null);
                              setCouponInput('');
                              setCouponError(null);
                            }}
                            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#8b9490] transition hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                            Gỡ mã
                          </button>
                        )}
                      </div>

                      {appliedCoupon ? (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-primary-200 bg-primary-50/80 px-3 py-2 dark:border-primary-500/30 dark:bg-primary-500/12">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-bold text-primary-700 dark:text-primary-300">
                                {appliedCoupon.code}
                              </span>
                              <span className="rounded bg-primary-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-primary-700 dark:text-primary-300">
                                {appliedCoupon.discountType === 'PERCENT'
                                  ? `-${appliedCoupon.discountValue}%`
                                  : `-${formatVnd(appliedCoupon.discountValue)}`}
                              </span>
                            </div>
                            {appliedCoupon.description && (
                              <div className="mt-0.5 truncate text-[10.5px] text-primary-700/80 dark:text-primary-300/80">
                                {appliedCoupon.description}
                              </div>
                            )}
                          </div>
                          <strong className="shrink-0 text-xs text-primary-700 dark:text-primary-300">
                            -{formatVnd(appliedCoupon.discountVnd)}
                          </strong>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-1.5">
                            <input
                              value={couponInput}
                              onChange={(e) => {
                                setCouponInput(e.target.value.toUpperCase());
                                if (couponError) setCouponError(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleApplyCoupon();
                                }
                              }}
                              placeholder="Nhập mã giảm giá..."
                              className="h-8.5 flex-1 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 font-mono text-xs uppercase text-[#1c2220] placeholder:font-sans placeholder:normal-case placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/15 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                            />
                            <Button size="toolbar" variant="toolbarPrimary"
                              type="button"
                              disabled={
                                validateCouponMutation.isPending ||
                                !couponInput.trim()
                              }
                              onClick={() => handleApplyCoupon()}
                            >
                              {validateCouponMutation.isPending ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                'Áp dụng'
                              )}
                            </Button>
                          </div>

                          {couponError ? (
                            <p className="mt-1.5 text-[11px] text-red-600 dark:text-red-400">
                              {couponError}
                            </p>
                          ) : (
                            <p className="mt-1.5 text-[10.5px] text-[#8b9490]">
                              Nhập mã ưu đãi được cấp để nhận giảm giá trực tiếp.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-baseline justify-between border-t border-neutral-100 pt-3 dark:border-white/[0.07]">
                    <span className="font-semibold text-[#1c2220] dark:text-white">
                      Tổng thanh toán
                    </span>
                    <div className="text-right">
                      <div className="flex items-baseline justify-end gap-2">
                        {appliedCoupon && appliedCoupon.discountVnd > 0 && (
                          <span className="text-[11px] text-[#8b9490] line-through">
                            {formatVnd(selectedPricing.priceVnd)}
                          </span>
                        )}
                        <div className="text-lg font-extrabold tracking-tight text-primary-700 dark:text-primary-300">
                          {formatVnd(
                            appliedCoupon
                              ? appliedCoupon.finalVnd
                              : selectedPricing.priceVnd,
                          )}
                        </div>
                      </div>
                      <div className="text-[10.5px] text-[#8b9490]">
                        cho {selectedPricing.durationDays} ngày sử dụng
                      </div>
                    </div>
                  </div>
                </div>

                {downgradeWarnings.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Lưu ý khi thay đổi gói
                    </div>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] leading-relaxed">
                      {downgradeWarnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
                  </>
                )}
              </div>
            </div>
          );
        })()}
      </Modal>

      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
