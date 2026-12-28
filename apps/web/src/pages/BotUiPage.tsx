import { Input } from '../components/ui/input';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Boxes,
  CreditCard,
  Ellipsis,
  Eye,
  LayoutGrid,
  Loader2,
  MessageSquareText,
  MousePointerClick,
  RotateCcw,
  Save,
  Settings2,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react';
import {
  BotUiButtonIconKey,
  BotUiConfig,
  DEFAULT_BOT_UI_CONFIG,
  matchDefaultPremiumIcons,
  mergeBotUiConfig,
  PlanEntitlements,
} from '@bot/shared';
import { apiFetch } from '../lib/api';
import { pageTitle, SurfaceCard, Toast, ToastState } from '../components/ui';
import {
  ColumnChoice,
  editorInput,
  EditorGuide,
  EditorHeading,
  EditorSection,
  TextField,
  ToggleRow,
  type FieldOptions,
} from '../components/BotUiFields';
import { ButtonRow, QuickButtons } from '../components/BotUiButtons';
import { BotUiPreview, type StudioTab, type CategoryView } from '../components/BotUiPreview';
import { TemplateHistory } from './TemplateHistory';

const STUDIO_TABS: { id: StudioTab; label: string }[] = [
  { id: 'main', label: 'Menu chính' },
  { id: 'quick', label: 'Thao tác nhanh' },
  { id: 'category', label: 'Danh mục' },
  { id: 'product', label: 'Sản phẩm' },
  { id: 'detail', label: 'Chi tiết sản phẩm' },
];

interface BotRecord {
  id: number;
  name: string;
  username: string | null;
  telegramBotId: string | null;
  isActive: boolean;
  pollingRunning?: boolean;
  uiConfigJson: Partial<BotUiConfig> | null;
  channelUrl?: string;
  enableReferrals?: boolean;
}

function cloneBotUiConfig(config: BotUiConfig): BotUiConfig {
  return {
    ...config,
    customQuickButtons: config.customQuickButtons.map((btn) => ({ ...btn })),
    buttonIcons: { ...(config.buttonIcons ?? {}) },
  };
}

function isBotUiConfigEqual(a: BotUiConfig, b: BotUiConfig): boolean {
  if (
    a.welcomeMessage !== b.welcomeMessage ||
    a.shopCatalogMessage !== b.shopCatalogMessage ||
    a.channelNotice !== b.channelNotice ||
    a.showBalanceOnMain !== b.showBalanceOnMain ||
    a.mainMenuColumns !== b.mainMenuColumns ||
    a.showFeaturedOnMain !== b.showFeaturedOnMain ||
    a.featuredPrefix !== b.featuredPrefix ||
    a.shopBtnLabel !== b.shopBtnLabel ||
    a.showDepositBtn !== b.showDepositBtn ||
    a.depositBtnLabel !== b.depositBtnLabel ||
    a.showLanguageBtn !== b.showLanguageBtn ||
    a.languageBtnLabel !== b.languageBtnLabel ||
    a.showGuideBtn !== b.showGuideBtn ||
    a.guideBtnLabel !== b.guideBtnLabel ||
    a.guideMessage !== b.guideMessage ||
    a.showSupportBtn !== b.showSupportBtn ||
    a.supportBtnLabel !== b.supportBtnLabel ||
    a.showApiBtn !== b.showApiBtn ||
    a.apiBtnLabel !== b.apiBtnLabel ||
    a.apiMessage !== b.apiMessage ||
    a.showChannelBtn !== b.showChannelBtn ||
    a.channelBtnLabel !== b.channelBtnLabel ||
    a.showReferralBtn !== b.showReferralBtn ||
    a.referralBtnLabel !== b.referralBtnLabel ||
    a.showOrdersBtn !== b.showOrdersBtn ||
    a.ordersBtnLabel !== b.ordersBtnLabel ||
    a.showWarrantyBtn !== b.showWarrantyBtn ||
    a.warrantyBtnLabel !== b.warrantyBtnLabel ||
    a.showRefreshBtn !== b.showRefreshBtn ||
    a.refreshBtnLabel !== b.refreshBtnLabel ||
    a.showHomeBtn !== b.showHomeBtn ||
    a.homeBtnLabel !== b.homeBtnLabel ||
    a.supportContact !== b.supportContact ||
    a.categoryHeaderTemplate !== b.categoryHeaderTemplate ||
    a.subCategoryColumns !== b.subCategoryColumns ||
    a.backCategoryLabel !== b.backCategoryLabel ||
    a.emptyCategoryText !== b.emptyCategoryText ||
    a.productButtonTemplate !== b.productButtonTemplate ||
    a.stockAvailableLabel !== b.stockAvailableLabel ||
    a.stockInfiniteLabel !== b.stockInfiniteLabel ||
    a.stockOutLabel !== b.stockOutLabel ||
    a.hideOutOfStock !== b.hideOutOfStock ||
    a.productDetailTemplate !== b.productDetailTemplate ||
    a.buyButtonPrefix !== b.buyButtonPrefix ||
    a.restockButtonLabel !== b.restockButtonLabel ||
    a.paymentGuide !== b.paymentGuide ||
    a.deliveryTemplate !== b.deliveryTemplate
  ) {
    return false;
  }

  if (a.customQuickButtons.length !== b.customQuickButtons.length) {
    return false;
  }

  for (let i = 0; i < a.customQuickButtons.length; i += 1) {
    if (
      a.customQuickButtons[i].label !== b.customQuickButtons[i].label ||
      a.customQuickButtons[i].url !== b.customQuickButtons[i].url ||
      (a.customQuickButtons[i].iconEmojiId ?? '') !== (b.customQuickButtons[i].iconEmojiId ?? '')
    ) {
      return false;
    }
  }

  const aIcons = a.buttonIcons ?? {};
  const bIcons = b.buttonIcons ?? {};
  const iconKeys = new Set([...Object.keys(aIcons), ...Object.keys(bIcons)]) as Set<BotUiButtonIconKey>;
  for (const key of iconKeys) {
    if ((aIcons[key] ?? '') !== (bIcons[key] ?? '')) return false;
  }

  return true;
}

export function BotUiPage() {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const botIdParam = searchParams.get('bot_id');

  const { data: bots = [], isLoading } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotRecord[]>('/admin/bots'),
  });

  const { data: me } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () =>
      apiFetch<{
        planCode?: string;
        planEntitlements?: PlanEntitlements;
        isSuperAdmin: boolean;
        permissions?: { botId: number | string; role: string }[];
      }>('/auth/me'),
  });
  const canCustomizeUi = me?.planEntitlements?.botUiCustomization ?? true;

  const activeBot = botIdParam ? bots.find((b) => String(b.id) === botIdParam) : bots[0];
  const canRestore = canCustomizeUi && (me?.isSuperAdmin || me?.permissions?.some(
    permission => String(permission.botId) === String(activeBot?.id) && permission.role === 'OWNER',
  ));

  const { data: customEmojis = [], isFetching: loadingEmojis } = useQuery({
    queryKey: ['bot-custom-emojis', activeBot?.id],
    enabled: Boolean(activeBot?.id),
    staleTime: 30 * 60 * 1000,
    queryFn: () =>
      apiFetch<{ emoji: string; customEmojiId: string }[]>(`/admin/bots/${activeBot!.id}/custom-emojis`),
  });

  const applyDefaultPremiumIcons = () => {
    if (!customEmojis.length) {
      setToast({
        id: Date.now(),
        msg: 'Chưa tải được danh sách icon Premium từ Telegram. Bạn vẫn có thể dán Custom Emoji ID thủ công.',
        tone: 'error',
      });
      return;
    }
    const matchedIcons = matchDefaultPremiumIcons(customEmojis);
    const nextIcons: Partial<Record<BotUiButtonIconKey, string>> = {
      ...(uiDraft.buttonIcons ?? {}),
      ...matchedIcons,
    };
    const matched = Object.keys(matchedIcons).length;
    setUiDraft({ ...uiDraft, buttonIcons: nextIcons });
    setToast({
      id: Date.now(),
      msg: `Đã gắn ${matched} icon Premium mặc định từ Telegram — bấm «Lưu thay đổi» để áp dụng.`,
      tone: 'success',
    });
  };

  const [moreOpen, setMoreOpen] = useState(false);
  const [categoryView, setCategoryView] = useState<CategoryView>('catalog');
  const [studioTab, setStudioTab] = useState<StudioTab>('main');
  const tabStrip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = tabStrip.current;
    const active = strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!strip || !active) return;
    const box = active.getBoundingClientRect();
    const bounds = strip.getBoundingClientRect();
    if (box.left < bounds.left || box.right > bounds.right) {
      strip.scrollLeft += box.left - bounds.left - 12;
    }
  }, [studioTab]);
  const [uiDraft, setUiDraft] = useState<BotUiConfig>(() =>
    cloneBotUiConfig(activeBot ? mergeBotUiConfig(activeBot.uiConfigJson) : DEFAULT_BOT_UI_CONFIG),
  );
  const [savedConfig, setSavedConfig] = useState<BotUiConfig>(() =>
    cloneBotUiConfig(activeBot ? mergeBotUiConfig(activeBot.uiConfigJson) : DEFAULT_BOT_UI_CONFIG),
  );
  const [syncedBotId, setSyncedBotId] = useState<number | null>(() => activeBot?.id ?? null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const handleCloseToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!activeBot || syncedBotId === activeBot.id) return;
    const normalized = mergeBotUiConfig(activeBot.uiConfigJson);
    setUiDraft(cloneBotUiConfig(normalized));
    setSavedConfig(cloneBotUiConfig(normalized));
    setSyncedBotId(activeBot.id);
  }, [activeBot, syncedBotId]);

  const hasChanges =
    !!activeBot && syncedBotId === activeBot.id && !isBotUiConfigEqual(uiDraft, savedConfig);

  const saveMutation = useMutation({
    mutationFn: (payload: BotUiConfig) => {
      if (!activeBot) throw new Error('Chưa chọn Bot');
      return apiFetch(`/admin/bots/${activeBot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          uiConfigJson: Object.fromEntries(
            (Object.keys(payload) as (keyof BotUiConfig)[])
              .filter(
                (key) =>
                  !['shopName', 'currencyLabel', 'welcomeMessageEn'].includes(key) &&
                  JSON.stringify(payload[key]) !== JSON.stringify(savedConfig[key]),
              )
              .map((key) => [key, payload[key]]),
          ),
        }),
      });
    },
    onSuccess: (_data, savedPayload) => {
      setSavedConfig(cloneBotUiConfig(savedPayload));
      qc.invalidateQueries({ queryKey: ['bots'] });
      setToast({
        id: Date.now(),
        msg: 'Đã lưu cấu hình Giao diện Bot — áp dụng ngay trên Telegram',
        tone: 'success',
      });
    },
    onError: (err) =>
      setToast({
        id: Date.now(),
        msg: err instanceof Error ? err.message : 'Lỗi lưu cấu hình',
        tone: 'error',
      }),
  });

  if (isLoading) {
    return <SurfaceCard className="h-64 animate-pulse p-6" />;
  }

  if (!activeBot) {
    return (
      <SurfaceCard className="p-10 text-center space-y-3">
        <p className="text-xs text-muted-foreground">Chưa có Bot nào để cấu hình giao diện.</p>
        <Button asChild size="toolbar" variant="toolbarPrimary">
          <Link to="/admin/bots">Đi tới Quản lý Bot</Link>
        </Button>
      </SurfaceCard>
    );
  }

  function update(patch: Partial<BotUiConfig>) {
    setUiDraft((current) => ({ ...current, ...patch }));
  }

  type TextKey = {
    [K in keyof BotUiConfig]: string extends BotUiConfig[K] ? K : never;
  }[keyof BotUiConfig];
  function field(key: TextKey, label: string, options?: FieldOptions) {
    return (
      <TextField
        label={label}
        value={uiDraft[key]}
        onChange={(value) => update({ [key]: value })}
        {...options}
      />
    );
  }

  const buttonProps = { ui: uiDraft, update, emojis: customEmojis, loading: loadingEmojis };
  function navigate(tab: StudioTab) {
    setStudioTab(tab);
    if (tab === 'category') setCategoryView(studioTab === 'product' ? 'children' : 'catalog');
  }
  const preview = (
    <>
      {studioTab === 'category' && (
        <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Màn hình danh mục">
          {(
            [
              ['catalog', 'Mua hàng'],
              ['children', 'Danh mục con'],
              ['empty', 'Trống'],
            ] as const
          ).map(([view, name]) => (
            <Button
              key={view}
              variant="ghost"
              size="toolbar"
              aria-pressed={categoryView === view}
              onClick={() => setCategoryView(view)}
              className="cursor-pointer px-2 text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
            >
              {name}
            </Button>
          ))}
        </div>
      )}
      <BotUiPreview
        bot={activeBot}
        ui={uiDraft}
        tab={studioTab}
        navigate={navigate}
        categoryView={categoryView}
        onCategoryView={setCategoryView}
      />
    </>
  );
  return (
    <div data-bot-editor className="min-w-0 font-sans text-xs text-foreground">
      <Toast toast={toast} onClose={handleCloseToast} />
      <div
        className={
          '-mx-1 flex flex-wrap items-center justify-between gap-2 bg-white px-1 py-2 dark:bg-[#0f1412] ' +
          (hasChanges ? 'sticky top-14 z-10 shadow-[0_6px_8px_-10px_rgba(0,0,0,0.35)]' : '')
        }
      >
        <h1 className={pageTitle}>Giao diện bot</h1>
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          {canRestore && syncedBotId === activeBot.id && (
            <TemplateHistory key={activeBot.id} botId={String(activeBot.id)} name={activeBot.name}
              dirty={hasChanges} saving={saveMutation.isPending}
              onRestored={config => {
                const normalized = mergeBotUiConfig(config);
                setSavedConfig(cloneBotUiConfig(normalized));
                setUiDraft(cloneBotUiConfig(normalized));
                setToast({ id: Date.now(), msg: 'Đã khôi phục mẫu tin.', tone: 'success' });
              }} />
          )}
          <Dialog>
            <DialogTrigger asChild>
              <Button
                variant="toolbarSecondary"
                size="toolbar"
                className="px-2.5 lg:hidden"
                aria-label="Xem trước trên Telegram"
              >
                <Eye />
                <span className="hidden sm:inline">Xem trước</span>
              </Button>
            </DialogTrigger>
            <DialogContent
              aria-describedby={undefined}
              className="flex h-dvh max-w-none flex-col gap-2 rounded-none border-none p-3 sm:max-w-none lg:h-[90dvh] lg:max-w-md lg:rounded-2xl"
            >
              <DialogTitle className="pr-10 py-1.5">Xem trước trên Telegram</DialogTitle>
              <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col">{preview}</div>
            </DialogContent>
          </Dialog>
          <Popover open={moreOpen} onOpenChange={setMoreOpen}>
            <PopoverTrigger asChild>
              <Button
                size="icon-sm"
                variant="toolbarSecondary"
                className="px-0"
                aria-label="Tuỳ chọn giao diện"
              >
                <Ellipsis />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="grid gap-1 p-1.5">
              <Button asChild variant="ghost" size="toolbar" className="justify-start px-2">
                <Link to={'/admin/bots?bot_id=' + activeBot.id}>
                  <Settings2 />
                  Quản lý bot
                </Link>
              </Button>
              <Button
                variant="ghost"
                size="toolbar"
                className="cursor-pointer justify-start px-2"
                onClick={() => {
                  setUiDraft({
                    ...cloneBotUiConfig(DEFAULT_BOT_UI_CONFIG),
                    shopName: uiDraft.shopName,
                    currencyLabel: uiDraft.currencyLabel,
                    welcomeMessageEn: uiDraft.welcomeMessageEn,
                  });
                  setMoreOpen(false);
                }}
              >
                <RotateCcw />
                Khôi phục mặc định
              </Button>
            </PopoverContent>
          </Popover>
          {hasChanges && (
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={saveMutation.isPending}
              onClick={() => setUiDraft(cloneBotUiConfig(savedConfig))}
              title="Bỏ thay đổi"
              aria-label="Bỏ thay đổi"
              className="cursor-pointer"
            >
              <Undo2 />
            </Button>
          )}
          <Button
            size="toolbar"
            variant="toolbarPrimary"
            disabled={!canCustomizeUi || !hasChanges || saveMutation.isPending}
            onClick={() => saveMutation.mutate(cloneBotUiConfig(uiDraft))}
            title={
              !canCustomizeUi
                ? 'Tính năng yêu cầu gói BASIC hoặc PREMIUM'
                : hasChanges
                  ? 'Áp dụng trên Telegram'
                  : 'Chưa có thay đổi nào để lưu'
            }
            className="rounded-lg max-sm:gap-1 max-sm:px-2.5"
            aria-label={saveMutation.isPending ? 'Đang lưu' : 'Lưu thay đổi'}
          >
            {saveMutation.isPending ? <Loader2 className="animate-spin" /> : <Save />}
            {saveMutation.isPending ? (
              'Đang lưu…'
            ) : (
              <span>
                Lưu<span className="hidden sm:inline"> thay đổi</span>
              </span>
            )}
          </Button>
        </div>
      </div>
      {!canCustomizeUi && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span>
            Gói <strong>LITE</strong> chỉ hỗ trợ giao diện Bot mặc định. Nâng cấp lên gói{' '}
            <strong>BASIC</strong> hoặc <strong>PREMIUM</strong> để lưu tùy biến giao diện và bố cục nút
            Bot.
          </span>
          <Link
            to={`/admin/account/subscription?bot_id=${activeBot.id}`}
            className="inline-flex h-8 items-center rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white transition hover:bg-amber-700"
          >
            Xem gói đăng ký
          </Link>
        </div>
      )}

      <Tabs value={studioTab} onValueChange={(tab) => navigate(tab as StudioTab)} className="mt-1 gap-6">
        <div ref={tabStrip} className="thin-scroll overflow-x-auto border-b border-border">
          <TabsList
            variant="line"
            aria-label="Màn hình bot"
            className="gap-4 p-0 group-data-[orientation=horizontal]/tabs:h-11 sm:gap-7"
          >
            {STUDIO_TABS.map((tab) => (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                className="h-9 flex-none px-0 text-xs font-semibold text-muted-foreground after:bg-primary-500 focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-primary-500/20 focus-visible:outline-none data-[state=active]:text-foreground dark:data-[state=active]:text-foreground"
              >
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,33%)] xl:gap-10 2xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0 space-y-7 lg:border-r lg:border-border lg:pr-6 xl:pr-10">
            <TabsContent value="main" className="space-y-7">
              <EditorSection icon={MessageSquareText} title="Nội dung tin nhắn">
                <div className="space-y-5">
                  {field('welcomeMessage', 'Lời chào (/start)', {
                    multiline: true,
                    tags: ['channelUrl'],
                  })}
                  {field('channelNotice', 'Thông báo kênh', {
                    multiline: true,
                    tags: ['channelUrl'],
                    hint: 'Hiển thị ở menu chính và màn hình mua hàng. Để trống nếu muốn ẩn.',
                  })}
                </div>
              </EditorSection>
              <EditorSection icon={SlidersHorizontal} title="Hiển thị trên menu" tone="settings">
                <ToggleRow
                  label="Hiện số dư"
                  checked={uiDraft.showBalanceOnMain}
                  onChange={(showBalanceOnMain) => update({ showBalanceOnMain })}
                />
                <ToggleRow
                  label="Sản phẩm nổi bật"
                  checked={uiDraft.showFeaturedOnMain}
                  onChange={(showFeaturedOnMain) => update({ showFeaturedOnMain })}
                />
                {uiDraft.showFeaturedOnMain && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2.5 pl-4 text-xs font-semibold">
                    <label htmlFor="featured-prefix">Tiền tố sản phẩm nổi bật</label>
                    <Input
                      id="featured-prefix"
                      className={editorInput + ' w-full sm:w-56'}
                      value={uiDraft.featuredPrefix}
                      onChange={(e) => update({ featuredPrefix: e.target.value })}
                      placeholder="Không bắt buộc"
                    />
                  </div>
                )}
                <ButtonRow
                  {...buttonProps}
                  item={{
                    iconKey: 'shop',
                    labelKey: 'shopBtnLabel',
                    hint: 'Mở danh sách danh mục khi khách bấm nút.',
                  }}
                />
              </EditorSection>
            </TabsContent>
            <TabsContent value="quick" className="space-y-7">
              <QuickButtons {...buttonProps} applyIcons={applyDefaultPremiumIcons} />
              <EditorSection title="Nội dung phản hồi" icon={MessageSquareText}>
                <div className="space-y-5">
                  {field('supportContact', 'Liên hệ hỗ trợ và bảo hành')}
                  {field('guideMessage', 'Hướng dẫn mua hàng', { multiline: true })}
                  {field('apiMessage', 'Thông tin API', { multiline: true })}
                </div>
              </EditorSection>
            </TabsContent>
            <TabsContent value="category" className="space-y-7">
              <EditorSection title="Nội dung danh mục" icon={MessageSquareText}>
                <div className="space-y-5">
                  <div onFocus={() => setCategoryView('catalog')}>
                    {field('shopCatalogMessage', 'Tin nhắn khi khách bấm Mua hàng', {
                      multiline: true,
                      tags: ['channelUrl'],
                    })}
                  </div>
                  <div onFocus={() => setCategoryView('children')}>
                    {field('categoryHeaderTemplate', 'Tiêu đề khi mở danh mục', {
                      multiline: true,
                      tags: ['icon', 'name'],
                    })}
                  </div>
                  <div onFocus={() => setCategoryView('empty')}>
                    {field('emptyCategoryText', 'Thông báo khi danh mục trống')}
                  </div>
                </div>
              </EditorSection>
              <EditorSection title="Bố cục danh mục" icon={LayoutGrid} tone="settings">
                <ColumnChoice
                  label="Số cột danh mục"
                  value={uiDraft.mainMenuColumns}
                  onChange={(mainMenuColumns) => {
                    update({ mainMenuColumns });
                    setCategoryView('catalog');
                  }}
                />
                <ColumnChoice
                  label="Số cột danh mục con"
                  value={uiDraft.subCategoryColumns}
                  onChange={(subCategoryColumns) => {
                    update({ subCategoryColumns });
                    setCategoryView('children');
                  }}
                />
                <div className="pt-5" onFocus={() => setCategoryView('children')}>
                  {field('backCategoryLabel', 'Nút quay lại danh mục cha')}
                </div>
              </EditorSection>
            </TabsContent>
            <TabsContent value="product" className="space-y-7">
              <EditorSection title="Nút sản phẩm" icon={MousePointerClick}>
                {field('productButtonTemplate', 'Tên nút trong danh sách', {
                  tags: ['name', 'price', 'stock'],
                })}
              </EditorSection>
              <EditorSection title="Tình trạng kho" icon={Boxes} tone="settings">
                <div className="space-y-5">
                  {field('stockAvailableLabel', 'Nhãn còn hàng', { tags: ['count'] })}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {field('stockInfiniteLabel', 'Nhãn kho vô hạn')}
                    {field('stockOutLabel', 'Nhãn hết hàng')}
                  </div>
                  <ToggleRow
                    label="Ẩn sản phẩm hết hàng"
                    checked={uiDraft.hideOutOfStock}
                    onChange={(hideOutOfStock) => update({ hideOutOfStock })}
                  />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  Khi sản phẩm vẫn hiển thị, khách có thể đăng ký nhận thông báo lúc có hàng.
                </p>
              </EditorSection>
            </TabsContent>
            <TabsContent value="detail" className="space-y-7">
              <EditorSection title="Nội dung tin nhắn" icon={MessageSquareText}>
                {field('productDetailTemplate', 'Mẫu chi tiết sản phẩm', {
                  multiline: true,
                  tags: [
                    'name',
                    'price',
                    'stock',
                    'remaining',
                    'sold',
                    'emoji',
                    'warranty',
                    'description',
                  ],
                })}
              </EditorSection>
              <EditorSection title="Nút mua hàng" icon={MousePointerClick} tone="settings">
                <div className="grid gap-4 sm:grid-cols-2">
                  {field('buyButtonPrefix', 'Tiền tố nút mua nhanh')}
                  {field('restockButtonLabel', 'Nút đăng ký báo có hàng')}
                </div>
              </EditorSection>
              <EditorSection title="Thanh toán và giao hàng" icon={CreditCard} tone="fulfillment">
                <div className="space-y-5">
                  {field('paymentGuide', 'Hướng dẫn thanh toán', { multiline: true })}
                  {field('deliveryTemplate', 'Tin nhắn giao tài khoản tự động', {
                    multiline: true,
                    tags: ['orderCode', 'productName', 'warrantyInfo', 'credentials'],
                  })}
                </div>
              </EditorSection>
            </TabsContent>
            <EditorGuide />
          </div>
          <aside
            className={'sticky hidden min-w-0 self-start lg:block ' + (hasChanges ? 'top-28' : 'top-20')}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-1">
              <EditorHeading icon={Eye} title="Xem trước trên Telegram" tone="preview" />
              <span className="text-xs text-muted-foreground">Dữ liệu mẫu</span>
            </div>
            {preview}
          </aside>
        </div>
      </Tabs>
    </div>
  );
}
