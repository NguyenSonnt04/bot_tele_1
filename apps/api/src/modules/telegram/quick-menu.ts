import { Keyboard } from 'grammy';
import type { BotUiConfig } from '@bot/shared';

export function quickMenu(ui: BotUiConfig, english: boolean) {
  const keyboard = new Keyboard().resized().persistent();
  const actions = new Map<string, 'shop' | 'orders' | 'deposit' | 'warranty'>();
  function add(action: 'shop' | 'orders' | 'deposit' | 'warranty', label: string, en: string) {
    const text = (english ? en : label).replace(/\{\{\d{1,20}\}\}/g, '').trim().slice(0, 62);
    if (!text || actions.has(text)) return;
    keyboard.text(text);
    actions.set(text, action);
  }
  add('shop', ui.shopBtnLabel, '🛒 Shop');
  if (ui.showOrdersBtn) add('orders', ui.ordersBtnLabel, '📦 My Orders');
  if (ui.showDepositBtn || ui.showWarrantyBtn) keyboard.row();
  if (ui.showDepositBtn) add('deposit', ui.depositBtnLabel, '💳 Deposit');
  if (ui.showWarrantyBtn) add('warranty', ui.warrantyBtnLabel, '📝 Report & Warranty');
  return { keyboard, actions };
}
