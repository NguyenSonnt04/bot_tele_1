import { Button } from '../components/ui/button';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ExternalLink,
  Loader2,
  MoreVertical,
  Paperclip,
  Plus,
  RotateCcw,
  Save,
  SendHorizontal,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BotUiButtonIconKey,
  BotUiConfig,
  DEFAULT_BOT_UI_CONFIG,
  matchDefaultPremiumIcons,
  mergeBotUiConfig,
  productDetailParts,
  categoryHeaderParts,
  PlanEntitlements,
} from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  PageHeader,
  SurfaceCard,
  TelegramLogo,
  Toast,
  ToastState,
  ToggleSwitch,
} from '../components/ui';

type StudioTab = 'main' | 'quick' | 'category' | 'product' | 'detail';

const STUDIO_TABS: { id: StudioTab; label: string }[] = [
  { id: 'main', label: 'Menu chính' },
  { id: 'quick', label: 'Quick actions' },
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

const STUDIO_INPUT =
  'h-8.5 w-full rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 text-xs text-[#1c2220] placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white';

const STUDIO_TEXTAREA =
  'w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs leading-relaxed text-[#1c2220] placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white';

const TG_BTN_CLS =
  'flex-1 min-w-0 truncate rounded-[9px] bg-[#162721]/42 px-2.5 py-[7px] text-center text-[11.5px] font-medium text-white backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition hover:bg-[#162721]/56 active:scale-[0.99] dark:bg-[#233240]/85 dark:hover:bg-[#2c3f50] cursor-pointer';

function chunkPreview<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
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
    a.showDepositBtn !== b.showDepositBtn || a.depositBtnLabel !== b.depositBtnLabel ||
    a.showLanguageBtn !== b.showLanguageBtn || a.languageBtnLabel !== b.languageBtnLabel ||
    a.showGuideBtn !== b.showGuideBtn || a.guideBtnLabel !== b.guideBtnLabel || a.guideMessage !== b.guideMessage ||
    a.showSupportBtn !== b.showSupportBtn || a.supportBtnLabel !== b.supportBtnLabel ||
    a.showApiBtn !== b.showApiBtn || a.apiBtnLabel !== b.apiBtnLabel || a.apiMessage !== b.apiMessage ||
    a.showChannelBtn !== b.showChannelBtn || a.channelBtnLabel !== b.channelBtnLabel ||
    a.showReferralBtn !== b.showReferralBtn || a.referralBtnLabel !== b.referralBtnLabel ||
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
      }>('/auth/me'),
  });
  const canCustomizeUi = me?.planEntitlements?.botUiCustomization ?? true;

  const activeBot =
    bots.find((b) => String(b.id) === botIdParam) ?? bots[0] ?? null;

  const { data: customEmojis = [], isFetching: loadingEmojis } = useQuery({
    queryKey: ['bot-custom-emojis', activeBot?.id],
    enabled: Boolean(activeBot?.id),
    staleTime: 30 * 60 * 1000,
    queryFn: () =>
      apiFetch<{ emoji: string; customEmojiId: string }[]>(
        `/admin/bots/${activeBot!.id}/custom-emojis`,
      ),
  });

  const [openIconPicker, setOpenIconPicker] = useState<string | null>(null);

  const setButtonIcon = (key: BotUiButtonIconKey, value: string) => {
    const cleaned = value.replace(/[^\d]/g, '').slice(0, 20);
    const nextIcons = { ...(uiDraft.buttonIcons ?? {}) };
    if (cleaned) nextIcons[key] = cleaned;
    else delete nextIcons[key];
    setUiDraft({ ...uiDraft, buttonIcons: nextIcons });
  };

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

  const renderIconPickerGrid = (
    currentId: string,
    onPick: (customEmojiId: string) => void,
  ) => (
    <div className="mt-2 rounded-lg border border-neutral-200 bg-white p-2 dark:border-white/10 dark:bg-[#141c1a]">
      <div className="mb-1.5 flex items-center justify-between text-[10.5px] text-[#64706c] dark:text-slate-400">
        <span>Chọn icon Premium Telegram có sẵn ({customEmojis.length})</span>
        <button
          type="button"
          onClick={() => setOpenIconPicker(null)}
          className="text-[#8b9490] hover:text-[#1c2220] dark:hover:text-white cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {loadingEmojis ? (
        <div className="flex items-center gap-1.5 py-2 text-[11px] text-[#8b9490]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang tải icon từ Telegram...
        </div>
      ) : customEmojis.length === 0 ? (
        <div className="py-1.5 text-[11px] text-[#8b9490]">
          Không tải được icon sẵn. Hãy dán trực tiếp Custom Emoji ID (18–20 số) vào ô bên trên.
        </div>
      ) : (
        <div className="grid max-h-36 grid-cols-8 gap-1 overflow-y-auto pr-0.5">
          {customEmojis.map((item) => {
            const active = currentId === item.customEmojiId;
            return (
              <button
                key={item.customEmojiId}
                type="button"
                title={`${item.emoji} · ${item.customEmojiId}`}
                onClick={() => {
                  onPick(item.customEmojiId);
                  setOpenIconPicker(null);
                }}
                className={`flex h-7 items-center justify-center rounded text-sm transition cursor-pointer ${
                  active
                    ? 'bg-primary-100 ring-1 ring-primary-500 dark:bg-primary-500/25'
                    : 'hover:bg-neutral-100 dark:hover:bg-white/10'
                }`}
              >
                {item.emoji}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  const [studioTab, setStudioTab] = useState<StudioTab>('main');
  const [uiDraft, setUiDraft] = useState<BotUiConfig>(() =>
    cloneBotUiConfig(
      activeBot ? mergeBotUiConfig(activeBot.uiConfigJson) : DEFAULT_BOT_UI_CONFIG,
    ),
  );
  const [savedConfig, setSavedConfig] = useState<BotUiConfig>(() =>
    cloneBotUiConfig(
      activeBot ? mergeBotUiConfig(activeBot.uiConfigJson) : DEFAULT_BOT_UI_CONFIG,
    ),
  );
  const [syncedBotId, setSyncedBotId] = useState<number | null>(
    () => activeBot?.id ?? null,
  );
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
    !!activeBot &&
    syncedBotId === activeBot.id &&
    !isBotUiConfigEqual(uiDraft, savedConfig);

  const saveMutation = useMutation({
    mutationFn: (payload: BotUiConfig) => {
      if (!activeBot) throw new Error('Chưa chọn Bot');
      return apiFetch(`/admin/bots/${activeBot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ uiConfigJson: Object.fromEntries(
          (Object.keys(payload) as (keyof BotUiConfig)[])
            .filter(key => !['shopName', 'currencyLabel', 'welcomeMessageEn'].includes(key) && JSON.stringify(payload[key]) !== JSON.stringify(savedConfig[key]))
            .map(key => [key, payload[key]]),
        ) }),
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
        <p className="text-sm text-[#64706c]">
          Chưa có Bot nào để cấu hình giao diện.
        </p>
        <Button asChild size="toolbar" variant="toolbarPrimary">
          <Link
            to="/admin/bots"
          >
            Đi tới Quản lý Bot
          </Link>
        </Button>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Giao diện Bot"
        subtitle="Tuỳ chỉnh trực quan 5 màn hình tương tác trên Telegram. Thay đổi áp dụng ngay sau khi lưu."
        actions={
          <>
            <Button asChild size="toolbar" variant="toolbarSecondary">
              <Link
                to={`/admin/bots?bot_id=${activeBot.id}`}
              >
                <Settings2 className="h-3.5 w-3.5 text-[#64706c]" />
                Quản lý Bot
              </Link>
            </Button>
            <Button size="toolbar" variant="toolbarSecondary"
              type="button"
              onClick={() => setUiDraft(cloneBotUiConfig(DEFAULT_BOT_UI_CONFIG))}
              title="Khôi phục mẫu mặc định"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Mặc định
            </Button>
            <Button size="toolbar" variant="toolbarPrimary"
              type="button"
              disabled={!canCustomizeUi || !hasChanges || saveMutation.isPending}
              onClick={() => saveMutation.mutate(cloneBotUiConfig(uiDraft))}
              title={
                !canCustomizeUi
                  ? 'Tính năng Tùy biến giao diện Bot yêu cầu gói BASIC hoặc PREMIUM'
                  : hasChanges
                    ? 'Lưu thay đổi và áp dụng ngay trên Telegram'
                    : 'Chưa có thay đổi nào để lưu'
              }
            >
              {saveMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saveMutation.isPending ? 'Đang lưu...' : 'Lưu thay đổi'}
            </Button>
          </>
        }
      />

      <Toast toast={toast} onClose={handleCloseToast} />

      {!canCustomizeUi && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <span>
            Gói <strong>LITE</strong> chỉ hỗ trợ giao diện Bot mặc định. Nâng cấp lên gói <strong>BASIC</strong> hoặc <strong>PREMIUM</strong> để lưu tùy biến giao diện và bố cục nút Bot.
          </span>
          <Link
            to={`/admin/account/subscription?bot_id=${activeBot.id}`}
            className="inline-flex h-7 items-center rounded-lg bg-amber-600 px-3 text-[11.5px] font-semibold text-white transition hover:bg-amber-700"
          >
            Xem gói đăng ký
          </Link>
        </div>
      )}

      <SurfaceCard className="overflow-hidden">
        {/* Top Bar: Active Bot info + 5-Tab Segmented Navigation */}
        <div className="flex flex-col gap-3 border-b border-neutral-200 bg-neutral-50 px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between dark:border-white/[0.07] dark:bg-white/[0.02]">
          <div className="flex items-center gap-2.5 min-w-0">
            <TelegramLogo className="h-8 w-8 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-bold text-[#1c2220] dark:text-white">
                  #{activeBot.id} · {activeBot.name}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    activeBot.pollingRunning
                      ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/20 dark:text-primary-300'
                      : 'bg-neutral-200 text-[#64706c] dark:bg-white/[0.06] dark:text-slate-400'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      activeBot.pollingRunning ? 'bg-primary-500' : 'bg-[#9aa39f]'
                    }`}
                  />
                  {activeBot.pollingRunning ? 'Đang chạy' : 'Offline'}
                </span>
              </div>
              <div className="text-[11px] text-[#64706c] dark:text-slate-400">
                {activeBot.username ? `@${activeBot.username}` : 'Chưa đồng bộ username'} · Đổi bot khác ở ô «Bot đang xem» bên trái
              </div>
            </div>
          </div>

          {/* 5-Tab Pill Switcher */}
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-neutral-100 p-1 dark:bg-white/[0.06]">
            {STUDIO_TABS.map((tab) => {
              const active = studioTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStudioTab(tab.id)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white text-[#1c2220] shadow-[0_1px_3px_rgba(16,24,20,0.09)] dark:bg-[#1d2724] dark:text-white'
                      : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Studio Workspace: Spacious Editor (Left) + Sticky Live Telegram Preview (Right) */}
        <div className="grid grid-cols-1 gap-6 p-6 lg:grid-cols-12 items-stretch">
          {/* Tab Editor */}
          <div className="flex flex-col justify-between gap-5 lg:col-span-7 xl:col-span-8">
            <div className="space-y-4">
            {/* TAB 1: MENU CHÍNH */}
            {studioTab === 'main' && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Lời chào đầu menu (/start)
                  </label>
                  <textarea
                    rows={4}
                    value={uiDraft.welcomeMessage}
                    onChange={(e) =>
                      setUiDraft({ ...uiDraft, welcomeMessage: e.target.value })
                    }
                    className={STUDIO_TEXTAREA}
                  />
                  <p className="mt-1 text-[11px] text-[#8b9490]">
                    Hiển thị ngay khi khách gửi lệnh <code className="font-mono">/start</code> hoặc bấm nút Menu chính.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Nội dung màn hình Mua Hàng (Danh sách danh mục)
                  </label>
                  <textarea
                    rows={4}
                    value={uiDraft.shopCatalogMessage}
                    onChange={(e) =>
                      setUiDraft({ ...uiDraft, shopCatalogMessage: e.target.value })
                    }
                    className={STUDIO_TEXTAREA}
                  />
                  <p className="mt-1 text-[11px] text-[#8b9490]">
                    Hiển thị khi khách bấm nút <b>{uiDraft.shopBtnLabel || 'Mua Hàng'}</b>. Bạn có thể tự nhập link kênh Telegram hoặc dùng biến{' '}
                    <code className="font-mono">{'{{channelUrl}}'}</code>.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Thông báo theo dõi kênh Telegram
                  </label>
                  <textarea
                    rows={3}
                    value={uiDraft.channelNotice}
                    onChange={(e) =>
                      setUiDraft({ ...uiDraft, channelNotice: e.target.value })
                    }
                    placeholder="📢 Theo dõi kênh Telegram để cập nhật thông tin và ưu đãi mới nhất:&#10;t.me/ten_kenh"
                    className={STUDIO_TEXTAREA}
                  />
                  <p className="mt-1 text-[11px] text-[#8b9490]">
                    Hiển thị ở Menu chính và màn hình Mua Hàng. Có thể tự dán link kênh trực tiếp (VD: <code className="font-mono">t.me/ten_kenh</code>) hoặc dùng biến{' '}
                    <code className="font-mono">{'{{channelUrl}}'}</code> để lấy từ mục Kênh thông báo. Để trống nếu muốn ẩn.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                        Hiển thị số dư trên menu chính
                      </span>
                      <ToggleSwitch
                        checked={uiDraft.showBalanceOnMain}
                        onChange={() =>
                          setUiDraft({
                            ...uiDraft,
                            showBalanceOnMain: !uiDraft.showBalanceOnMain,
                          })
                        }
                      />
                    </div>
                    <div className="mt-1.5 text-[11px] text-[#8b9490]">
                      Hiện dòng phân cách và số dư hiện tại của khách ngay cuối lời chào.
                    </div>
                  </div>

                  <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <div className="mb-1.5 text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nhãn nút Mua Hàng
                    </div>
                    <input
                      value={uiDraft.shopBtnLabel}
                      onChange={(e) =>
                        setUiDraft({ ...uiDraft, shopBtnLabel: e.target.value })
                      }
                      className="h-7.5 w-full rounded-md border border-neutral-200 bg-white px-2.5 text-xs text-[#1c2220] dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                    />
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <input
                        value={uiDraft.buttonIcons?.shop ?? ''}
                        onChange={(e) => setButtonIcon('shop', e.target.value)}
                        placeholder="ID icon Premium (tuỳ chọn)"
                        className="h-7 flex-1 rounded-md border border-neutral-200 bg-white px-2 font-mono text-[11px] text-[#1c2220] dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setOpenIconPicker(openIconPicker === 'shop' ? null : 'shop')
                        }
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 text-[11px] font-medium text-[#1c2220] hover:bg-neutral-100 dark:border-white/10 dark:bg-white/[0.05] dark:text-white cursor-pointer"
                      >
                        <Sparkles className="h-3 w-3 text-amber-500" />
                        Chọn
                      </button>
                      {uiDraft.buttonIcons?.shop && (
                        <button
                          type="button"
                          onClick={() => setButtonIcon('shop', '')}
                          title="Xoá icon Premium"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#8b9490] hover:bg-red-50 hover:text-red-600 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {openIconPicker === 'shop' &&
                      renderIconPickerGrid(uiDraft.buttonIcons?.shop ?? '', (id) =>
                        setButtonIcon('shop', id),
                      )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <div>
                      <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                        Số cột danh mục
                      </div>
                      <div className="text-[11px] text-[#8b9490]">
                        Khuyến nghị 2 cột
                      </div>
                    </div>
                    <div className="inline-flex items-center gap-0.5 rounded-md bg-neutral-200 p-0.5 dark:bg-white/[0.06]">
                      {([1, 2, 3] as const).map((cols) => (
                        <button
                          key={cols}
                          type="button"
                          onClick={() =>
                            setUiDraft({ ...uiDraft, mainMenuColumns: cols })
                          }
                          className={`h-6.5 rounded px-2.5 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                            uiDraft.mainMenuColumns === cols
                              ? 'bg-primary-500 text-white shadow-2xs'
                              : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-300 dark:hover:text-white'
                          }`}
                        >
                          {cols} cột
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                        Hiện nhóm sản phẩm nổi bật
                      </span>
                      <ToggleSwitch
                        checked={uiDraft.showFeaturedOnMain}
                        onChange={() =>
                          setUiDraft({
                            ...uiDraft,
                            showFeaturedOnMain: !uiDraft.showFeaturedOnMain,
                          })
                        }
                      />
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-[11px] text-[#64706c] shrink-0">
                        Tiền tố:
                      </span>
                      <input
                        value={uiDraft.featuredPrefix}
                        onChange={(e) =>
                          setUiDraft({
                            ...uiDraft,
                            featuredPrefix: e.target.value,
                          })
                        }
                        disabled={!uiDraft.showFeaturedOnMain}
                        placeholder="Để trống nếu không cần"
                        className="h-7 w-full rounded-md border border-neutral-200 bg-white px-2.5 text-xs text-[#1c2220] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: QUICK ACTIONS */}
            {studioTab === 'quick' && (
              <>
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nút thao tác nhanh hệ thống
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="toolbar"
                        variant="toolbarSecondary"
                        type="button"
                        onClick={applyDefaultPremiumIcons}
                        disabled={loadingEmojis}
                      >
                        <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                        Gắn bộ icon Premium sẵn
                      </Button>
                      {Object.keys(uiDraft.buttonIcons ?? {}).length > 0 && (
                        <Button
                          size="toolbar"
                          variant="toolbarSecondary"
                          type="button"
                          onClick={() => setUiDraft({ ...uiDraft, buttonIcons: {} })}
                        >
                          <X className="h-3.5 w-3.5" />
                          Gỡ icon Premium
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[
                      {
                        iconKey: 'orders' as const,
                        toggleKey: 'showOrdersBtn' as const,
                        labelKey: 'ordersBtnLabel' as const,
                        hint: 'Mở lịch sử đơn hàng của khách',
                      },
                      {
                        iconKey: 'deposit' as const,
                        toggleKey: 'showDepositBtn' as const,
                        labelKey: 'depositBtnLabel' as const,
                        hint: 'Mở hướng dẫn nạp tiền vào số dư',
                      },
                      {
                        iconKey: 'language' as const,
                        toggleKey: 'showLanguageBtn' as const,
                        labelKey: 'languageBtnLabel' as const,
                        hint: 'Đổi ngôn ngữ Tiếng Việt / English',
                      },
                      {
                        iconKey: 'guide' as const,
                        toggleKey: 'showGuideBtn' as const,
                        labelKey: 'guideBtnLabel' as const,
                        hint: 'Xem hướng dẫn mua hàng',
                      },
                      {
                        iconKey: 'support' as const,
                        toggleKey: 'showSupportBtn' as const,
                        labelKey: 'supportBtnLabel' as const,
                        hint: 'Xem thông tin liên hệ hỗ trợ',
                      },
                      {
                        iconKey: 'warranty' as const,
                        toggleKey: 'showWarrantyBtn' as const,
                        labelKey: 'warrantyBtnLabel' as const,
                        hint: 'Mở báo lỗi & yêu cầu bảo hành',
                      },
                      {
                        iconKey: 'api' as const,
                        toggleKey: 'showApiBtn' as const,
                        labelKey: 'apiBtnLabel' as const,
                        hint: 'Xem thông tin kết nối API',
                      },
                      {
                        iconKey: 'referral' as const,
                        toggleKey: 'showReferralBtn' as const,
                        labelKey: 'referralBtnLabel' as const,
                        hint: 'Mở chương trình giới thiệu - đổi thưởng',
                      },
                      {
                        iconKey: 'channel' as const,
                        toggleKey: 'showChannelBtn' as const,
                        labelKey: 'channelBtnLabel' as const,
                        hint: 'Mở kênh thông báo đã cấu hình',
                      },
                      {
                        iconKey: 'refresh' as const,
                        toggleKey: 'showRefreshBtn' as const,
                        labelKey: 'refreshBtnLabel' as const,
                        hint: 'Cập nhật tồn kho mới nhất',
                      },
                      {
                        iconKey: 'home' as const,
                        toggleKey: 'showHomeBtn' as const,
                        labelKey: 'homeBtnLabel' as const,
                        hint: 'Quay về Menu chính',
                      },
                    ].map((item) => {
                      const currentIconId = uiDraft.buttonIcons?.[item.iconKey] ?? '';
                      const matchedEmoji = customEmojis.find(
                        (e) => e.customEmojiId === currentIconId,
                      )?.emoji;
                      return (
                        <div
                          key={item.toggleKey}
                          className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 dark:border-white/[0.08] dark:bg-white/[0.02]"
                        >
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <span className="text-[11.5px] text-[#64706c] dark:text-slate-400">
                              {item.hint}
                            </span>
                            <ToggleSwitch
                              checked={uiDraft[item.toggleKey]}
                              onChange={() =>
                                setUiDraft({
                                  ...uiDraft,
                                  [item.toggleKey]: !uiDraft[item.toggleKey],
                                })
                              }
                            />
                          </div>
                          <input
                            value={uiDraft[item.labelKey]}
                            disabled={!uiDraft[item.toggleKey]}
                            onChange={(e) =>
                              setUiDraft({
                                ...uiDraft,
                                [item.labelKey]: e.target.value,
                              })
                            }
                            className="h-9 w-full rounded-lg border border-neutral-200 bg-white px-3 text-xs font-medium text-[#1c2220] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                          />
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <input
                              value={currentIconId}
                              disabled={!uiDraft[item.toggleKey]}
                              onChange={(e) => setButtonIcon(item.iconKey, e.target.value)}
                              placeholder="ID icon Premium (tuỳ chọn)"
                              className="h-7 flex-1 rounded-md border border-neutral-200 bg-white px-2 font-mono text-[11px] text-[#1c2220] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                            />
                            <button
                              type="button"
                              disabled={!uiDraft[item.toggleKey]}
                              onClick={() =>
                                setOpenIconPicker(
                                  openIconPicker === item.iconKey ? null : item.iconKey,
                                )
                              }
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 text-[11px] font-medium text-[#1c2220] hover:bg-neutral-100 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-white cursor-pointer"
                            >
                              {matchedEmoji ? (
                                <span>{matchedEmoji}</span>
                              ) : (
                                <Sparkles className="h-3 w-3 text-amber-500" />
                              )}
                              Icon
                            </button>
                            {currentIconId && (
                              <button
                                type="button"
                                onClick={() => setButtonIcon(item.iconKey, '')}
                                title="Xoá icon Premium"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#8b9490] hover:bg-red-50 hover:text-red-600 cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          {openIconPicker === item.iconKey &&
                            renderIconPickerGrid(currentIconId, (id) =>
                              setButtonIcon(item.iconKey, id),
                            )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Quick URL Buttons */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nút liên kết ngoài tuỳ chỉnh (tối đa 6 nút)
                    </span>
                    <Button size="toolbar" variant="toolbarSecondary"
                      type="button"
                      disabled={uiDraft.customQuickButtons.length >= 6}
                      onClick={() =>
                        setUiDraft({
                          ...uiDraft,
                          customQuickButtons: [
                            ...uiDraft.customQuickButtons,
                            { label: 'Liên hệ Admin', url: 'https://t.me/' },
                          ],
                        })
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Thêm nút link
                    </Button>
                  </div>

                  {uiDraft.customQuickButtons.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-neutral-200 py-4 text-center text-xs text-[#8b9490] dark:border-white/10">
                      Chưa có nút link ngoài (VD: Kênh thông báo, Nhóm CSKH, Website...).
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {uiDraft.customQuickButtons.map((btn, idx) => (
                        <div
                          key={idx}
                          className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-neutral-50 p-2.5 sm:flex-row sm:items-center dark:border-white/[0.08] dark:bg-white/[0.02]"
                        >
                          <input
                            value={btn.label}
                            onChange={(e) => {
                              const next = [...uiDraft.customQuickButtons];
                              next[idx] = { ...next[idx], label: e.target.value };
                              setUiDraft({ ...uiDraft, customQuickButtons: next });
                            }}
                            placeholder="Nhãn nút (VD: Kênh thông báo)"
                            className="h-8.5 sm:w-52 rounded-lg border border-neutral-200 bg-white px-3 text-xs text-[#1c2220] dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                          />
                          <input
                            value={btn.url}
                            onChange={(e) => {
                              const next = [...uiDraft.customQuickButtons];
                              next[idx] = { ...next[idx], url: e.target.value };
                              setUiDraft({ ...uiDraft, customQuickButtons: next });
                            }}
                            placeholder="https://t.me/..."
                            className="h-8.5 flex-1 rounded-lg border border-neutral-200 bg-white px-3 font-mono text-xs text-[#1c2220] dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setUiDraft({
                                ...uiDraft,
                                customQuickButtons:
                                  uiDraft.customQuickButtons.filter(
                                    (_, i) => i !== idx,
                                  ),
                              })
                            }
                            className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-lg text-[#8b9490] hover:bg-red-50 hover:text-red-600 cursor-pointer"
                            title="Xoá nút"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Nội dung liên hệ hỗ trợ / bảo hành
                  </label>
                  <input
                    value={uiDraft.supportContact}
                    onChange={(e) =>
                      setUiDraft({ ...uiDraft, supportContact: e.target.value })
                    }
                    className={STUDIO_INPUT}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nội dung mục Hướng dẫn
                    </label>
                    <textarea
                      rows={3}
                      value={uiDraft.guideMessage}
                      onChange={(e) =>
                        setUiDraft({ ...uiDraft, guideMessage: e.target.value })
                      }
                      className={STUDIO_TEXTAREA}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nội dung mục API
                    </label>
                    <textarea
                      rows={3}
                      value={uiDraft.apiMessage}
                      onChange={(e) =>
                        setUiDraft({ ...uiDraft, apiMessage: e.target.value })
                      }
                      className={STUDIO_TEXTAREA}
                    />
                  </div>
                </div>
              </>
            )}

            {/* TAB 3: DANH MỤC */}
            {studioTab === 'category' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Mẫu tiêu đề khi khách mở danh mục
                  </label>
                  <textarea
                    rows={3}
                    value={uiDraft.categoryHeaderTemplate}
                    onChange={(e) =>
                      setUiDraft({
                        ...uiDraft,
                        categoryHeaderTemplate: e.target.value,
                      })
                    }
                    className={STUDIO_TEXTAREA}
                  />
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-[#64706c]">
                    <span>Biến hỗ trợ:</span>
                    {['{{icon}}', '{{name}}'].map((tag) => (
                      <code
                        key={tag}
                        className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[#1c2220] dark:bg-white/10 dark:text-slate-200"
                      >
                        {tag}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 items-end">
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <span className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Số cột danh mục con
                    </span>
                    <div className="inline-flex items-center gap-0.5 rounded-md bg-neutral-200 p-0.5 dark:bg-white/[0.06]">
                      {([1, 2, 3] as const).map((cols) => (
                        <button
                          key={cols}
                          type="button"
                          onClick={() =>
                            setUiDraft({ ...uiDraft, subCategoryColumns: cols })
                          }
                          className={`h-6.5 rounded px-2.5 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                            uiDraft.subCategoryColumns === cols
                              ? 'bg-primary-500 text-white shadow-2xs'
                              : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-300 dark:hover:text-white'
                          }`}
                        >
                          {cols} cột
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nhãn nút quay lại danh mục cha
                    </label>
                    <input
                      value={uiDraft.backCategoryLabel}
                      onChange={(e) =>
                        setUiDraft({
                          ...uiDraft,
                          backCategoryLabel: e.target.value,
                        })
                      }
                      placeholder="Quay lại"
                      className={STUDIO_INPUT}
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Thông báo khi danh mục chưa có sản phẩm
                  </label>
                  <input
                    value={uiDraft.emptyCategoryText}
                    onChange={(e) =>
                      setUiDraft({
                        ...uiDraft,
                        emptyCategoryText: e.target.value,
                      })
                    }
                    className={STUDIO_INPUT}
                  />
                </div>
              </>
            )}

            {/* TAB 4: SẢN PHẨM */}
            {studioTab === 'product' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Định dạng nút sản phẩm trong danh sách
                  </label>
                  <input
                    value={uiDraft.productButtonTemplate}
                    onChange={(e) =>
                      setUiDraft({
                        ...uiDraft,
                        productButtonTemplate: e.target.value,
                      })
                    }
                    className={`${STUDIO_INPUT} font-mono`}
                  />
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-[#64706c]">
                    <span>Biến hỗ trợ:</span>
                    {['{{name}}', '{{price}}', '{{stock}}'].map((tag) => (
                      <code
                        key={tag}
                        className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[#1c2220] dark:bg-white/10 dark:text-slate-200"
                      >
                        {tag}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nhãn còn hàng
                    </label>
                    <input
                      value={uiDraft.stockAvailableLabel}
                      onChange={(e) =>
                        setUiDraft({
                          ...uiDraft,
                          stockAvailableLabel: e.target.value,
                        })
                      }
                      placeholder="(Còn {{count}})"
                      className={STUDIO_INPUT}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nhãn kho vô hạn
                    </label>
                    <input
                      value={uiDraft.stockInfiniteLabel}
                      onChange={(e) =>
                        setUiDraft({
                          ...uiDraft,
                          stockInfiniteLabel: e.target.value,
                        })
                      }
                      placeholder="(Còn ∞)"
                      className={STUDIO_INPUT}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nhãn hết hàng
                    </label>
                    <input
                      value={uiDraft.stockOutLabel}
                      onChange={(e) =>
                        setUiDraft({
                          ...uiDraft,
                          stockOutLabel: e.target.value,
                        })
                      }
                      placeholder="(Hết hàng)"
                      className={STUDIO_INPUT}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div>
                    <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Ẩn sản phẩm đã hết hàng khỏi danh sách
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#64706c] dark:text-slate-400">
                      Nếu tắt, khách vẫn thấy nút sản phẩm hết hàng để bấm đăng ký nhận thông báo khi về hàng.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={uiDraft.hideOutOfStock}
                    onChange={() =>
                      setUiDraft({
                        ...uiDraft,
                        hideOutOfStock: !uiDraft.hideOutOfStock,
                      })
                    }
                  />
                </div>
              </>
            )}

            {/* TAB 5: CHI TIẾT SẢN PHẨM */}
            {studioTab === 'detail' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Mẫu tin nhắn chi tiết sản phẩm
                  </label>
                  <textarea
                    rows={4}
                    value={uiDraft.productDetailTemplate}
                    onChange={(e) =>
                      setUiDraft({
                        ...uiDraft,
                        productDetailTemplate: e.target.value,
                      })
                    }
                    className={`${STUDIO_TEXTAREA} font-mono`}
                  />
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-[#64706c]">
                    <span>Biến:</span>
                    {[
                      '{{name}}',
                      '{{price}}',
                      '{{stock}}',
                      '{{remaining}}',
                      '{{sold}}',
                      '{{emoji}}',
                      '{{warranty}}',
                      '{{description}}',
                    ].map((tag) => (
                      <code
                        key={tag}
                        className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[#1c2220] dark:bg-white/10 dark:text-slate-200"
                      >
                        {tag}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Tiền tố nút mua nhanh
                    </label>
                    <input
                      value={uiDraft.buyButtonPrefix}
                      onChange={(e) =>
                        setUiDraft({
                          ...uiDraft,
                          buyButtonPrefix: e.target.value,
                        })
                      }
                      placeholder="Mua"
                      className={STUDIO_INPUT}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nút đăng ký báo có hàng
                    </label>
                    <input
                      value={uiDraft.restockButtonLabel}
                      onChange={(e) =>
                        setUiDraft({
                          ...uiDraft,
                          restockButtonLabel: e.target.value,
                        })
                      }
                      placeholder="Báo cho tôi khi có hàng"
                      className={STUDIO_INPUT}
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Hướng dẫn thanh toán (hiện khi khách tạo đơn)
                  </label>
                  <textarea
                    rows={2}
                    value={uiDraft.paymentGuide}
                    onChange={(e) =>
                      setUiDraft({ ...uiDraft, paymentGuide: e.target.value })
                    }
                    className={STUDIO_TEXTAREA}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Mẫu tin giao tài khoản tự động ({'{{orderCode}}, {{productName}}, {{warrantyInfo}}, {{credentials}}'})
                  </label>
                  <textarea
                    rows={3}
                    value={uiDraft.deliveryTemplate}
                    onChange={(e) =>
                      setUiDraft({
                        ...uiDraft,
                        deliveryTemplate: e.target.value,
                      })
                    }
                    className={`${STUDIO_TEXTAREA} font-mono`}
                  />
                </div>
              </>
            )}
            </div>

            {/* Inline Guide inside Left Column */}
            <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-white/[0.08] dark:bg-white/[0.02]">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 pb-2.5 dark:border-white/[0.06]">
                <span className="text-xs font-bold text-[#1c2220] dark:text-white">
                  Hướng dẫn tuỳ chỉnh & Biến tự động
                </span>
                <span className="text-[11px] text-[#7c8783] dark:text-slate-400">
                  Bấm «Lưu thay đổi» → gõ /start hoặc «Làm mới» trên Telegram để xem ngay
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Left: Variables */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                    Biến thay thế tự động
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 text-[11.5px] text-[#4b5753] dark:text-slate-300">
                    {[
                      { code: '{{name}}', desc: 'Tên danh mục / sản phẩm' },
                      { code: '{{price}}', desc: 'Giá bán VND (VD: 45,000đ)' },
                      { code: '{{stock}}', desc: 'Nhãn tồn kho theo tab Sản phẩm' },
                      { code: '{{count}}', desc: 'Số lượng tài khoản còn sẵn' },
                      { code: '{{warranty}}', desc: 'Mã & hạn bảo hành (BH2D · 48h)' },
                      { code: '{{orderCode}}', desc: 'Mã đơn & {{credentials}} khi giao' },
                    ].map((v) => (
                      <div key={v.code} className="flex items-baseline gap-2">
                        <code className="shrink-0 rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-primary-700 border border-neutral-200 dark:border-white/10 dark:bg-white/10 dark:text-primary-300">
                          {v.code}
                        </code>
                        <span className="truncate">{v.desc}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: Rules & Quick Steps */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
                    Quy tắc hiển thị trên Telegram
                  </div>
                  <ul className="space-y-1.5 text-[11.5px] leading-relaxed text-[#4b5753] dark:text-slate-300">
                    <li>
                      • <b>Số cột:</b> Nên để <b>2 cột</b> để nhãn không bị cắt trên màn hình điện thoại.
                    </li>
                    <li>
                      • <b>Độ dài nút:</b> Tối đa <b>32 ký tự</b> (danh mục) và <b>62 ký tự</b> (sản phẩm).
                    </li>
                    <li>
                      • <b>Nút link ngoài:</b> Bắt buộc bắt đầu bằng{' '}
                      <code className="font-mono text-[10.5px]">https://</code> (VD:{' '}
                      <code className="font-mono text-[10.5px]">https://t.me/...</code>).
                    </li>
                    <li>
                      • <b>Khôi phục nhanh:</b> Bấm <b>Mặc định</b> ở góc trên để về lại mẫu chuẩn sạch chữ.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Authentic Interactive Telegram Mockup */}
          <div className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#64706c] dark:text-slate-400">
              <span>
                Xem trước ·{' '}
                <span className="text-[#1c2220] dark:text-white">
                  {STUDIO_TABS.find((t) => t.id === studioTab)?.label}
                </span>
              </span>
              <span className="text-[11px] font-normal text-[#8b9490]">
                Bấm nút mẫu để chuyển màn
              </span>
            </div>

            {/* Telegram Chat Window Shell */}
            <div className="overflow-hidden rounded-[22px] border border-neutral-300 bg-white shadow-[0_14px_38px_-14px_rgba(20,36,28,0.18)] dark:border-white/10 dark:bg-[#17212b]">
              {/* Telegram Top Chat Header */}
              <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] bg-white/95 px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-[#17212b]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChevronLeft className="h-4.5 w-4.5 shrink-0 text-[#6e7b76] dark:text-slate-400" />
                  <TelegramLogo className="h-8 w-8 shrink-0" />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-[13px] font-bold text-[#1c2220] dark:text-white">
                      {activeBot.name}
                    </div>
                    <div className="truncate text-[11px] text-[#707579] dark:text-slate-400">
                      {activeBot.username ? `@${activeBot.username}` : 'bot'}
                    </div>
                  </div>
                </div>
                <MoreVertical className="h-4 w-4 shrink-0 text-[#707579] dark:text-slate-400" />
              </div>

              {/* Telegram Wallpaper Chat Area */}
              <div className="telegram-preview-canvas min-h-[370px] px-3.5 py-4 flex flex-col justify-between gap-3">
                <div className="space-y-2.5">
                  {/* Date pill */}
                  <div className="flex justify-center">
                    <span className="rounded-full bg-[#162721]/28 px-2.5 py-0.5 text-[10.5px] font-medium text-white backdrop-blur-xs">
                      Hôm nay
                    </span>
                  </div>

                  {/* PREVIEW: MENU CHÍNH & QUICK ACTIONS */}
                  {(studioTab === 'main' || studioTab === 'quick') && (
                    <div className="space-y-2">
                      {/* Outgoing /start bubble */}
                      <div className="flex justify-end">
                        <div className="inline-flex items-end gap-1.5 rounded-[14px] rounded-br-[4px] bg-[#effdde] px-3 py-1.5 text-[12px] text-[#1c2220] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-[#2b5278] dark:text-white">
                          <span className="font-medium">/start</span>
                          <span className="text-[9.5px] text-[#4fae4e] dark:text-sky-200/80">
                            04:00 ✓✓
                          </span>
                        </div>
                      </div>

                      {/* Incoming Bot bubble */}
                      <div className="max-w-[96%] space-y-1.5">
                        <div className="rounded-[15px] rounded-bl-[4px] bg-white px-3.5 py-2.5 text-[12px] leading-[1.48] text-[#1c2220] shadow-[0_1px_2px_rgba(0,0,0,0.09)] dark:bg-[#182533] dark:text-slate-100 whitespace-pre-wrap">
                          <div className="mb-2 font-bold">
                            {uiDraft.shopName || activeBot.name}
                          </div>
                          <div>{uiDraft.welcomeMessage}</div>
                          {(() => {
                            const raw = uiDraft.channelNotice.trim();
                            if (!raw) return null;
                            const ch = activeBot.channelUrl ? activeBot.channelUrl.replace(/^https?:\/\//i, '') : '';
                            const rendered = raw.includes('{{channelUrl}}')
                              ? (ch ? raw.replace(/\{\{channelUrl\}\}/g, ch) : '')
                              : raw;
                            if (!rendered || uiDraft.welcomeMessage.includes(rendered)) return null;
                            return <div className="mt-2.5">{rendered}</div>;
                          })()}
                          {uiDraft.showBalanceOnMain && (
                            <div className="mt-2.5">
                              <div>=====================</div>
                              <div>
                                💲 Số dư hiện tại:{' '}
                                <strong>1,857,000 {uiDraft.currencyLabel}</strong>
                              </div>
                            </div>
                          )}
                          <div className="mt-1 text-right text-[9.5px] text-[#9aa3a0] dark:text-slate-400">
                            11:02 PM
                          </div>
                        </div>

                        {/* Inline Keyboard (authentic full-width per row) */}
                        <div
                          className={`space-y-[5px] rounded-[11px] transition ${
                            studioTab === 'quick'
                              ? 'ring-2 ring-white/85 p-1 bg-white/15 backdrop-blur-xs'
                              : ''
                          }`}
                        >
                          {/* Row 1: Mua Hàng | Đơn hàng của tôi */}
                          <div className="flex gap-[5px]">
                            <button
                              type="button"
                              onClick={() => setStudioTab('category')}
                              className={TG_BTN_CLS}
                            >
                              {uiDraft.shopBtnLabel}
                            </button>
                            {uiDraft.showOrdersBtn && (
                              <button type="button" className={TG_BTN_CLS}>
                                {uiDraft.ordersBtnLabel}
                              </button>
                            )}
                          </div>

                          {/* Row 2: Nạp tiền | Chọn ngôn ngữ/Language */}
                          {(uiDraft.showDepositBtn || uiDraft.showLanguageBtn) && (
                            <div className="flex gap-[5px]">
                              {uiDraft.showDepositBtn && (
                                <button type="button" className={TG_BTN_CLS}>
                                  {uiDraft.depositBtnLabel}
                                </button>
                              )}
                              {uiDraft.showLanguageBtn && (
                                <button type="button" className={TG_BTN_CLS}>
                                  {uiDraft.languageBtnLabel}
                                </button>
                              )}
                            </div>
                          )}

                          {/* Row 3: Hướng dẫn | Hỗ trợ */}
                          {(uiDraft.showGuideBtn || uiDraft.showSupportBtn) && (
                            <div className="flex gap-[5px]">
                              {uiDraft.showGuideBtn && (
                                <button type="button" className={TG_BTN_CLS}>
                                  {uiDraft.guideBtnLabel}
                                </button>
                              )}
                              {uiDraft.showSupportBtn && (
                                <button type="button" className={TG_BTN_CLS}>
                                  {uiDraft.supportBtnLabel}
                                </button>
                              )}
                            </div>
                          )}

                          {/* Row 4: Báo lỗi & Bảo hành | API */}
                          {(uiDraft.showWarrantyBtn || uiDraft.showApiBtn) && (
                            <div className="flex gap-[5px]">
                              {uiDraft.showWarrantyBtn && (
                                <button type="button" className={TG_BTN_CLS}>
                                  {uiDraft.warrantyBtnLabel}
                                </button>
                              )}
                              {uiDraft.showApiBtn && (
                                <button type="button" className={TG_BTN_CLS}>
                                  {uiDraft.apiBtnLabel}
                                </button>
                              )}
                            </div>
                          )}

                          {/* Row 5: Giới thiệu - Đổi thưởng */}
                          {uiDraft.showReferralBtn && (
                            <div className="flex gap-[5px]">
                              <button type="button" className={TG_BTN_CLS}>
                                {uiDraft.referralBtnLabel}
                              </button>
                            </div>
                          )}

                          {uiDraft.customQuickButtons.length > 0 &&
                            chunkPreview(uiDraft.customQuickButtons, 2).map(
                              (row, rIdx) => (
                                <div key={rIdx} className="flex gap-[5px]">
                                  {row.map((b, i) => (
                                    <button
                                      key={i}
                                      type="button"
                                      className={`${TG_BTN_CLS} inline-flex items-center justify-center gap-1`}
                                    >
                                      <span className="truncate">
                                        {b.label || 'Nút liên kết'}
                                      </span>
                                      <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
                                    </button>
                                  ))}
                                </div>
                              ),
                            )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* PREVIEW: DANH MỤC */}
                  {studioTab === 'category' && (
                    <div className="max-w-[96%] space-y-1.5">
                      <div className="rounded-[15px] rounded-bl-[4px] bg-white px-3.5 py-2.5 text-[12px] leading-[1.48] text-[#1c2220] shadow-[0_1px_2px_rgba(0,0,0,0.09)] dark:bg-[#182533] dark:text-slate-100 whitespace-pre-wrap">
                        {categoryHeaderParts(uiDraft.categoryHeaderTemplate, 'Tài khoản AI').map((part, i) =>
                          part.bold ? <strong key={i}>{part.text}</strong> : part.text)}
                        <div className="mt-1 text-right text-[9.5px] text-[#9aa3a0] dark:text-slate-400">
                          04:01
                        </div>
                      </div>

                      <div className="space-y-[5px]">
                        {chunkPreview(
                          ['ChatGPT', 'Midjourney', 'Claude'],
                          uiDraft.subCategoryColumns,
                        ).map((row, rIdx) => (
                          <div key={rIdx} className="flex gap-[5px]">
                            {row.map((sub) => (
                              <button
                                key={sub}
                                type="button"
                                onClick={() => setStudioTab('product')}
                                className={TG_BTN_CLS}
                              >
                                {sub}
                              </button>
                            ))}
                          </div>
                        ))}
                        <div className="flex gap-[5px]">
                          <button
                            type="button"
                            onClick={() => setStudioTab('main')}
                            className={TG_BTN_CLS}
                          >
                            {uiDraft.backCategoryLabel}
                          </button>
                          {uiDraft.showRefreshBtn && (
                            <button type="button" className={TG_BTN_CLS}>
                              {uiDraft.refreshBtnLabel}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setStudioTab('main')}
                            className={TG_BTN_CLS}
                          >
                            {uiDraft.homeBtnLabel}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* PREVIEW: SẢN PHẨM */}
                  {studioTab === 'product' && (
                    <div className="max-w-[96%] space-y-1.5">
                      <div className="rounded-[15px] rounded-bl-[4px] bg-white px-3.5 py-2.5 text-[12px] leading-[1.48] text-[#1c2220] shadow-[0_1px_2px_rgba(0,0,0,0.09)] dark:bg-[#182533] dark:text-slate-100 whitespace-pre-wrap">
                        {categoryHeaderParts(uiDraft.categoryHeaderTemplate, 'ChatGPT').map((part, i) =>
                          part.bold ? <strong key={i}>{part.text}</strong> : part.text)}
                        <div className="mt-1 text-right text-[9.5px] text-[#9aa3a0] dark:text-slate-400">
                          04:01
                        </div>
                      </div>

                      <div className="space-y-[5px]">
                        <div className="flex">
                          <button
                            type="button"
                            onClick={() => setStudioTab('detail')}
                            className={TG_BTN_CLS}
                          >
                            {uiDraft.productButtonTemplate
                              .replace(/\{\{name\}\}/g, 'ChatGPT Business BH2D')
                              .replace(/\{\{price\}\}/g, '45,000đ')
                              .replace(
                                /\{\{stock\}\}/g,
                                uiDraft.stockAvailableLabel.replace(
                                  /\{\{count\}\}/g,
                                  '18',
                                ),
                              )}
                          </button>
                        </div>
                        <div className="flex">
                          <button
                            type="button"
                            onClick={() => setStudioTab('detail')}
                            className={TG_BTN_CLS}
                          >
                            {uiDraft.productButtonTemplate
                              .replace(/\{\{name\}\}/g, 'Tài liệu Prompt Pro')
                              .replace(/\{\{price\}\}/g, '19,000đ')
                              .replace(
                                /\{\{stock\}\}/g,
                                uiDraft.stockInfiniteLabel,
                              )}
                          </button>
                        </div>
                        {!uiDraft.hideOutOfStock && (
                          <div className="flex">
                            <button
                              type="button"
                              onClick={() => setStudioTab('detail')}
                              className={`${TG_BTN_CLS} opacity-75`}
                            >
                              {uiDraft.productButtonTemplate
                                .replace(/\{\{name\}\}/g, 'ChatGPT Team 1 Tháng')
                                .replace(/\{\{price\}\}/g, '99,000đ')
                                .replace(
                                  /\{\{stock\}\}/g,
                                  uiDraft.stockOutLabel,
                                )}
                            </button>
                          </div>
                        )}
                        <div className="flex gap-[5px]">
                          <button
                            type="button"
                            onClick={() => setStudioTab('category')}
                            className={TG_BTN_CLS}
                          >
                            {uiDraft.backCategoryLabel}
                          </button>
                          <button
                            type="button"
                            onClick={() => setStudioTab('main')}
                            className={TG_BTN_CLS}
                          >
                            {uiDraft.homeBtnLabel}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* PREVIEW: CHI TIẾT SẢN PHẨM */}
                  {studioTab === 'detail' && (
                    <div className="max-w-[96%] space-y-1.5">
                      <div className="rounded-[15px] rounded-bl-[4px] bg-white px-3.5 py-2.5 text-[12px] leading-[1.48] text-[#1c2220] shadow-[0_1px_2px_rgba(0,0,0,0.09)] dark:bg-[#182533] dark:text-slate-100 whitespace-pre-wrap">
                        {productDetailParts(uiDraft.productDetailTemplate, {
                          emoji: '🛍️', name: 'ChatGPT Business BH2D', price: '45,000đ', stock: 'Còn 18',
                          remaining: '18 sản phẩm', sold: '124', warranty: 'BH2D (48h)',
                          description: 'Tài khoản cấp riêng qua Gmail, giao tự động ngay sau khi thanh toán.',
                        }).map((part, i) => part.bold ? <strong key={i}>{part.text}</strong> : part.text)}
                        <div className="mt-1 text-right text-[9.5px] text-[#9aa3a0] dark:text-slate-400">
                          04:02
                        </div>
                      </div>

                      <div className="space-y-[5px]">
                        <div className="flex gap-[5px]">
                          <button type="button" className={TG_BTN_CLS}>
                            {uiDraft.buyButtonPrefix === 'Mua' ? '💳 Mua ngay' : uiDraft.buyButtonPrefix || '💳 Mua ngay'}
                          </button>
                        </div>
                        <div className="flex gap-[5px]">
                          <button
                            type="button"
                            onClick={() => setStudioTab('product')}
                            className={TG_BTN_CLS}
                          >
                            {uiDraft.backCategoryLabel === 'Quay lại' ? '⬅️ Quay lại' : uiDraft.backCategoryLabel}
                          </button>
                          <button
                            type="button"
                            onClick={() => setStudioTab('main')}
                            className={TG_BTN_CLS}
                          >
                            {uiDraft.homeBtnLabel === 'Menu chính' ? '🏠 Menu chính' : uiDraft.homeBtnLabel}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Telegram Bottom Composer Mock Bar */}
              <div className="flex items-center gap-2 border-t border-black/[0.06] bg-white px-3 py-2 dark:border-white/[0.06] dark:bg-[#17212b]">
                <span className="rounded-full bg-[#229ED9]/12 px-2.5 py-1 text-[11px] font-semibold text-[#1884ba] dark:bg-[#229ED9]/20 dark:text-[#6bc4f0]">
                  Menu
                </span>
                <span className="flex-1 text-xs text-[#9aa3a0] dark:text-slate-500">
                  Nhắn tin cho bot...
                </span>
                <Paperclip className="h-3.5 w-3.5 text-[#8b9490]" />
                <SendHorizontal className="h-3.5 w-3.5 text-[#229ED9]" />
              </div>
            </div>
          </div>
        </div>
      </SurfaceCard>
    </div>
  );
}
