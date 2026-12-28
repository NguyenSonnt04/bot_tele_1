import { englishQuickMenu } from './shop-language';
import { Keyboard } from 'grammy';
import type { BotUiConfig } from '@bot/shared';

export function quickMenu(ui: BotUiConfig, english: boolean) {
  const labels = english ? englishQuickMenu : ui;
  const keyboard = new Keyboard().resized().persistent();
  const actions = new Map<string, 'shop' | 'orders' | 'deposit' | 'warranty'>();
  function add(action: 'shop' | 'orders' | 'deposit' | 'warranty', label: string) {
    const text = label.replace(/\{\{\d{1,20}\}\}/g, '').trim().slice(0, 62);
    if (!text || actions.has(text)) return;
    keyboard.text(text);
    actions.set(text, action);
  }
  add('shop', labels.shopBtnLabel);
  if (ui.showOrdersBtn) add('orders', labels.ordersBtnLabel);
  if (ui.showDepositBtn || ui.showWarrantyBtn) keyboard.row();
  if (ui.showDepositBtn) add('deposit', labels.depositBtnLabel);
  if (ui.showWarrantyBtn) add('warranty', labels.warrantyBtnLabel);
  return { keyboard, actions };
}
