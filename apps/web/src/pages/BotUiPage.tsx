import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ExternalLink,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  Trash2,
} from 'lucide-react';
import {
  BotUiConfig,
  DEFAULT_BOT_UI_CONFIG,
  mergeBotUiConfig,
} from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  INPUT_CLS,
  NoticeBanner,
  PageHeader,
  SurfaceCard,
  TelegramLogo,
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
}

export function BotUiPage() {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const botIdParam = searchParams.get('bot_id');

  const [studioTab, setStudioTab] = useState<StudioTab>('main');
  const [uiDraft, setUiDraft] = useState<BotUiConfig>(DEFAULT_BOT_UI_CONFIG);
  const [notice, setNotice] = useState<{
    msg: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);

  const { data: bots = [], isLoading } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotRecord[]>('/admin/bots'),
  });

  const activeBot =
    bots.find((b) => String(b.id) === botIdParam) ?? bots[0] ?? null;

  useEffect(() => {
    if (!activeBot) return;
    setUiDraft(mergeBotUiConfig(activeBot.uiConfigJson));
  }, [activeBot?.id]);

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!activeBot) throw new Error('Chưa chọn Bot');
      return apiFetch(`/admin/bots/${activeBot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ uiConfigJson: uiDraft }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bots'] });
      setNotice({
        msg: 'Đã lưu cấu hình Giao diện Bot — áp dụng ngay trên Telegram.',
        tone: 'success',
      });
    },
    onError: (err) =>
      setNotice({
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
        <Link
          to="/admin/bots"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary-500 px-4 text-xs font-semibold text-white hover:bg-primary-600"
        >
          Đi tới Quản lý Bot
        </Link>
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
            <Link
              to={`/admin/bots?bot_id=${activeBot.id}`}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-[#e3e1db] bg-white px-3 text-xs font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
            >
              <Settings2 className="h-3.5 w-3.5 text-[#64706c]" />
              Quản lý Bot
            </Link>
            <button
              type="button"
              onClick={() => setUiDraft(DEFAULT_BOT_UI_CONFIG)}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-[#e3e1db] bg-white px-3 text-xs font-medium text-[#64706c] transition hover:bg-[#f4f3ee] hover:text-[#1c2220] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 cursor-pointer"
              title="Khôi phục mẫu mặc định"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Mặc định
            </button>
            <button
              type="button"
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-primary-500 px-4 text-xs font-semibold text-white transition hover:bg-primary-600 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {saveMutation.isPending ? 'Đang lưu...' : 'Lưu thay đổi'}
            </button>
          </>
        }
      />

      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      <SurfaceCard className="overflow-hidden">
        {/* Top Bar: Active Bot info + 5-Tab Segmented Navigation */}
        <div className="flex flex-col gap-3 border-b border-[#eceae4] bg-[#faf9f6] px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between dark:border-white/[0.07] dark:bg-white/[0.02]">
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
                      : 'bg-[#eceae4] text-[#64706c] dark:bg-white/[0.06] dark:text-slate-400'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      activeBot.pollingRunning ? 'bg-primary-500' : 'bg-[#9aa39f]'
                    }`}
                  />
                  {activeBot.pollingRunning ? 'Polling' : 'Offline'}
                </span>
              </div>
              <div className="text-[11px] text-[#64706c] dark:text-slate-400">
                {activeBot.username ? `@${activeBot.username}` : 'Chưa đồng bộ username'} · Đổi bot khác ở ô «Bot đang xem» bên trái
              </div>
            </div>
          </div>

          {/* 5-Tab Pill Switcher */}
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#efeee9] p-1 dark:bg-white/[0.06]">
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
        <div className="grid grid-cols-1 gap-6 p-6 lg:grid-cols-12 items-start">
          {/* Tab Editor */}
          <div className="space-y-4 lg:col-span-7 xl:col-span-8">
            {/* TAB 1: MENU CHÍNH */}
            {studioTab === 'main' && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Lời chào đầu menu (/start)
                  </label>
                  <textarea
                    rows={5}
                    value={uiDraft.welcomeMessage}
                    onChange={(e) =>
                      setUiDraft({ ...uiDraft, welcomeMessage: e.target.value })
                    }
                    className={`${INPUT_CLS} !text-sm`}
                  />
                  <p className="mt-1 text-[11px] text-[#8b9490]">
                    Hiển thị ngay khi khách gửi lệnh <code className="font-mono">/start</code> hoặc bấm nút Menu chính.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-xl border border-[#ebe9e3] bg-[#faf9f6] p-4 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <label className="mb-2.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Số cột danh mục trên Menu chính
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {([1, 2, 3] as const).map((cols) => (
                        <button
                          key={cols}
                          type="button"
                          onClick={() =>
                            setUiDraft({ ...uiDraft, mainMenuColumns: cols })
                          }
                          className={`h-9 rounded-lg text-xs font-semibold transition cursor-pointer ${
                            uiDraft.mainMenuColumns === cols
                              ? 'bg-primary-500 text-white'
                              : 'border border-[#e3e1db] bg-white text-[#64706c] hover:text-[#1c2220] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300'
                          }`}
                        >
                          {cols} cột
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#ebe9e3] bg-[#faf9f6] p-4 dark:border-white/[0.08] dark:bg-white/[0.02]">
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
                    <div className="mt-2.5 flex items-center gap-2.5">
                      <span className="text-xs text-[#64706c] shrink-0">
                        Tiền tố (tuỳ chọn):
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
                        className="h-8.5 w-full rounded-lg border border-[#e3e1db] bg-white px-3 text-xs text-[#1c2220] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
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
                  <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Nút thao tác nhanh hệ thống
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[
                      {
                        toggleKey: 'showOrdersBtn' as const,
                        labelKey: 'ordersBtnLabel' as const,
                        hint: 'Mở lịch sử đơn hàng của khách',
                      },
                      {
                        toggleKey: 'showWarrantyBtn' as const,
                        labelKey: 'warrantyBtnLabel' as const,
                        hint: 'Mở hỗ trợ & gửi bảo hành',
                      },
                      {
                        toggleKey: 'showRefreshBtn' as const,
                        labelKey: 'refreshBtnLabel' as const,
                        hint: 'Cập nhật tồn kho mới nhất',
                      },
                      {
                        toggleKey: 'showHomeBtn' as const,
                        labelKey: 'homeBtnLabel' as const,
                        hint: 'Quay về Menu chính',
                      },
                    ].map((item) => (
                      <div
                        key={item.toggleKey}
                        className="rounded-xl border border-[#ebe9e3] bg-[#faf9f6] p-3 dark:border-white/[0.08] dark:bg-white/[0.02]"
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
                          className="h-9 w-full rounded-lg border border-[#e3e1db] bg-white px-3 text-xs font-medium text-[#1c2220] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Custom Quick URL Buttons */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Nút liên kết ngoài tuỳ chỉnh (tối đa 6 nút)
                    </span>
                    <button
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
                      className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-[#e3e1db] bg-white px-3 text-xs font-semibold text-primary-600 transition hover:bg-primary-50 disabled:opacity-40 dark:border-white/10 dark:bg-white/[0.04] dark:text-primary-400 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Thêm nút link
                    </button>
                  </div>

                  {uiDraft.customQuickButtons.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#e3e1db] py-4 text-center text-xs text-[#8b9490] dark:border-white/10">
                      Chưa có nút link ngoài (VD: Kênh thông báo, Nhóm CSKH, Website...).
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {uiDraft.customQuickButtons.map((btn, idx) => (
                        <div
                          key={idx}
                          className="flex flex-col gap-2 rounded-xl border border-[#ebe9e3] bg-[#faf9f6] p-2.5 sm:flex-row sm:items-center dark:border-white/[0.08] dark:bg-white/[0.02]"
                        >
                          <input
                            value={btn.label}
                            onChange={(e) => {
                              const next = [...uiDraft.customQuickButtons];
                              next[idx] = { ...next[idx], label: e.target.value };
                              setUiDraft({ ...uiDraft, customQuickButtons: next });
                            }}
                            placeholder="Nhãn nút (VD: Kênh thông báo)"
                            className="h-8.5 sm:w-52 rounded-lg border border-[#e3e1db] bg-white px-3 text-xs text-[#1c2220] dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
                          />
                          <input
                            value={btn.url}
                            onChange={(e) => {
                              const next = [...uiDraft.customQuickButtons];
                              next[idx] = { ...next[idx], url: e.target.value };
                              setUiDraft({ ...uiDraft, customQuickButtons: next });
                            }}
                            placeholder="https://t.me/..."
                            className="h-8.5 flex-1 rounded-lg border border-[#e3e1db] bg-white px-3 font-mono text-xs text-[#1c2220] dark:border-white/10 dark:bg-white/[0.05] dark:text-white"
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
                    className={INPUT_CLS}
                  />
                </div>
              </>
            )}

            {/* TAB 3: DANH MỤC */}
            {studioTab === 'category' && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                    className={INPUT_CLS}
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-[#64706c]">
                    <span>Biến hỗ trợ:</span>
                    {['{{icon}}', '{{name}}'].map((tag) => (
                      <code
                        key={tag}
                        className="rounded bg-[#f2f1ec] px-1.5 py-0.5 font-mono text-[#1c2220] dark:bg-white/10 dark:text-slate-200"
                      >
                        {tag}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-xl border border-[#ebe9e3] bg-[#faf9f6] p-4 dark:border-white/[0.08] dark:bg-white/[0.02]">
                    <label className="mb-2.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Số cột danh mục con
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {([1, 2, 3] as const).map((cols) => (
                        <button
                          key={cols}
                          type="button"
                          onClick={() =>
                            setUiDraft({ ...uiDraft, subCategoryColumns: cols })
                          }
                          className={`h-9 rounded-lg text-xs font-semibold transition cursor-pointer ${
                            uiDraft.subCategoryColumns === cols
                              ? 'bg-primary-500 text-white'
                              : 'border border-[#e3e1db] bg-white text-[#64706c] hover:text-[#1c2220] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300'
                          }`}
                        >
                          {cols} cột
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                      className={INPUT_CLS}
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                    className={INPUT_CLS}
                  />
                </div>
              </>
            )}

            {/* TAB 4: SẢN PHẨM */}
            {studioTab === 'product' && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-[#64706c]">
                    <span>Biến hỗ trợ:</span>
                    {['{{name}}', '{{price}}', '{{stock}}'].map((tag) => (
                      <code
                        key={tag}
                        className="rounded bg-[#f2f1ec] px-1.5 py-0.5 font-mono text-[#1c2220] dark:bg-white/10 dark:text-slate-200"
                      >
                        {tag}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                      className={INPUT_CLS}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                      className={INPUT_CLS}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                      className={INPUT_CLS}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 rounded-xl border border-[#ebe9e3] bg-[#faf9f6] px-4 py-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div>
                    <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Ẩn sản phẩm đã hết hàng khỏi danh sách
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[#64706c] dark:text-slate-400">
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
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Mẫu tin nhắn chi tiết sản phẩm
                  </label>
                  <textarea
                    rows={5}
                    value={uiDraft.productDetailTemplate}
                    onChange={(e) =>
                      setUiDraft({
                        ...uiDraft,
                        productDetailTemplate: e.target.value,
                      })
                    }
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-[#64706c]">
                    <span>Biến:</span>
                    {[
                      '{{name}}',
                      '{{price}}',
                      '{{stock}}',
                      '{{warranty}}',
                      '{{description}}',
                    ].map((tag) => (
                      <code
                        key={tag}
                        className="rounded bg-[#f2f1ec] px-1.5 py-0.5 font-mono text-[#1c2220] dark:bg-white/10 dark:text-slate-200"
                      >
                        {tag}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                      className={INPUT_CLS}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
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
                      className={INPUT_CLS}
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Hướng dẫn thanh toán (hiện khi khách tạo đơn)
                  </label>
                  <textarea
                    rows={2}
                    value={uiDraft.paymentGuide}
                    onChange={(e) =>
                      setUiDraft({ ...uiDraft, paymentGuide: e.target.value })
                    }
                    className={INPUT_CLS}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Mẫu tin giao tài khoản tự động ({'{{orderCode}}, {{productName}}, {{warrantyInfo}}, {{credentials}}'})
                  </label>
                  <textarea
                    rows={4}
                    value={uiDraft.deliveryTemplate}
                    onChange={(e) =>
                      setUiDraft({
                        ...uiDraft,
                        deliveryTemplate: e.target.value,
                      })
                    }
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </div>
              </>
            )}
          </div>

          {/* Right: Synced Sticky Live Telegram Preview */}
          <div className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#64706c] dark:text-slate-400">
              <span>
                Xem trước ·{' '}
                <span className="text-[#1c2220] dark:text-white">
                  {STUDIO_TABS.find((t) => t.id === studioTab)?.label}
                </span>
              </span>
              <span className="font-mono text-[11px] text-primary-600 dark:text-primary-400">
                {activeBot.username ? `@${activeBot.username}` : activeBot.name}
              </span>
            </div>

            <div className="telegram-preview-canvas rounded-2xl border border-[#e3e1db] p-4 dark:border-white/10">
              {/* PREVIEW: MENU CHÍNH & QUICK ACTIONS */}
              {(studioTab === 'main' || studioTab === 'quick') && (
                <div className="space-y-2.5">
                  <div className="flex justify-end">
                    <span className="rounded-xl rounded-br-xs bg-primary-500 px-3 py-1 text-xs font-medium text-white">
                      /start
                    </span>
                  </div>

                  <div className="rounded-xl rounded-tl-xs border border-[#e5e3dd] bg-white p-3.5 text-xs leading-relaxed text-[#1c2220] shadow-2xs dark:border-white/10 dark:bg-[#17201d] dark:text-slate-100 whitespace-pre-wrap">
                    {uiDraft.welcomeMessage}
                  </div>

                  <div className="space-y-1 text-center text-[11px] font-medium text-white">
                    <div
                      className={`grid gap-1 ${
                        uiDraft.mainMenuColumns === 1
                          ? 'grid-cols-1'
                          : uiDraft.mainMenuColumns === 3
                            ? 'grid-cols-3'
                            : 'grid-cols-2'
                      }`}
                    >
                      {['Tài khoản AI', 'Giải trí', 'Phần mềm'].map(
                        (c) => (
                          <div
                            key={c}
                            className="truncate rounded-lg bg-[#24322e]/90 px-2 py-2"
                          >
                            {c}
                          </div>
                        ),
                      )}
                    </div>

                    {uiDraft.showFeaturedOnMain && (
                      <div className="truncate rounded-lg bg-[#24322e]/90 px-2.5 py-2">
                        {`${uiDraft.featuredPrefix ? `${uiDraft.featuredPrefix} ` : ''}${uiDraft.productButtonTemplate
                          .replace(/\{\{name\}\}/g, 'ChatGPT Plus')
                          .replace(/\{\{price\}\}/g, '45,000đ')
                          .replace(
                            /\{\{stock\}\}/g,
                            uiDraft.stockAvailableLabel.replace(
                              /\{\{count\}\}/g,
                              '12',
                            ),
                          )}`}
                      </div>
                    )}

                    <div
                      className={`space-y-1 rounded-lg transition ${
                        studioTab === 'quick'
                          ? 'ring-2 ring-primary-500/70 p-1 bg-primary-500/10'
                          : ''
                      }`}
                    >
                      {(uiDraft.showOrdersBtn || uiDraft.showWarrantyBtn) && (
                        <div className="flex gap-1">
                          {uiDraft.showOrdersBtn && (
                            <div className="flex-1 truncate rounded-lg bg-[#24322e]/90 px-2 py-2">
                              {uiDraft.ordersBtnLabel}
                            </div>
                          )}
                          {uiDraft.showWarrantyBtn && (
                            <div className="flex-1 truncate rounded-lg bg-[#24322e]/90 px-2 py-2">
                              {uiDraft.warrantyBtnLabel}
                            </div>
                          )}
                        </div>
                      )}

                      {uiDraft.customQuickButtons.length > 0 && (
                        <div className="grid grid-cols-2 gap-1">
                          {uiDraft.customQuickButtons.map((b, i) => (
                            <div
                              key={i}
                              className="flex items-center justify-center gap-1 truncate rounded-lg bg-[#24322e]/90 px-2 py-2"
                            >
                              <span className="truncate">
                                {b.label || 'Nút liên kết'}
                              </span>
                              <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-70" />
                            </div>
                          ))}
                        </div>
                      )}

                      {(uiDraft.showRefreshBtn || uiDraft.showHomeBtn) && (
                        <div className="flex gap-1">
                          {uiDraft.showRefreshBtn && (
                            <div className="flex-1 truncate rounded-lg bg-[#24322e]/90 px-2 py-2">
                              {uiDraft.refreshBtnLabel}
                            </div>
                          )}
                          {uiDraft.showHomeBtn && (
                            <div className="flex-1 truncate rounded-lg bg-[#24322e]/90 px-2 py-2">
                              {uiDraft.homeBtnLabel}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* PREVIEW: DANH MỤC */}
              {studioTab === 'category' && (
                <div className="space-y-2.5">
                  <div className="rounded-xl rounded-tl-xs border border-[#e5e3dd] bg-white p-3.5 text-xs leading-relaxed text-[#1c2220] shadow-2xs dark:border-white/10 dark:bg-[#17201d] dark:text-slate-100 whitespace-pre-wrap">
                    {uiDraft.categoryHeaderTemplate
                      .replace(/\{\{icon\}\}/g, '')
                      .replace(/\{\{name\}\}/g, 'Tài khoản AI')}
                  </div>

                  <div className="space-y-1 text-center text-[11px] font-medium text-white">
                    <div
                      className={`grid gap-1 ${
                        uiDraft.subCategoryColumns === 1
                          ? 'grid-cols-1'
                          : uiDraft.subCategoryColumns === 3
                            ? 'grid-cols-3'
                            : 'grid-cols-2'
                      }`}
                    >
                      {['ChatGPT', 'Midjourney', 'Claude'].map((sub) => (
                        <div
                          key={sub}
                          className="truncate rounded-lg bg-[#24322e]/90 px-2 py-2"
                        >
                          {sub}
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-1 pt-0.5">
                      <div className="flex-1 truncate rounded-lg bg-[#24322e]/85 px-2 py-2">
                        {uiDraft.backCategoryLabel}
                      </div>
                      {uiDraft.showRefreshBtn && (
                        <div className="flex-1 truncate rounded-lg bg-[#24322e]/85 px-2 py-2">
                          {uiDraft.refreshBtnLabel}
                        </div>
                      )}
                      <div className="flex-1 truncate rounded-lg bg-[#24322e]/85 px-2 py-2">
                        {uiDraft.homeBtnLabel}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* PREVIEW: SẢN PHẨM */}
              {studioTab === 'product' && (
                <div className="space-y-2.5">
                  <div className="rounded-xl rounded-tl-xs border border-[#e5e3dd] bg-white p-3.5 text-xs leading-relaxed text-[#1c2220] shadow-2xs dark:border-white/10 dark:bg-[#17201d] dark:text-slate-100 whitespace-pre-wrap">
                    {uiDraft.categoryHeaderTemplate
                      .replace(/\{\{icon\}\}/g, '')
                      .replace(/\{\{name\}\}/g, 'ChatGPT')}
                  </div>

                  <div className="space-y-1 text-center text-[11px] font-medium text-white">
                    <div className="truncate rounded-lg bg-[#24322e]/90 px-2.5 py-2">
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
                    </div>
                    <div className="truncate rounded-lg bg-[#24322e]/90 px-2.5 py-2">
                      {uiDraft.productButtonTemplate
                        .replace(/\{\{name\}\}/g, 'Tài liệu Prompt Pro')
                        .replace(/\{\{price\}\}/g, '19,000đ')
                        .replace(/\{\{stock\}\}/g, uiDraft.stockInfiniteLabel)}
                    </div>
                    {!uiDraft.hideOutOfStock && (
                      <div className="truncate rounded-lg bg-[#24322e]/65 px-2.5 py-2">
                        {uiDraft.productButtonTemplate
                          .replace(/\{\{name\}\}/g, 'ChatGPT Team 1 Tháng')
                          .replace(/\{\{price\}\}/g, '99,000đ')
                          .replace(/\{\{stock\}\}/g, uiDraft.stockOutLabel)}
                      </div>
                    )}
                    <div className="flex gap-1 pt-0.5">
                      <div className="flex-1 truncate rounded-lg bg-[#24322e]/85 px-2 py-2">
                        {uiDraft.backCategoryLabel}
                      </div>
                      <div className="flex-1 truncate rounded-lg bg-[#24322e]/85 px-2 py-2">
                        {uiDraft.homeBtnLabel}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* PREVIEW: CHI TIẾT SẢN PHẨM */}
              {studioTab === 'detail' && (
                <div className="space-y-2.5">
                  <div className="rounded-xl rounded-tl-xs border border-[#e5e3dd] bg-white p-3.5 text-xs leading-relaxed text-[#1c2220] shadow-2xs dark:border-white/10 dark:bg-[#17201d] dark:text-slate-100 whitespace-pre-wrap">
                    {uiDraft.productDetailTemplate
                      .replace(/\{\{name\}\}/g, 'ChatGPT Business BH2D')
                      .replace(/\{\{price\}\}/g, '45,000đ')
                      .replace(/\{\{stock\}\}/g, 'Còn 18')
                      .replace(/\{\{warranty\}\}/g, 'BH2D (48h)')
                      .replace(
                        /\{\{description\}\}/g,
                        'Tài khoản cấp riêng qua Gmail, giao tự động ngay sau khi thanh toán.',
                      )}
                  </div>

                  <div className="space-y-1 text-center text-[11px] font-medium text-white">
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 5].map((q) => (
                        <div
                          key={q}
                          className="truncate rounded-lg bg-primary-600 px-1.5 py-2"
                        >
                          {`${uiDraft.buyButtonPrefix} ${q}`.trim()}
                        </div>
                      ))}
                    </div>
                    <div className="truncate rounded-lg bg-[#24322e]/70 px-2 py-1.5 text-[10.5px]">
                      (Khi hết hàng: {uiDraft.restockButtonLabel})
                    </div>
                    <div className="flex gap-1">
                      <div className="flex-1 truncate rounded-lg bg-[#24322e]/85 px-2 py-2">
                        {uiDraft.backCategoryLabel}
                      </div>
                      {uiDraft.showRefreshBtn && (
                        <div className="flex-1 truncate rounded-lg bg-[#24322e]/85 px-2 py-2">
                          {uiDraft.refreshBtnLabel}
                        </div>
                      )}
                      <div className="flex-1 truncate rounded-lg bg-[#24322e]/85 px-2 py-2">
                        {uiDraft.homeBtnLabel}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </SurfaceCard>
    </div>
  );
}
