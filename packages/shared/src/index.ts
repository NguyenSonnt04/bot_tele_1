export type AdminRole = 'OWNER' | 'INVENTORY' | 'SUPPORT' | 'ACCOUNTANT';

export type StockMode = 'ACCOUNT_POOL' | 'INFINITE';

export type AccountStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'SOLD'
  | 'WARRANTY_REPLACED'
  | 'DEFECTIVE';

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID'
  | 'DELIVERED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'EXCEPTION'
  | 'REFUNDED';

export type PaymentMethod = 'BANK_TRANSFER' | 'POINTS' | 'MANUAL_DEV';
export type OrderSource = 'DIRECT' | 'MARKETPLACE';

export type TicketStatus = 'NEED_REPLY' | 'WAITING_CUSTOMER' | 'CLOSED';

export type DashboardPeriod = 'today' | 'week' | 'month' | 'year';

export interface DashboardPoint {
  startsAt: string;
  totalVnd: number;
  directVnd: number;
  marketplaceVnd: number;
  ordersCount: number;
  newUsers: number;
}

export interface BotQuickUrlButton {
  label: string;
  url: string;
}

export interface BotUiConfig {
  // 1. Menu chính
  welcomeMessage: string;
  mainMenuColumns: 1 | 2 | 3;
  showFeaturedOnMain: boolean;
  featuredPrefix: string;

  // 2. Quick actions
  showChannelBtn: boolean;
  channelBtnLabel: string;
  showReferralBtn: boolean;
  referralBtnLabel: string;
  showOrdersBtn: boolean;
  ordersBtnLabel: string;
  showWarrantyBtn: boolean;
  warrantyBtnLabel: string;
  showRefreshBtn: boolean;
  refreshBtnLabel: string;
  showHomeBtn: boolean;
  homeBtnLabel: string;
  customQuickButtons: BotQuickUrlButton[];
  supportContact: string;

  // 3. Danh mục
  categoryHeaderTemplate: string;
  subCategoryColumns: 1 | 2 | 3;
  backCategoryLabel: string;
  emptyCategoryText: string;

  // 4. Sản phẩm
  productButtonTemplate: string;
  stockAvailableLabel: string;
  stockInfiniteLabel: string;
  stockOutLabel: string;
  hideOutOfStock: boolean;

  // 5. Chi tiết sản phẩm
  productDetailTemplate: string;
  buyButtonPrefix: string;
  restockButtonLabel: string;
  paymentGuide: string;
  deliveryTemplate: string;
}

export const DEFAULT_BOT_UI_CONFIG: BotUiConfig = {
  // 1. Menu chính
  welcomeMessage:
    'Dưới đây là danh sách các danh mục sản phẩm của chúng tôi.\nVui lòng chọn danh mục bạn muốn xem:',
  mainMenuColumns: 2,
  showFeaturedOnMain: true,
  featuredPrefix: '',

  // 2. Quick actions
  showChannelBtn: true,
  channelBtnLabel: '📣 Kênh thông báo',
  showReferralBtn: true,
  referralBtnLabel: '🎁 Mời bạn nhận quà',
  showOrdersBtn: true,
  ordersBtnLabel: 'Đơn của tôi',
  showWarrantyBtn: true,
  warrantyBtnLabel: 'Bảo hành',
  showRefreshBtn: true,
  refreshBtnLabel: 'Làm mới',
  showHomeBtn: true,
  homeBtnLabel: 'Menu chính',
  customQuickButtons: [],
  supportContact: 'Liên hệ hỗ trợ qua mục Bảo hành ngay trên menu.',

  // 3. Danh mục
  categoryHeaderTemplate: '{{icon}}Danh mục: {{name}}\n\nVui lòng chọn sản phẩm bạn muốn mua bên dưới ⤵️',
  subCategoryColumns: 2,
  backCategoryLabel: 'Quay lại',
  emptyCategoryText: 'Hiện chưa có sản phẩm nào trong danh mục này.',

  // 4. Sản phẩm
  productButtonTemplate: '{{name}} · {{price}} {{stock}}',
  stockAvailableLabel: '(Còn {{count}})',
  stockInfiniteLabel: '(Còn ∞)',
  stockOutLabel: '(Hết hàng)',
  hideOutOfStock: false,

  // 5. Chi tiết sản phẩm
  productDetailTemplate:
    '{{emoji}} **Sản phẩm:** {{name}}\n\n📝 **Mô tả:**\n{{description}}\n\n💸 Giá: {{price}}\n\n📦 Còn lại: {{remaining}}\n🥳 Đã bán: {{sold}} sản phẩm',
  buyButtonPrefix: 'Mua',
  restockButtonLabel: 'Báo cho tôi khi có hàng',
  paymentGuide:
    'Vui lòng kiểm tra thông tin đơn hàng. Sau khi xác nhận thanh toán, hệ thống sẽ gửi tài khoản tự động ngay lập tức.',
  deliveryTemplate:
    'Đơn hàng {{orderCode}} đã hoàn tất.\nSản phẩm: {{productName}}\nHạn bảo hành: {{warrantyInfo}}\n\nThông tin tài khoản:\n{{credentials}}',
};

export function mergeBotUiConfig(raw?: Partial<BotUiConfig> | null): BotUiConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ...DEFAULT_BOT_UI_CONFIG,
    ...src,
    categoryHeaderTemplate: src.categoryHeaderTemplate === '{{name}}\nChọn sản phẩm bạn muốn mua:'
      ? DEFAULT_BOT_UI_CONFIG.categoryHeaderTemplate
      : src.categoryHeaderTemplate ?? DEFAULT_BOT_UI_CONFIG.categoryHeaderTemplate,
    productDetailTemplate:
      !src.productDetailTemplate || src.productDetailTemplate === '{{name}}\nGiá: {{price}}\nKho: {{stock}}\nBảo hành: {{warranty}}\n\n{{description}}'
        ? DEFAULT_BOT_UI_CONFIG.productDetailTemplate
        : src.productDetailTemplate,
    mainMenuColumns:
      src.mainMenuColumns === 1 || src.mainMenuColumns === 2 || src.mainMenuColumns === 3
        ? src.mainMenuColumns
        : DEFAULT_BOT_UI_CONFIG.mainMenuColumns,
    subCategoryColumns:
      src.subCategoryColumns === 1 ||
      src.subCategoryColumns === 2 ||
      src.subCategoryColumns === 3
        ? src.subCategoryColumns
        : DEFAULT_BOT_UI_CONFIG.subCategoryColumns,
    customQuickButtons: Array.isArray(src.customQuickButtons)
      ? src.customQuickButtons
          .filter((b) => b && typeof b.label === 'string' && typeof b.url === 'string')
          .slice(0, 6)
      : DEFAULT_BOT_UI_CONFIG.customQuickButtons,
  };
}

export function categoryHeaderParts(template: string, name: string, icon?: string | null) {
  return template.split(/((?:Danh mục: )?\{\{name\}\}|\{\{icon\}\})/g).map(part => {
    if (part.endsWith('{{name}}')) return { text: part.replace('{{name}}', () => name), bold: true };
    return { text: part === '{{icon}}' ? (icon || '📁') + ' ' : part, bold: false };
  });
}

export function productDetailParts(template: string, values: {
  emoji: string; name: string; description: string; price: string; stock: string;
  warranty: string; remaining: string; sold: string;
}) {
  const body = values.description.trim() ? template : template.replace('📝 **Mô tả:**\n{{description}}\n\n', '');
  return body.split(/(\*\*[^*\n]+\*\*)/g).map(part => {
    const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const text = (bold ? part.slice(2, -2) : part).replace(
      /\{\{(emoji|name|description|price|stock|warranty|remaining|sold)\}\}/g,
      (_, key: keyof typeof values) => values[key],
    );
    return { text, bold };
  });
}

export function formatVnd(amount: number | bigint | string): string {
  const numeric = typeof amount === 'bigint' ? Number(amount) : Number(amount);
  if (!Number.isFinite(numeric)) return '0đ';
  return `${Math.trunc(numeric).toLocaleString('en-US')}đ`;
}

// ---------------------------------------------------------------------------
// Subscription Plans (LITE / BASIC / PREMIUM)
// ---------------------------------------------------------------------------

export type PlanCode = 'LITE' | 'BASIC' | 'PREMIUM';
export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

export interface PlanEntitlements {
  duplicateCheck: boolean;
  botUiCustomization: boolean;
  warrantyTickets: boolean;
  broadcastAndRestock: boolean;
  staffPermissions: boolean;
  customerGroupsAndPoints: boolean;
  auditAndCsvExport: boolean;
  builtInBankReconciliation: boolean;
  prioritySupport: boolean;
}

export type PlanEntitlementKey = keyof PlanEntitlements;

export interface PlanFeatureItem {
  key: string;
  label: string;
  included: boolean;
  note?: string;
}

export interface PlanCyclePricing {
  cycle: BillingCycle;
  label: string;
  priceVnd: number;
  durationDays: number;
  savingsBadge?: string;
}

export interface SubscriptionPlanMeta {
  code: PlanCode;
  badge: string;
  name: string;
  tagline: string;
  popular?: boolean;
  supportedCycles: BillingCycle[];
  pricing: Partial<Record<BillingCycle, PlanCyclePricing>>;
  monthlyPriceVnd: number;
  quarterlyPriceVnd: number | null;
  yearlyPriceVnd: number;
  limits: {
    maxBots: number;
    maxProducts: number;
    maxStaff: number;
    maxOrdersPerMonth: number;
  };
  entitlements: PlanEntitlements;
  features: PlanFeatureItem[];
}

export const SUBSCRIPTION_PLANS: SubscriptionPlanMeta[] = [
  {
    code: 'BASIC',
    badge: 'B',
    name: 'BASIC',
    tagline: 'Đầy đủ các tính năng để bắt đầu kinh doanh!',
    supportedCycles: ['MONTHLY', 'QUARTERLY', 'YEARLY'],
    pricing: {
      MONTHLY: {
        cycle: 'MONTHLY',
        label: '1 tháng',
        priceVnd: 100000,
        durationDays: 30,
      },
      QUARTERLY: {
        cycle: 'QUARTERLY',
        label: '3 tháng',
        priceVnd: 270000,
        durationDays: 90,
        savingsBadge: '-10%',
      },
      YEARLY: {
        cycle: 'YEARLY',
        label: '1 năm',
        priceVnd: 960000,
        durationDays: 365,
        savingsBadge: '-20%',
      },
    },
    monthlyPriceVnd: 100000,
    quarterlyPriceVnd: 270000,
    yearlyPriceVnd: 960000,
    limits: {
      maxBots: 2,
      maxProducts: 99999,
      maxStaff: 5,
      maxOrdersPerMonth: 999999,
    },
    entitlements: {
      duplicateCheck: true,
      botUiCustomization: true,
      warrantyTickets: true,
      broadcastAndRestock: true,
      staffPermissions: true,
      customerGroupsAndPoints: true,
      auditAndCsvExport: true,
      builtInBankReconciliation: false,
      prioritySupport: false,
    },
    features: [
      { key: 'bots', label: 'Quản lý bot', included: true, note: 'Tối đa 2 bot' },
      { key: 'products', label: 'Quản lý sản phẩm', included: true },
      { key: 'duplicate_check', label: 'Kiểm tra trùng tài khoản khi nhập kho', included: true },
      { key: 'categories', label: 'Quản lý danh mục', included: true },
      { key: 'bot_ui', label: 'Tùy biến giao diện và bố cục nút Bot', included: true },
      { key: 'orders', label: 'Quản lý đơn hàng', included: true },
      { key: 'tickets', label: 'Tạo ticket Báo lỗi & Bảo hành', included: true },
      { key: 'promotions', label: 'Khuyến mãi', included: true },
      { key: 'flash_sale', label: 'Flash sale theo sản phẩm', included: true },
      { key: 'wholesale', label: 'Ưu đãi mua sỉ theo sản phẩm', included: true },
      { key: 'preorder', label: 'Đặt hàng trước', included: true },
      {
        key: 'broadcast',
        label: 'Thông báo cho khách hàng, thông báo khi hàng về,...',
        included: true,
        note: 'Gửi thông báo khi có hàng mới, thông báo khuyến mãi,...',
      },
      { key: 'loyalty', label: 'Điểm thưởng, giới thiệu bạn bè', included: true },
      {
        key: 'reseller_connect',
        label: 'Tích hợp đấu nối đại lý cùng hệ thống và ngoài hệ thống',
        included: true,
        note: 'Hỗ trợ đấu nối miễn phí các bot cùng hệ thống và 1 bot/api ngoài hệ thống.',
      },
      { key: 'marketplace_escrow', label: 'Chợ mua bán và ví trung gian VND', included: true },
      {
        key: 'bank_reconciliation',
        label: 'Tích hợp sẵn API đối soát thanh toán ngân hàng',
        included: false,
        note: 'Sẽ cần thuê thêm API từ nguồn ngoài như: Sepay, Pay2S, ThueapiBank.com,...',
      },
      { key: 'bot_config', label: 'Cài đặt cấu hình bot', included: true },
      {
        key: 'payment_methods',
        label: 'Hỗ trợ thanh toán VND, USDT Binance cho khách hàng',
        included: true,
      },
    ],
  },
  {
    code: 'PREMIUM',
    badge: 'P',
    name: 'PREMIUM',
    tagline:
      'Gói nâng cao, ưu tiên hỗ trợ và phát triển thêm tính năng mới nếu bạn có nhu cầu!',
    popular: true,
    supportedCycles: ['MONTHLY', 'QUARTERLY', 'YEARLY'],
    pricing: {
      MONTHLY: {
        cycle: 'MONTHLY',
        label: '1 tháng',
        priceVnd: 120000,
        durationDays: 30,
      },
      QUARTERLY: {
        cycle: 'QUARTERLY',
        label: '3 tháng',
        priceVnd: 324000,
        durationDays: 90,
        savingsBadge: '-10%',
      },
      YEARLY: {
        cycle: 'YEARLY',
        label: '1 năm',
        priceVnd: 1152000,
        durationDays: 365,
        savingsBadge: '-20%',
      },
    },
    monthlyPriceVnd: 120000,
    quarterlyPriceVnd: 324000,
    yearlyPriceVnd: 1152000,
    limits: {
      maxBots: 999,
      maxProducts: 99999,
      maxStaff: 999,
      maxOrdersPerMonth: 999999,
    },
    entitlements: {
      duplicateCheck: true,
      botUiCustomization: true,
      warrantyTickets: true,
      broadcastAndRestock: true,
      staffPermissions: true,
      customerGroupsAndPoints: true,
      auditAndCsvExport: true,
      builtInBankReconciliation: true,
      prioritySupport: true,
    },
    features: [
      { key: 'bots', label: 'Quản lý bot', included: true, note: 'Không giới hạn' },
      { key: 'products', label: 'Quản lý sản phẩm', included: true },
      { key: 'duplicate_check', label: 'Kiểm tra trùng tài khoản khi nhập kho', included: true },
      { key: 'categories', label: 'Quản lý danh mục', included: true },
      { key: 'bot_ui', label: 'Tùy biến giao diện và bố cục nút Bot', included: true },
      { key: 'orders', label: 'Quản lý đơn hàng', included: true },
      { key: 'tickets', label: 'Tạo ticket Báo lỗi & Bảo hành', included: true },
      { key: 'promotions', label: 'Khuyến mãi', included: true },
      { key: 'flash_sale', label: 'Flash sale theo sản phẩm', included: true },
      { key: 'wholesale', label: 'Ưu đãi mua sỉ theo sản phẩm', included: true },
      { key: 'preorder', label: 'Đặt hàng trước', included: true },
      {
        key: 'broadcast',
        label: 'Thông báo cho khách hàng, thông báo khi hàng về,...',
        included: true,
        note: 'Gửi thông báo khi có hàng mới, thông báo khuyến mãi,...',
      },
      { key: 'loyalty', label: 'Điểm thưởng, giới thiệu bạn bè', included: true },
      {
        key: 'reseller_connect',
        label: 'Tích hợp đấu nối đại lý cùng hệ thống và ngoài hệ thống',
        included: true,
        note: 'Hỗ trợ đấu nối miễn phí các bot cùng hệ thống và 5 bot/api ngoài hệ thống.',
      },
      { key: 'marketplace_escrow', label: 'Chợ mua bán và ví trung gian VND', included: true },
      {
        key: 'bank_reconciliation',
        label: 'Tích hợp sẵn API đối soát thanh toán ngân hàng',
        included: true,
        note: 'Đã tích hợp sẵn 1 hệ thống quản lý, tự động xử lý nhận tiền, đơn hàng mà không cần phải thuê thêm từ bên ngoài. An toàn, bảo mật!',
      },
      { key: 'bot_config', label: 'Cài đặt cấu hình bot', included: true },
      {
        key: 'payment_methods',
        label: 'Hỗ trợ thanh toán VND, USDT Binance cho khách hàng',
        included: true,
      },
    ],
  },
  {
    code: 'LITE',
    badge: 'L',
    name: 'LITE',
    tagline: 'Phù hợp cho nhu cầu cơ bản, ít tùy biến hoặc muốn trải nghiệm!',
    supportedCycles: ['MONTHLY', 'YEARLY'],
    pricing: {
      MONTHLY: {
        cycle: 'MONTHLY',
        label: '1 tháng',
        priceVnd: 50000,
        durationDays: 30,
      },
      YEARLY: {
        cycle: 'YEARLY',
        label: '1 năm',
        priceVnd: 480000,
        durationDays: 365,
        savingsBadge: '-20%',
      },
    },
    monthlyPriceVnd: 50000,
    quarterlyPriceVnd: null,
    yearlyPriceVnd: 480000,
    limits: {
      maxBots: 1,
      maxProducts: 100,
      maxStaff: 1,
      maxOrdersPerMonth: 1000,
    },
    entitlements: {
      duplicateCheck: false,
      botUiCustomization: false,
      warrantyTickets: false,
      broadcastAndRestock: true,
      staffPermissions: false,
      customerGroupsAndPoints: false,
      auditAndCsvExport: false,
      builtInBankReconciliation: false,
      prioritySupport: false,
    },
    features: [
      { key: 'bots', label: 'Quản lý bot', included: true, note: 'Tối đa 1 bot' },
      { key: 'products', label: 'Quản lý sản phẩm', included: true },
      { key: 'duplicate_check', label: 'Kiểm tra trùng tài khoản khi nhập kho', included: false },
      { key: 'categories', label: 'Quản lý danh mục', included: true },
      { key: 'bot_ui', label: 'Tùy biến giao diện và bố cục nút Bot', included: false },
      { key: 'orders', label: 'Quản lý đơn hàng', included: true },
      { key: 'tickets', label: 'Tạo ticket Báo lỗi & Bảo hành', included: false },
      { key: 'promotions', label: 'Khuyến mãi', included: false },
      { key: 'flash_sale', label: 'Flash sale theo sản phẩm', included: false },
      { key: 'wholesale', label: 'Ưu đãi mua sỉ theo sản phẩm', included: false },
      { key: 'preorder', label: 'Đặt hàng trước', included: false },
      {
        key: 'broadcast',
        label: 'Thông báo cho khách hàng, thông báo khi hàng về,...',
        included: true,
        note: 'Gửi thông báo khi có hàng mới, thông báo khuyến mãi,...',
      },
      { key: 'loyalty', label: 'Điểm thưởng, giới thiệu bạn bè', included: false },
      {
        key: 'reseller_connect',
        label: 'Tích hợp đấu nối đại lý cùng hệ thống và ngoài hệ thống',
        included: false,
      },
      { key: 'marketplace_escrow', label: 'Chợ mua bán và ví trung gian VND', included: false },
      {
        key: 'bank_reconciliation',
        label: 'Tích hợp sẵn API đối soát thanh toán ngân hàng',
        included: false,
        note: 'Sẽ cần thuê thêm API từ nguồn ngoài như: Sepay, Pay2S, ThueapiBank.com,...',
      },
      { key: 'bot_config', label: 'Cài đặt cấu hình bot', included: true },
      {
        key: 'payment_methods',
        label: 'Hỗ trợ thanh toán VND, USDT Binance cho khách hàng',
        included: true,
      },
    ],
  },
];

export const PLAN_LABELS: Record<string, string> = {
  LITE: 'LITE',
  BASIC: 'BASIC',
  PREMIUM: 'PREMIUM',
  // Legacy plan codes kept for historical audit logs
  FREE: 'LITE (cũ: Cơ bản)',
  PRO: 'BASIC (cũ: Chuyên nghiệp)',
  ENTERPRISE: 'PREMIUM (cũ: Doanh nghiệp)',
};

export const BILLING_CYCLE_LABELS: Record<string, string> = {
  MONTHLY: '1 tháng (30 ngày)',
  QUARTERLY: '3 tháng (90 ngày)',
  YEARLY: '1 năm (365 ngày)',
};

export function normalizePlanCode(raw?: string | null): PlanCode {
  const upper = (raw ?? '').trim().toUpperCase();
  if (upper === 'LITE' || upper === 'FREE') return 'LITE';
  if (upper === 'PREMIUM' || upper === 'ENTERPRISE') return 'PREMIUM';
  if (upper === 'BASIC' || upper === 'PRO') return 'BASIC';
  return 'BASIC';
}

export function normalizeBillingCycle(
  raw?: string | null,
  planCode?: PlanCode,
): BillingCycle {
  const upper = (raw ?? '').trim().toUpperCase();
  if (upper === 'YEARLY') return 'YEARLY';
  if (upper === 'QUARTERLY') {
    return planCode === 'LITE' ? 'MONTHLY' : 'QUARTERLY';
  }
  return 'MONTHLY';
}

export function getSubscriptionPlan(code?: string | null): SubscriptionPlanMeta {
  const normalized = normalizePlanCode(code);
  return (
    SUBSCRIPTION_PLANS.find((p) => p.code === normalized) ??
    SUBSCRIPTION_PLANS[0]
  );
}

export function getPlanCyclePricing(
  plan: SubscriptionPlanMeta,
  cycle: BillingCycle,
): PlanCyclePricing {
  const effectiveCycle = plan.supportedCycles.includes(cycle)
    ? cycle
    : plan.supportedCycles[0];
  return (
    plan.pricing[effectiveCycle] ??
    plan.pricing.MONTHLY ?? {
      cycle: 'MONTHLY',
      label: '1 tháng',
      priceVnd: plan.monthlyPriceVnd,
      durationDays: 30,
    }
  );
}
export * from './product-settings';
