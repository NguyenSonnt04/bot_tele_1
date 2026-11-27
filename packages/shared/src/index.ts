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
    '🛒 Dưới đây là danh sách các danh mục sản phẩm của chúng tôi:\nVui lòng chọn danh mục bạn muốn xem 👇',
  mainMenuColumns: 2,
  showFeaturedOnMain: true,
  featuredPrefix: '⭐',

  // 2. Quick actions
  showOrdersBtn: true,
  ordersBtnLabel: '📦 Đơn của tôi',
  showWarrantyBtn: true,
  warrantyBtnLabel: '🛠 Bảo hành',
  showRefreshBtn: true,
  refreshBtnLabel: '🔄 Làm mới',
  showHomeBtn: true,
  homeBtnLabel: '🏠 Menu chính',
  customQuickButtons: [],
  supportContact: 'Liên hệ hỗ trợ qua nút Bảo hành / Hỗ trợ ngay trên menu.',

  // 3. Danh mục
  categoryHeaderTemplate: '{{icon}}{{name}}\nChọn sản phẩm bạn muốn mua:',
  subCategoryColumns: 2,
  backCategoryLabel: '⬅️ Quay lại',
  emptyCategoryText: 'Hiện chưa có sản phẩm nào trong danh mục này.',

  // 4. Sản phẩm
  productButtonTemplate: '{{name}} · {{price}} {{stock}}',
  stockAvailableLabel: '(Còn {{count}})',
  stockInfiniteLabel: '(Còn ∞)',
  stockOutLabel: '(Hết hàng)',
  hideOutOfStock: false,

  // 5. Chi tiết sản phẩm
  productDetailTemplate:
    '{{name}}\n💰 Giá: {{price}}\n📦 Kho: {{stock}}\n🛡 Bảo hành: {{warranty}}\n\n{{description}}',
  buyButtonPrefix: '🛒 Mua',
  restockButtonLabel: '🔔 Báo cho tôi khi có hàng',
  paymentGuide:
    'Vui lòng kiểm tra thông tin đơn hàng. Sau khi xác nhận thanh toán, hệ thống sẽ gửi tài khoản tự động ngay lập tức.',
  deliveryTemplate:
    '✅ Đơn hàng {{orderCode}} đã hoàn tất!\nSản phẩm: {{productName}}\nHạn bảo hành: {{warrantyInfo}}\n\nThông tin tài khoản:\n{{credentials}}',
};

export function mergeBotUiConfig(raw?: Partial<BotUiConfig> | null): BotUiConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ...DEFAULT_BOT_UI_CONFIG,
    ...src,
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

export function formatVnd(amount: number | bigint | string): string {
  const numeric = typeof amount === 'bigint' ? Number(amount) : Number(amount);
  if (!Number.isFinite(numeric)) return '0đ';
  return `${Math.trunc(numeric).toLocaleString('en-US')}đ`;
}
