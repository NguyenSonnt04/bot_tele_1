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

export interface BotUiConfig {
  welcomeMessage: string;
  paymentGuide: string;
  deliveryTemplate: string;
  supportContact: string;
}

export const DEFAULT_BOT_UI_CONFIG: BotUiConfig = {
  welcomeMessage:
    '🛒 Dưới đây là danh sách các danh mục sản phẩm của chúng tôi:\nVui lòng chọn danh mục bạn muốn xem 👇',
  paymentGuide:
    'Vui lòng kiểm tra thông tin đơn hàng. Sau khi xác nhận thanh toán, hệ thống sẽ gửi tài khoản tự động ngay lập tức.',
  deliveryTemplate:
    '✅ Đơn hàng {{orderCode}} đã hoàn tất!\nSản phẩm: {{productName}}\nHạn bảo hành: {{warrantyInfo}}\n\nThông tin tài khoản:\n{{credentials}}',
  supportContact: 'Liên hệ hỗ trợ qua nút Bảo hành / Hỗ trợ ngay trên menu.',
};

export function formatVnd(amount: number | bigint | string): string {
  const numeric = typeof amount === 'bigint' ? Number(amount) : Number(amount);
  if (!Number.isFinite(numeric)) return '0đ';
  return `${Math.trunc(numeric).toLocaleString('en-US')}đ`;
}
