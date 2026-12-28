export type AdminRole = 'OWNER' | 'INVENTORY' | 'SUPPORT' | 'ACCOUNTANT';

export type StockMode = 'ACCOUNT_POOL' | 'INFINITE' | 'SUPPLIER_API';

// LOGIN and BATCH are kept for clients using the original import API.
export const duplicateCriteria = ['FULL', 'EMAIL', 'FIELD', 'JSON', 'REGEX', 'LOGIN'] as const;
export const duplicateScopes = ['ALL', 'UNSOLD', 'SOLD', 'BATCH'] as const;
export const duplicateActions = ['SKIP', 'ABORT'] as const;

export interface DuplicateOptions {
  duplicateCriterion: (typeof duplicateCriteria)[number];
  duplicateScope: (typeof duplicateScopes)[number];
  duplicateCaseSensitive: boolean;
  duplicateAction: (typeof duplicateActions)[number];
  duplicateDelimiter?: string;
  duplicateFieldIndex?: number;
  duplicateJsonKey?: string;
  duplicatePattern?: string;
}

export const defaultDuplicateOptions: DuplicateOptions = {
  duplicateCriterion: 'FULL',
  duplicateScope: 'ALL',
  duplicateCaseSensitive: true,
  duplicateAction: 'SKIP',
};

export function duplicateConfigError(options: DuplicateOptions): string | undefined {
  switch (options.duplicateCriterion) {
    case 'FIELD':
      if (!options.duplicateDelimiter || options.duplicateDelimiter.length > 32) return 'Nhập dấu phân cách từ 1 đến 32 ký tự.';
      if (!Number.isInteger(options.duplicateFieldIndex) || !options.duplicateFieldIndex ||
        options.duplicateFieldIndex < 1 || options.duplicateFieldIndex > 1000) return 'Số thứ tự trường phải là số nguyên từ 1 đến 1000.';
      break;
    case 'JSON':
      if (!options.duplicateJsonKey?.trim() || options.duplicateJsonKey.length > 128) return 'Nhập key JSON từ 1 đến 128 ký tự.';
      break;
    case 'REGEX':
      if (!options.duplicatePattern?.trim() || options.duplicatePattern.length > 256) return 'Nhập biểu thức chính quy từ 1 đến 256 ký tự.';
      break;
  }
}

export type AccountStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'SOLD'
  | 'WARRANTY_REPLACED'
  | 'DEFECTIVE';

export const adminOrderStatuses = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  COLLECTING_INFO: 'Đang lấy thông tin',
  PROCESSING: 'Đang xử lý',
  PAID: 'Đã thanh toán - chờ hàng',
  FULFILLING: 'Đang cấp hàng',
  DELIVERED: 'Hoàn thành',
  PARTIALLY_DELIVERED: 'Đã giao một phần',
  CHECKING_PAYMENT: 'Đang kiểm tra giao dịch',
  CANCELLED: 'Đã huỷ',
  REFUNDED: 'Đã hoàn tiền',
} as const;

export type AdminOrderStatus = keyof typeof adminOrderStatuses;

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID'
  | 'DELIVERED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'EXCEPTION'
  | 'REFUNDED';

export type PaymentMethod = 'BANK_TRANSFER' | 'POINTS' | 'MANUAL_DEV' | 'BINANCE_USDT';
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
  iconEmojiId?: string;
}

export type BotUiButtonIconKey =
  | 'shop'
  | 'orders'
  | 'deposit'
  | 'language'
  | 'guide'
  | 'support'
  | 'warranty'
  | 'api'
  | 'referral'
  | 'channel'
  | 'refresh'
  | 'home';

export const PREMIUM_ICON_MATCHERS: Record<BotUiButtonIconKey, string[]> = {
  shop: ['🛍', '🛒', '🏪', '💼', '🎁'],
  orders: ['📦', '🧾', '📋', '🗂', '📁'],
  deposit: ['💰', '💵', '💳', '💎', '🏦'],
  language: ['🌐', '🌍', '🌎', '🌏', '🗣'],
  guide: ['❓', '⁉', '📖', '💡', 'ℹ'],
  support: ['💬', '🙋', '🎧', '🤝', '💁', '📞'],
  warranty: ['📝', '🛠', '🔧', '🛡', '⚠'],
  api: ['🔑', '⚙', '🔌', '💻', '🤖'],
  referral: ['🎁', '🎉', '⭐', '🏆', '🤝'],
  channel: ['📢', '📣', '📡', '🔔'],
  refresh: ['🔄', '♻', '⚡'],
  home: ['🏠', '🏡', '📌'],
};

export const DEFAULT_PREMIUM_BUTTON_ICONS: Partial<Record<BotUiButtonIconKey, string>> = {};

export function matchDefaultPremiumIcons(
  stickers: ReadonlyArray<{ emoji?: string; customEmojiId?: string; custom_emoji_id?: string }>,
): Partial<Record<BotUiButtonIconKey, string>> {
  const result: Partial<Record<BotUiButtonIconKey, string>> = {};
  (Object.keys(PREMIUM_ICON_MATCHERS) as BotUiButtonIconKey[]).forEach((key) => {
    const candidates = PREMIUM_ICON_MATCHERS[key];
    for (const candidate of candidates) {
      const found = stickers.find((s) => s.emoji?.startsWith(candidate));
      const id = found?.customEmojiId ?? found?.custom_emoji_id;
      if (id && /^\d{1,20}$/.test(id)) {
        result[key] = id;
        return;
      }
    }
  });
  return { ...result, ...DEFAULT_PREMIUM_BUTTON_ICONS };
}

export interface BotUiConfig {
  // 1. Menu chính
  welcomeMessage: string;
  welcomeMessageEn: string;
  shopCatalogMessage: string;
  channelNotice: string;
  shopName: string;
  currencyLabel: 'đ' | 'VNĐ' | 'VND';
  showBalanceOnMain: boolean;
  mainMenuColumns: 1 | 2 | 3;
  showFeaturedOnMain: boolean;
  featuredPrefix: string;

  // 2. Quick actions
  shopBtnLabel: string;
  showDepositBtn: boolean;
  depositBtnLabel: string;
  showLanguageBtn: boolean;
  languageBtnLabel: string;
  showGuideBtn: boolean;
  guideBtnLabel: string;
  guideMessage: string;
  showSupportBtn: boolean;
  supportBtnLabel: string;
  showApiBtn: boolean;
  apiBtnLabel: string;
  apiMessage: string;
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
  buttonIcons: Partial<Record<BotUiButtonIconKey, string>>;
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
  welcomeMessageEn: '',
  shopName: '',
  currencyLabel: 'đ',
  showBalanceOnMain: true,
  // 1. Menu chính
  welcomeMessage:
    'Chào mừng bạn đến với cửa hàng của chúng tôi!\n\nChúng tôi mang đến trải nghiệm mua sắm trực tuyến nhanh chóng, tiện lợi và đáng tin cậy.\n\nCảm ơn bạn đã tin tưởng và lựa chọn chúng tôi!',
  shopCatalogMessage:
    '🛒 Dưới đây là danh sách các danh mục sản phẩm của chúng tôi:\nVui lòng chọn danh mục bạn muốn xem 👇',
  channelNotice:
    '📢 Theo dõi kênh Telegram để cập nhật thông tin và ưu đãi mới nhất:\n{{channelUrl}}',
  mainMenuColumns: 2,
  showFeaturedOnMain: true,
  featuredPrefix: '',

  // 2. Quick actions
  shopBtnLabel: '🛍️ Mua Hàng',
  showDepositBtn: true,
  depositBtnLabel: '💰 Nạp tiền',
  showLanguageBtn: true,
  languageBtnLabel: '🌐 Chọn ngôn ngữ/Language',
  showGuideBtn: true,
  guideBtnLabel: '⁉️ Hướng dẫn',
  guideMessage:
    'Hướng dẫn mua hàng nhanh:\n\n1. Bấm «🛒 Mua Hàng» để chọn danh mục và sản phẩm cần mua.\n2. Nhập số lượng và chọn phương thức thanh toán (Số dư, VietQR hoặc Binance).\n3. Sau khi thanh toán thành công, hệ thống tự động giao tài khoản ngay lập tức.\n4. Kiểm tra lại đơn hàng bất cứ lúc nào tại mục «📦 Đơn hàng của tôi».\n5. Nếu gặp lỗi sản phẩm, chọn «📝 Báo lỗi & Bảo hành» để được hỗ trợ.',
  showSupportBtn: true,
  supportBtnLabel: '💁 Hỗ trợ',
  showApiBtn: true,
  apiBtnLabel: '🔑 API',
  apiMessage:
    'Tính năng kết nối API giúp đại lý và khách hàng mua hàng tự động.\n\nVui lòng liên hệ bộ phận hỗ trợ để được cấp quyền và nhận tài liệu API.',
  showChannelBtn: true,
  channelBtnLabel: '📣 Kênh thông báo',
  showReferralBtn: true,
  referralBtnLabel: '🎁 Giới thiệu - Đổi thưởng',
  showOrdersBtn: true,
  ordersBtnLabel: '📦 Đơn hàng của tôi',
  showWarrantyBtn: true,
  warrantyBtnLabel: '📝 Báo lỗi & Bảo hành',
  showRefreshBtn: true,
  refreshBtnLabel: 'Làm mới',
  showHomeBtn: true,
  homeBtnLabel: 'Menu chính',
  customQuickButtons: [],
  buttonIcons: {},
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

const LEGACY_WELCOME_MESSAGE =
  'Dưới đây là danh sách các danh mục sản phẩm của chúng tôi.\nVui lòng chọn danh mục bạn muốn xem:';

export function mergeBotUiConfig(raw?: Partial<BotUiConfig> | null): BotUiConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ...DEFAULT_BOT_UI_CONFIG,
    ...src,
    welcomeMessage:
      !src.welcomeMessage || src.welcomeMessage === LEGACY_WELCOME_MESSAGE
        ? DEFAULT_BOT_UI_CONFIG.welcomeMessage
        : src.welcomeMessage,
    ordersBtnLabel:
      !src.ordersBtnLabel || src.ordersBtnLabel === 'Đơn của tôi'
        ? DEFAULT_BOT_UI_CONFIG.ordersBtnLabel
        : src.ordersBtnLabel,
    depositBtnLabel:
      !src.depositBtnLabel || src.depositBtnLabel === '💳 Nạp tiền'
        ? DEFAULT_BOT_UI_CONFIG.depositBtnLabel
        : src.depositBtnLabel,
    warrantyBtnLabel:
      !src.warrantyBtnLabel || src.warrantyBtnLabel === 'Bảo hành'
        ? DEFAULT_BOT_UI_CONFIG.warrantyBtnLabel
        : src.warrantyBtnLabel,
    referralBtnLabel:
      !src.referralBtnLabel || src.referralBtnLabel === '🎁 Mời bạn nhận quà'
        ? DEFAULT_BOT_UI_CONFIG.referralBtnLabel
        : src.referralBtnLabel,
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
          .map((b) => ({
            label: b.label,
            url: b.url,
            ...(typeof b.iconEmojiId === 'string' && /^\d{1,20}$/.test(b.iconEmojiId.trim())
              ? { iconEmojiId: b.iconEmojiId.trim() }
              : {}),
          }))
      : DEFAULT_BOT_UI_CONFIG.customQuickButtons,
    buttonIcons:
      src.buttonIcons && typeof src.buttonIcons === 'object'
        ? Object.fromEntries(
            Object.entries(src.buttonIcons)
              .filter(
                ([, value]) =>
                  typeof value === 'string' && /^\d{1,20}$/.test(value.trim()),
              )
              .map(([key, value]) => [key, (value as string).trim()]),
          )
        : {},
  };
}

export function categoryHeaderParts(template: string, name: string, icon?: string | null) {
  const effectiveIcon = !icon || /^[📁📂]\uFE0F?$/u.test(icon.trim()) ? '🛒' : icon;
  return template.split(/((?:Danh mục: )?\{\{name\}\}|\{\{icon\}\})/g).map(part => {
    if (part.endsWith('{{name}}')) return { text: part.replace('{{name}}', () => name), bold: true };
    return { text: part === '{{icon}}' ? effectiveIcon + ' ' : part, bold: false };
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

export function formatVnd(amount: number | bigint | string, label: BotUiConfig['currencyLabel'] = 'đ'): string {
  const numeric = typeof amount === 'bigint' ? Number(amount) : Number(amount);
  const value = Number.isFinite(numeric) ? Math.trunc(numeric) : 0;
  return value.toLocaleString('en-US') + (label === 'VND' || label === 'VNĐ' ? ' ' + label : 'đ');
}

export const productNoticeTypes = ['RESTOCK', 'SALE', 'CUSTOM'] as const;
export type ProductNoticeType = typeof productNoticeTypes[number];
export interface ProductNotice {
  noticeType?: ProductNoticeType;
  quantity?: number;
  salePriceVnd?: number;
  title?: string;
  message?: string;
}

export function validateProductNotice(notice: ProductNotice, priceVnd: number | bigint) {
  const kind = notice.noticeType ?? 'RESTOCK';
  if (!productNoticeTypes.includes(kind)) return 'Loại thông báo không hợp lệ.';
  if (notice.quantity !== undefined && (kind !== 'RESTOCK' || !Number.isSafeInteger(notice.quantity) || notice.quantity < 0)) {
    return 'Số lượng hàng về phải là số nguyên từ 0 trở lên.';
  }
  if (kind === 'SALE') {
    const price = notice.salePriceVnd;
    if (price === undefined || !Number.isSafeInteger(price) || price <= 0) return 'Nhập giá khuyến mãi nguyên dương.';
    if (price > priceVnd) return 'Giá khuyến mãi không được cao hơn giá sản phẩm.';
  } else if (notice.salePriceVnd !== undefined) return 'Chỉ nhập giá ưu đãi cho tin khuyến mãi.';
  if (notice.title && (kind !== 'CUSTOM' || notice.title.length > 100 || /[\r\n]/.test(notice.title))) {
    return 'Tiêu đề tùy chỉnh chỉ được có một dòng, tối đa 100 ký tự.';
  }
  if (kind === 'CUSTOM' && !notice.message?.trim()) return 'Nhập nội dung thông báo.';
  if ((notice.message?.length ?? 0) > 2000) return 'Nội dung tối đa 2.000 ký tự.';
  return '';
}

export function productNoticeText(
  product: { name: string; priceVnd: number | bigint; stockMode: StockMode; availableCount: number },
  notice: ProductNotice,
  currency?: BotUiConfig['currencyLabel'],
  english = false,
) {
  const tr = (vi: string, en: string) => english ? en : vi;
  const price = formatVnd(product.priceVnd, currency);
  const name = `${tr('Sản phẩm', 'Product')}: ${product.name}`;
  let lines: string[];
  if (notice.noticeType === 'CUSTOM') {
    lines = [notice.title?.trim() || tr('📢 Thông báo', '📢 Announcement'), '', name];
  } else if (notice.noticeType === 'SALE') {
    const sale = notice.salePriceVnd!;
    lines = [tr('🔥 Khuyến mãi', '🔥 Special offer'), '', name];
    if (sale < product.priceVnd) lines.push(`${tr('Giá gốc', 'Original price')}: ${price}`);
    lines.push(`${tr('Giá ưu đãi', 'Sale price')}: ${formatVnd(sale, currency)}`);
  } else {
    const stock = product.stockMode === 'INFINITE' ? '∞' : product.stockMode === 'SUPPLIER_API' ? tr('Theo nhà cung cấp', 'Check availability') : product.availableCount;
    const quantity = notice.quantity ?? stock;
    lines = [quantity === 0 ? tr('🔔 Thông báo hàng về', '🔔 Stock update') : tr('📦 Có hàng mới', '📦 New stock'), '', name, `${tr('Giá', 'Price')}: ${price}`,
      notice.quantity === undefined ? `${tr('Còn lại', 'Available')}: ${stock}` : `${tr('Số lượng', 'Quantity')}: ${notice.quantity.toLocaleString(tr('vi-VN', 'en-GB'))}`];
  }
  if (notice.message?.trim()) lines.push('', notice.message.trim());
  return lines.join('\n');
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
export * from './sale-price';
export * from './vietqr';
