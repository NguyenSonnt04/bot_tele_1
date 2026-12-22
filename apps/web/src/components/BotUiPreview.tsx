import { type ReactNode } from 'react';
import { categoryHeaderParts, formatVnd, productDetailParts, type BotUiConfig } from '@bot/shared';
import { ChevronLeft, ExternalLink, MoreVertical, Paperclip, SendHorizontal } from 'lucide-react';
import { TelegramLogo } from './ui';
import { Button } from './ui/button';

export type StudioTab = 'main' | 'quick' | 'category' | 'product' | 'detail';
export type CategoryView = 'catalog' | 'children' | 'empty';

interface PreviewProps {
  ui: BotUiConfig;
  bot: { name: string; username: string | null; channelUrl?: string };
  tab: StudioTab;
  navigate: (tab: StudioTab) => void;
  categoryView: CategoryView;
  onCategoryView: (view: CategoryView) => void;
}

function rows<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

function Key({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  const style =
    'min-w-0 flex-1 truncate rounded-lg bg-[#567168] px-2 py-1.5 text-center text-xs font-medium text-white dark:bg-[#2a3e50]';
  return onClick ? (
    <Button
      type="button"
      onClick={onClick}
      variant="ghost"
      className={
        style + ' h-auto cursor-pointer hover:bg-[#405b52] hover:text-white dark:hover:bg-[#38526a]'
      }
    >
      <span className="truncate">{children}</span>
    </Button>
  ) : (
    <span className={style}>{children}</span>
  );
}

function Message({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-2xl rounded-bl-sm bg-white px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap text-foreground shadow-xs [overflow-wrap:anywhere] dark:bg-[#182533] dark:text-slate-100">
      {children}
      <div className="mt-1 text-right text-[11px] text-muted-foreground">11:02</div>
    </div>
  );
}

function keyboardRow(items: ReactNode[]) {
  return items.some(Boolean) ? <div className="flex gap-1.5">{items}</div> : null;
}

export function BotUiPreview({ ui, bot, tab, navigate, categoryView, onCategoryView }: PreviewProps) {
  const channel = bot.channelUrl?.replace(/^https?:\/\//i, '') || '';
  const body = (tab === 'category' ? ui.shopCatalogMessage : ui.welcomeMessage).replaceAll(
    '{{channelUrl}}',
    () => channel,
  );
  const raw = ui.channelNotice.trim();
  const notice = raw.includes('{{channelUrl}}')
    ? channel && !body.includes(channel)
      ? raw.replaceAll('{{channelUrl}}', () => channel)
      : ''
    : body.includes(raw)
      ? ''
      : raw;
  const catalog = categoryView === 'catalog';
  const home = <Key onClick={() => navigate('main')}>{ui.homeBtnLabel}</Key>;
  const refresh = ui.showRefreshBtn && <Key>{ui.refreshBtnLabel}</Key>;
  const available = ui.stockAvailableLabel.replaceAll('{{count}}', '18');
  const price = (amount: number) => formatVnd(amount, ui.currencyLabel);
  const product = (name: string, amount: number, stock: string) =>
    ui.productButtonTemplate
      .replaceAll('{{name}}', name)
      .replaceAll('{{price}}', price(amount))
      .replaceAll('{{stock}}', () => stock);
  const categoryHeader = (name: string) =>
    categoryHeaderParts(ui.categoryHeaderTemplate, name).map((part, i) =>
      part.bold ? <strong key={i}>{part.text}</strong> : part.text,
    );

  return (
    <div className="flex max-h-[calc(100dvh-11rem)] min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-sm max-lg:h-full max-lg:max-h-none dark:bg-[#17212b]">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border px-3.5 py-2.5">
        <ChevronLeft className="size-4 text-muted-foreground" />
        <TelegramLogo className="size-8 shrink-0" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-xs font-semibold">{bot.name}</div>
          <div className="truncate text-[11px] text-muted-foreground">
            {bot.username ? '@' + bot.username : 'bot'}
          </div>
        </div>
        <MoreVertical className="size-4 text-muted-foreground" />
      </div>
      <div
        key={tab + categoryView}
        className="thin-scroll min-h-0 flex-1 overflow-y-auto bg-[#e3eee8] p-3.5 lg:flex-auto dark:bg-[#101d28]"
      >
        <div className="mb-3 flex justify-center">
          <span className="rounded-full bg-[#536f65]/85 px-2.5 py-0.5 text-[11px] text-white">
            Hôm nay
          </span>
        </div>
        {(tab === 'main' || tab === 'quick') && (
          <div className="mb-2 flex justify-end">
            <div className="flex items-end gap-1.5 rounded-2xl rounded-br-sm bg-[#effdde] px-3 py-1.5 text-xs text-foreground shadow-xs dark:bg-[#2b5278] dark:text-white">
              /start
              <span className="text-[11px] text-muted-foreground dark:text-slate-300">11:01 ✓✓</span>
            </div>
          </div>
        )}
        <div className="max-w-[96%] space-y-1.5">
          {(tab === 'main' || tab === 'quick') && (
            <>
              <Message>
                <div className="mb-2 font-semibold">{ui.shopName || bot.name}</div>
                {body}
                {notice && <div className="mt-2.5">{notice}</div>}
                {ui.showBalanceOnMain && (
                  <div className="mt-2.5">
                    =====================
                    <br />
                    💲 Số dư hiện tại: <strong>1,857,000 {ui.currencyLabel}</strong>
                  </div>
                )}
              </Message>
              <div className="flex gap-1.5">
                <Key onClick={() => navigate('category')}>{ui.shopBtnLabel}</Key>
                {ui.showOrdersBtn && <Key>{ui.ordersBtnLabel}</Key>}
              </div>
              {keyboardRow([
                ui.showDepositBtn && <Key key="deposit">{ui.depositBtnLabel}</Key>,
                ui.showLanguageBtn && <Key key="language">{ui.languageBtnLabel}</Key>,
              ])}
              {keyboardRow([
                ui.showGuideBtn && <Key key="guide">{ui.guideBtnLabel}</Key>,
                ui.showSupportBtn && <Key key="support">{ui.supportBtnLabel}</Key>,
              ])}
              {keyboardRow([
                ui.showWarrantyBtn && <Key key="warranty">{ui.warrantyBtnLabel}</Key>,
                ui.showApiBtn && <Key key="api">{ui.apiBtnLabel}</Key>,
              ])}
              {ui.showReferralBtn && (
                <div className="flex">
                  <Key>{ui.referralBtnLabel}</Key>
                </div>
              )}
              {rows(ui.customQuickButtons, 2).map((row, index) => (
                <div key={index} className="flex gap-1.5">
                  {row.map((button, i) => (
                    <Key key={i}>
                      <ExternalLink className="mr-1 inline size-3" />
                      {button.label || 'Nút liên kết'}
                    </Key>
                  ))}
                </div>
              ))}
            </>
          )}
          {tab === 'category' && (
            <>
              <Message>
                {catalog ? (
                  <>
                    {body}
                    {notice && <div className="mt-2.5">{notice}</div>}
                  </>
                ) : (
                  categoryHeader('Tài khoản AI')
                )}
                {categoryView === 'empty' && <div className="mt-2.5">{ui.emptyCategoryText}</div>}
              </Message>
              {categoryView !== 'empty' &&
                rows(
                  catalog
                    ? ['Tài khoản AI', 'Giải trí', 'Học tập', 'Công việc']
                    : ['ChatGPT', 'Midjourney', 'Claude'],
                  catalog ? ui.mainMenuColumns : ui.subCategoryColumns,
                ).map((row, i) => (
                  <div key={i} className="flex gap-1.5">
                    {row.map((name) => (
                      <Key
                        key={name}
                        onClick={() => (catalog ? onCategoryView('children') : navigate('product'))}
                      >
                        {name}
                      </Key>
                    ))}
                  </div>
                ))}
              {catalog && ui.showFeaturedOnMain && (
                <div className="flex">
                  <Key onClick={() => navigate('detail')}>
                    {ui.featuredPrefix} {product('ChatGPT Business', 45000, available)}
                  </Key>
                </div>
              )}
              <div className="flex gap-1.5">
                {!catalog && <Key onClick={() => onCategoryView('catalog')}>{ui.backCategoryLabel}</Key>}
                {refresh}
                {home}
              </div>
            </>
          )}
          {tab === 'product' && (
            <>
              <Message>{categoryHeader('ChatGPT')}</Message>
              <div className="flex">
                <Key onClick={() => navigate('detail')}>
                  {product('ChatGPT Business BH2D', 45000, available)}
                </Key>
              </div>
              <div className="flex">
                <Key onClick={() => navigate('detail')}>
                  {product('Tài liệu Prompt Pro', 19000, ui.stockInfiniteLabel)}
                </Key>
              </div>
              {!ui.hideOutOfStock && (
                <div className="flex">
                  <Key onClick={() => navigate('detail')}>
                    {product('ChatGPT Team 1 Tháng', 99000, ui.stockOutLabel)}
                  </Key>
                </div>
              )}
              <div className="flex gap-1.5">
                <Key onClick={() => navigate('category')}>{ui.backCategoryLabel}</Key>
                {refresh}
                {home}
              </div>
            </>
          )}
          {tab === 'detail' && (
            <>
              <Message>
                {productDetailParts(ui.productDetailTemplate, {
                  emoji: '🛍️',
                  name: 'ChatGPT Business BH2D',
                  price: price(45000),
                  stock: available,
                  remaining: '18 sản phẩm',
                  sold: '124',
                  warranty: 'BH2D (48h)',
                  description: 'Tài khoản cấp riêng qua Gmail, giao tự động ngay sau khi thanh toán.',
                }).map((part, i) => (part.bold ? <strong key={i}>{part.text}</strong> : part.text))}
              </Message>
              <div className="flex">
                <Key>
                  {ui.buyButtonPrefix === 'Mua' ? '💳 Mua ngay' : ui.buyButtonPrefix || '💳 Mua ngay'}
                </Key>
              </div>
              <div className="flex gap-1.5">
                <Key onClick={() => navigate('product')}>{ui.backCategoryLabel}</Key>
                {home}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
        <Button
          variant="ghost"
          size="xs"
          className="cursor-pointer rounded-full bg-sky-500/10 text-sky-700 dark:text-sky-300"
          onClick={() => navigate('main')}
        >
          Menu
        </Button>
        <span className="flex-1">Nhắn tin cho bot...</span>
        <Paperclip className="size-3.5" />
        <SendHorizontal className="size-3.5 text-sky-500" />
      </div>
    </div>
  );
}
