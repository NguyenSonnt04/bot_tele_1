import { Input } from '../components/ui/input';
import { botInput } from '../components/bot-control-styles';
import { Button } from '../components/ui/button';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  History,
  Layers,
  Loader2,
  Tag,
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
  pageTitle,
  QueryFailure,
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
      priceVnd?: number;
      autoRenew?: boolean;
    } | null;
    createdAt: string;
  }[];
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
  const [modalAutoRenew, setModalAutoRenew] = useState(true);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCouponState | null>(
    null,
  );
  const [couponError, setCouponError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (msg: string, tone: ToastState['tone'] = 'success') => {
    setToast({ id: Date.now(), msg, tone });
  };

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['account-subscription'],
    queryFn: () => apiFetch<SubscriptionResponse>('/admin/account/subscription'),
  });
  const { data: me } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ isSuperAdmin: boolean }>('/auth/me'),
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
      {error ? <QueryFailure error={error} retry={() => refetch()} busy={isFetching} /> : isLoading || !current || !usage ? (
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
            <h1 className={pageTitle}>
              Chọn gói để tiếp tục sử dụng
            </h1>
            <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-[#64706c] dark:text-slate-400">
              Mỗi gói có bộ tính năng riêng phù hợp từng nhu cầu, bạn có thể chọn nhiều mốc thời hạn và mức giá khác nhau.
            </p>

            {/* Centered Pill Switcher: Hàng tháng | Hàng năm */}
            <div className="mt-3.5 inline-flex items-center rounded-full border border-neutral-200 bg-white p-0.5 shadow-[0_4px_14px_-6px_rgba(17,24,39,0.14)] dark:border-white/12 dark:bg-[#161e1b]">
              <Button size="toolbar" variant="ghost"
                type="button"
                onClick={() => setPeriodMode('MONTHLY_GROUP')}
                className={`rounded-full px-4 font-semibold cursor-pointer ${
                  periodMode === 'MONTHLY_GROUP'
                    ? 'bg-[#141923] text-white shadow-xs dark:bg-white dark:text-[#111827]'
                    : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                Hàng tháng
              </Button>
              <Button size="toolbar" variant="ghost"
                type="button"
                onClick={() => setPeriodMode('YEARLY')}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 font-semibold cursor-pointer ${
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
              </Button>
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
                            <Button size="toolbar" variant="ghost"
                              type="button"
                              onClick={() => setMonthlySubCycle('MONTHLY')}
                              className={`rounded-full px-2 cursor-pointer ${
                                monthlySubCycle === 'MONTHLY'
                                  ? 'border border-neutral-200 bg-white text-[#1c2220] shadow-2xs dark:border-white/15 dark:bg-[#1e2824] dark:text-white'
                                  : 'border border-transparent text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
                              }`}
                            >
                              1 tháng
                            </Button>
                            <Button size="toolbar" variant="ghost"
                              type="button"
                              onClick={() => setMonthlySubCycle('QUARTERLY')}
                              className={`rounded-full px-2 cursor-pointer ${
                                monthlySubCycle === 'QUARTERLY'
                                  ? 'border border-neutral-200 bg-white text-[#1c2220] shadow-2xs dark:border-white/15 dark:bg-[#1e2824] dark:text-white'
                                  : 'border border-transparent text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
                              }`}
                            >
                              <span>3 tháng · </span>
                              <span className="font-semibold text-primary-600 dark:text-primary-400">
                                -10%
                              </span>
                            </Button>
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
                        ) : !me?.isSuperAdmin ? (
                          <p className="text-center text-xs text-[#64706c]">Liên hệ Super Admin để đổi gói.</p>
                        ) : (
                          <Button size="toolbar" variant={isEntryTier ? "toolbarSecondary" : "toolbarPrimary"} className="w-full"
                            type="button"
                            onClick={() => {
                              setModalAutoRenew(current.autoRenew);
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
              <Button size="toolbar" variant="ghost"
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="px-3 text-[#64706c] transition hover:bg-black/[0.04] hover:text-[#1c2220] dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-white cursor-pointer"
              >
                <History className="h-3.5 w-3.5" />
                <span>Lịch sử thay đổi gói ({data.history.length})</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    showHistory ? 'rotate-180' : ''
                  }`}
                />
              </Button>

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

      <Modal
        open={Boolean(confirmSelection)}
        onClose={() => setConfirmSelection(null)}
        maxWidthClass="max-w-[1280px]"
        title={confirmSelection ? `Đổi sang gói ${CLAUDE_CARD_COPY[confirmSelection.plan.code].displayName}` : ''}
        subtitle="Kiểm tra quyền lợi và chu kỳ trước khi xác nhận. Thay đổi có hiệu lực ngay và không tự động thu tiền."
        icon={<Layers className="h-4.5 w-4.5" />}
        footer={
          <div className="ml-auto flex items-center gap-2.5">
            <Button size="toolbar" variant="toolbarSecondary" type="button"
              disabled={updateMutation.isPending} onClick={() => setConfirmSelection(null)}>
              Huỷ
            </Button>
            <Button size="toolbar" variant="toolbarPrimary" type="button"
              disabled={
                !confirmSelection || updateMutation.isPending || validateCouponMutation.isPending ||
                (current?.planCode === confirmSelection.plan.code &&
                  current.billingCycle === confirmSelection.cycle &&
                  current.autoRenew === modalAutoRenew)
              }
              onClick={() => confirmSelection && updateMutation.mutate({
                planCode: confirmSelection.plan.code,
                billingCycle: confirmSelection.cycle,
                autoRenew: modalAutoRenew,
                couponCode: appliedCoupon?.code,
              })}
            >
              {updateMutation.isPending ? 'Đang cập nhật…' : 'Xác nhận đổi gói'}
            </Button>
          </div>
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

              <div className="thin-scroll flex flex-col space-y-4 lg:col-span-4 lg:min-h-0 lg:overflow-y-auto">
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
                          <Button size="toolbar" variant="ghost"
                            type="button"
                            onClick={() => {
                              setAppliedCoupon(null);
                              setCouponInput('');
                              setCouponError(null);
                            }}
                            className="gap-0.5 text-xs font-medium text-[#8b9490] transition hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                            Gỡ mã
                          </Button>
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
                            <Input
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
                              className={`${botInput} flex-1 font-mono uppercase placeholder:font-sans placeholder:normal-case`}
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
                      Tổng phí gói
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
              </div>
            </div>
          );
        })()}
      </Modal>

      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
