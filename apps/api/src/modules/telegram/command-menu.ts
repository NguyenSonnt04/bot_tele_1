import type { Api } from 'grammy';
import { mergeBotUiConfig, type BotUiConfig } from '@bot/shared';

export function shopCommands(ui: BotUiConfig, english = false) {
  const commands = [
    { command: 'start', description: english ? 'Open bot' : 'Trang chủ' },
    { command: 'catalog', description: english ? 'Catalog' : 'Mua hàng' },
    { command: 'menu', description: english ? 'Main menu' : 'Menu chính' },
    { command: 'search', description: english ? 'Search products' : 'Tìm sản phẩm' },
  ];
  if (ui.showOrdersBtn) commands.push({ command: 'orders', description: english ? 'My orders' : 'Đơn hàng của tôi' });
  if (ui.showDepositBtn) commands.push({ command: 'deposit', description: english ? 'Deposit' : 'Nạp tiền' });
  if (ui.showWarrantyBtn) commands.push({ command: 'support', description: english ? 'Support and warranty' : 'Hỗ trợ và bảo hành' });
  return commands;
}

export async function registerCommandMenu(api: Pick<Api, 'setMyCommands' | 'setChatMenuButton'>, raw: unknown) {
  const ui = mergeBotUiConfig(raw as Partial<BotUiConfig> | null);
  const scope = { type: 'all_private_chats' } as const;
  await Promise.all([
    api.setMyCommands(shopCommands(ui), { scope }),
    api.setMyCommands(shopCommands(ui, true), { scope, language_code: 'en' }),
    api.setChatMenuButton({ menu_button: { type: 'commands' } }),
  ]);
}
