import { DEFAULT_BOT_UI_CONFIG, type BotUiConfig } from '@bot/shared';
import type { OrderStatus } from '@prisma/client';

export const translator = (english: boolean) => (vi: string, en: string) => english ? en : vi;

export const englishQuickMenu = {
  shopBtnLabel: '🛒 Shop', ordersBtnLabel: '📦 My Orders', depositBtnLabel: '💳 Deposit',
  warrantyBtnLabel: '📝 Report & Warranty',
};

export const englishOrderLabels: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Awaiting payment', PAID: 'Paid', DELIVERED: 'Delivered',
  EXPIRED: 'Payment expired', CANCELLED: 'Cancelled', EXCEPTION: 'Under review', REFUNDED: 'Refunded',
};

// Apply English copy only to the view for this customer. Keep the stored
// Vietnamese templates, visibility settings, links and custom icons intact.
export function shopUi(ui: BotUiConfig, english: boolean) {
  const language = { english, tr: translator(english), locale: english ? 'en-GB' : 'vi-VN' };
  if (!english) return { ...ui, ...language };
  return {
    ...ui, ...language,
    currencyLabel: 'VND' as const,
    welcomeMessage: ui.welcomeMessageEn?.trim() || 'Welcome to our shop!\n\nBrowse our products, place an order and track it here in Telegram.\n\nThank you for choosing us!',
    channelNotice: ui.channelNotice?.trim() ? '📢 Follow our Telegram channel for news and special offers:\n{{channelUrl}}' : '',
    shopCatalogMessage: '🛒 Choose a category or product below 👇',
    ...englishQuickMenu,
    languageBtnLabel: '🌐 Language', guideBtnLabel: '⁉️ Guide', supportBtnLabel: '💁 Support',
    apiBtnLabel: '🔑 API', channelBtnLabel: '📣 Announcements', referralBtnLabel: '🎁 Referral & Rewards',
    refreshBtnLabel: 'Refresh', homeBtnLabel: 'Home',
    guideMessage: [
      '1. Open Shop and choose a product.',
      '2. Enter a quantity and select a payment method.',
      '3. Follow the payment instructions. If asked, send your delivery details.',
      '4. Open My Orders to check the status or retrieve your purchase.',
      '5. For help with an order, open Report & Warranty.',
    ].join('\n'),
    supportContact: ui.supportContact?.trim() === DEFAULT_BOT_UI_CONFIG.supportContact
      ? 'Open Report & Warranty to contact the support team.' : ui.supportContact,
    categoryHeaderTemplate: '{{icon}}{{name}}\n\nChoose a product below ⤵️',
    backCategoryLabel: 'Back', emptyCategoryText: 'There are no products in this category yet.',
    productButtonTemplate: DEFAULT_BOT_UI_CONFIG.productButtonTemplate,
    stockAvailableLabel: '({{count}} left)', stockInfiniteLabel: '(Unlimited)', stockOutLabel: '(Out of stock)',
    productDetailTemplate: '{{emoji}} **Product:** {{name}}\n\n{{description}}\n\n💸 Price: {{price}}\n\n📦 Availability: {{stock}}\n🥳 Sold: {{sold}}\n🛠 Warranty: {{warranty}}',
    buyButtonPrefix: '💳 Buy now', restockButtonLabel: 'Notify me when available',
    paymentGuide: 'Check your order details. Delivery starts once payment is confirmed.',
  };
}
