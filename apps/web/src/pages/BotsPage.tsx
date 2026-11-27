import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, ExternalLink, Play, Plus, Save, Settings2, Square, Trash2, Wifi } from 'lucide-react';
import { BotUiConfig, DEFAULT_BOT_UI_CONFIG } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLS,
  NoticeBanner,
  PageHeader,
  SurfaceCard,
  ToggleSwitch,
} from '../components/ui';

interface BotRecord {
  id: number;
  name: string;
  username: string | null;
  telegramBotId: string | null;
  isActive: boolean;
  pollingRunning?: boolean;
  uiConfigJson: Partial<BotUiConfig>;
  _count?: {
    categories: number;
    products: number;
    botUsers: number;
    orders: number;
  };
}

interface ConnectionCheckResult {
  ok: boolean;
  latencyMs: number;
  telegramBotId?: string;
  username?: string | null;
  firstName?: string;
  pollingRunning?: boolean;
  webhookUrl?: string | null;
  pendingUpdateCount?: number;
  lastErrorMessage?: string | null;
  error?: string;
}

export function BotsPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');

  const [editingBot, setEditingBot] = useState<BotRecord | null>(null);
  const [uiDraft, setUiDraft] = useState<BotUiConfig>(DEFAULT_BOT_UI_CONFIG);
  const [editToken, setEditToken] = useState('');
  const [notice, setNotice] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const [checkResults, setCheckResults] = useState<Record<number, ConnectionCheckResult>>({});
  const [checkingBotId, setCheckingBotId] = useState<number | null>(null);

  const { data: bots = [], isLoading } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotRecord[]>('/admin/bots'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/admin/bots', {
        method: 'POST',
        body: JSON.stringify({ name, token, username: username || undefined }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bots'] });
      setShowCreate(false);
      setName('');
      setToken('');
      setUsername('');
      setNotice({ msg: 'Đã thêm Bot mới và mã hóa Token thành công.', tone: 'success' });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi tạo Bot', tone: 'error' }),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { id: number; body: Record<string, unknown> }) =>
      apiFetch(`/admin/bots/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bots'] });
      setEditingBot(null);
      setEditToken('');
      setNotice({ msg: 'Đã lưu cấu hình Giao diện Bot.', tone: 'success' });
    },
    onError: (err) =>
      setNotice({ msg: err instanceof Error ? err.message : 'Lỗi cập nhật', tone: 'error' }),
  });

  const pollingMutation = useMutation({
    mutationFn: (payload: { id: number; action: 'start' | 'stop' }) =>
      apiFetch<{ running: boolean; username?: string }>(
        `/admin/bots/${payload.id}/${payload.action}-polling`,
        { method: 'POST' },
      ),
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['bots'] });
      setNotice({
        msg:
          vars.action === 'start'
            ? `Bot #${vars.id} (@${res.username ?? 'bot'}) đã bật Polling nhận tin Telegram!`
            : `Bot #${vars.id} đã dừng Polling.`,
        tone: 'success',
      });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Lỗi kết nối Telegram (kiểm tra lại Bot Token)',
        tone: 'error',
      }),
  });

  const checkConnectionMutation = useMutation({
    mutationFn: async (id: number) => {
      setCheckingBotId(id);
      return apiFetch<ConnectionCheckResult>(`/admin/bots/${id}/check-connection`, {
        method: 'POST',
      });
    },
    onSuccess: (res, id) => {
      setCheckingBotId(null);
      setCheckResults((prev) => ({ ...prev, [id]: res }));
      qc.invalidateQueries({ queryKey: ['bots'] });
      if (res.ok) {
        setNotice({
          msg: `Kết nối Bot #${id} (@${res.username ?? 'unknown'}) thành công (${res.latencyMs}ms)!`,
          tone: 'success',
        });
      } else {
        setNotice({
          msg: `Kiểm tra kết nối Bot #${id} thất bại: ${res.error ?? 'Token không hợp lệ'}`,
          tone: 'error',
        });
      }
    },
    onError: (err, id) => {
      setCheckingBotId(null);
      setNotice({
        msg: `Lỗi kiểm tra Bot #${id}: ${err instanceof Error ? err.message : 'Không xác định'}`,
        tone: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/admin/bots/${id}`, { method: 'DELETE' }),
    onSuccess: (_res, deletedId) => {
      if (editingBot?.id === deletedId) setEditingBot(null);
      if (searchParams.get('bot_id') === String(deletedId)) {
        const next = new URLSearchParams(searchParams);
        next.delete('bot_id');
        setSearchParams(next, { replace: true });
      }
      qc.invalidateQueries({ queryKey: ['bots'] });
      setNotice({ msg: `Đã xoá Bot #${deletedId}.`, tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Không thể xoá Bot',
        tone: 'error',
      }),
  });

  const openEditor = (bot: BotRecord) => {
    setEditingBot(bot);
    setUiDraft({ ...DEFAULT_BOT_UI_CONFIG, ...(bot.uiConfigJson ?? {}) });
    setEditToken('');
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quản lý Bots & Giao diện Bot"
        subtitle="Mỗi Bot được cô lập dữ liệu độc lập theo bot_id, mã hóa Token AES-256-GCM và xem trước trực tiếp bố cục Telegram."
        actions={
          <button onClick={() => setShowCreate((v) => !v)} className={BTN_PRIMARY}>
            <Plus className="h-4 w-4" />
            Thêm Bot mới
          </button>
        }
      />

      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      {showCreate && (
        <SurfaceCard className="p-5">
          <h2 className="mb-4 text-sm font-bold text-slate-900 dark:text-white">
            Kết nối Bot Telegram mới
          </h2>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Tên cửa hàng / Bot *
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Nexora Hub Store"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Telegram Bot Token (@BotFather) *
              </label>
              <input
                required
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="123456:ABC-DEF..."
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Username (tùy chọn)
              </label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="nexora_shop_bot"
                className={INPUT_CLS}
              />
            </div>
            <div className="flex justify-end gap-2 md:col-span-3">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className={BTN_SECONDARY}
              >
                Huỷ
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className={BTN_PRIMARY}
              >
                Lưu Bot
              </button>
            </div>
          </form>
        </SurfaceCard>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {isLoading ? (
          <SurfaceCard className="h-44 animate-pulse p-5" />
        ) : (
          bots.map((bot) => (
            <SurfaceCard key={bot.id} className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary-50 text-primary-600 dark:bg-primary-500/15 dark:text-primary-400">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">
                        #{bot.id} · {bot.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          bot.pollingRunning
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : 'bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-slate-400'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            bot.pollingRunning ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                        />
                        {bot.pollingRunning ? 'Polling đang chạy' : 'Chưa chạy Polling'}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      {bot.username ? (
                        <a
                          href={`https://t.me/${bot.username}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-primary-600 hover:underline dark:text-primary-400"
                        >
                          @{bot.username}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span>Chưa đồng bộ username</span>
                      )}
                      {bot.telegramBotId && (
                        <span className="font-mono text-[11px] text-slate-400">
                          ID: {bot.telegramBotId}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={bot.isActive}
                  label="Bật/tắt Bot"
                  onChange={() =>
                    updateMutation.mutate({
                      id: bot.id,
                      body: { isActive: !bot.isActive },
                    })
                  }
                />
              </div>

              <div className="grid grid-cols-4 gap-2 rounded-xl bg-slate-50 p-3 text-center text-xs dark:bg-white/[0.03]">
                {[
                  { label: 'Danh mục', val: bot._count?.categories ?? 0 },
                  { label: 'Sản phẩm', val: bot._count?.products ?? 0 },
                  { label: 'Users', val: bot._count?.botUsers ?? 0 },
                  { label: 'Đơn hàng', val: bot._count?.orders ?? 0 },
                ].map((s) => (
                  <div key={s.label}>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {s.val}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {s.label}
                    </div>
                  </div>
                ))}
              </div>

              {checkResults[bot.id] && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    checkResults[bot.id].ok
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300'
                      : 'border-red-200 bg-red-50/80 text-red-700 dark:border-red-500/25 dark:bg-red-500/10 dark:text-red-300'
                  }`}
                >
                  {checkResults[bot.id].ok ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>Telegram API OK</strong> · @{checkResults[bot.id].username} (
                        {checkResults[bot.id].firstName}) · {checkResults[bot.id].latencyMs}ms
                      </span>
                      <span className="text-[11px] opacity-80">
                        Webhook:{' '}
                        {checkResults[bot.id].webhookUrl
                          ? checkResults[bot.id].webhookUrl
                          : 'Chưa gắn (sẵn sàng Polling)'}
                      </span>
                    </div>
                  ) : (
                    <div>
                      <strong>Kết nối thất bại:</strong> {checkResults[bot.id].error}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  onClick={() => checkConnectionMutation.mutate(bot.id)}
                  disabled={checkingBotId === bot.id}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-primary-200 bg-primary-50/70 px-3 py-2 text-xs font-semibold text-primary-700 transition hover:bg-primary-100 disabled:opacity-50 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300 cursor-pointer"
                >
                  <Wifi className="h-3.5 w-3.5" />
                  {checkingBotId === bot.id ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}
                </button>
                <button
                  onClick={() => openEditor(bot)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Giao diện & Token
                </button>
                <button
                  onClick={() => pollingMutation.mutate({ id: bot.id, action: 'start' })}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-600 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  Bật Polling (Local)
                </button>
                <button
                  onClick={() => pollingMutation.mutate({ id: bot.id, action: 'stop' })}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-200 dark:bg-white/[0.06] dark:text-slate-300 cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5" />
                  Dừng
                </button>
                <button
                  onClick={() => {
                    if (
                      window.confirm(
                        `Xoá Bot #${bot.id} "${bot.name}" cùng toàn bộ danh mục/sản phẩm chưa có đơn của bot này?`,
                      )
                    ) {
                      deleteMutation.mutate(bot.id);
                    }
                  }}
                  disabled={deleteMutation.isPending}
                  className="ml-auto inline-flex items-center gap-1 rounded-xl border border-red-200 px-2.5 py-2 text-xs font-medium text-red-600 transition hover:bg-red-50 dark:border-red-500/20 dark:text-red-400 dark:hover:bg-red-500/10 cursor-pointer"
                  title="Xoá Bot"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Xoá
                </button>
              </div>
            </SurfaceCard>
          ))
        )}
      </div>

      {/* Live Telegram UI Editor + Preview */}
      {editingBot && (
        <SurfaceCard className="overflow-hidden border-primary-200 dark:border-primary-500/30">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-white/[0.07]">
            <div>
              <h2 className="font-bold text-slate-900 dark:text-white">
                Giao diện Bot: {editingBot.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tuỳ chỉnh văn bản lời chào /start, hướng dẫn và mẫu trả tài khoản
              </p>
            </div>
            <button
              onClick={() => setEditingBot(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Đóng
            </button>
          </div>

          <div className="grid grid-cols-1 gap-6 p-5 xl:grid-cols-12">
            {/* Form fields */}
            <div className="space-y-4 xl:col-span-7">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Lời dẫn đầu menu (/start)
                </label>
                <textarea
                  rows={3}
                  value={uiDraft.welcomeMessage}
                  onChange={(e) =>
                    setUiDraft({ ...uiDraft, welcomeMessage: e.target.value })
                  }
                  className={INPUT_CLS}
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Hướng dẫn thanh toán (hiện khi tạo đơn)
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
                <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Mẫu tin trả tài khoản ({'{{orderCode}}, {{productName}}, {{warrantyInfo}}, {{credentials}}'})
                </label>
                <textarea
                  rows={4}
                  value={uiDraft.deliveryTemplate}
                  onChange={(e) =>
                    setUiDraft({ ...uiDraft, deliveryTemplate: e.target.value })
                  }
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Liên hệ hỗ trợ / bảo hành
                  </label>
                  <input
                    value={uiDraft.supportContact}
                    onChange={(e) =>
                      setUiDraft({ ...uiDraft, supportContact: e.target.value })
                    }
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Xoay Bot Token mới (để trống nếu giữ nguyên)
                  </label>
                  <input
                    type="password"
                    value={editToken}
                    onChange={(e) => setEditToken(e.target.value)}
                    placeholder="Dán token mới từ @BotFather"
                    className={INPUT_CLS}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  onClick={() =>
                    updateMutation.mutate({
                      id: editingBot.id,
                      body: {
                        uiConfigJson: uiDraft,
                        ...(editToken.trim() ? { token: editToken.trim() } : {}),
                      },
                    })
                  }
                  className={BTN_PRIMARY}
                >
                  <Save className="h-4 w-4" />
                  Lưu cấu hình Bot
                </button>
              </div>
            </div>

            {/* Live Telegram Preview Canvas */}
            <div className="xl:col-span-5">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Xem trước khung chat Telegram
              </div>
              <div className="telegram-preview-canvas rounded-2xl border border-slate-200 p-4 dark:border-white/10">
                <div className="max-w-sm space-y-2">
                  <div className="rounded-2xl rounded-tl-sm bg-white p-3.5 text-xs leading-relaxed text-slate-800 shadow-sm dark:bg-[#182234] dark:text-slate-100 whitespace-pre-wrap">
                    {uiDraft.welcomeMessage}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-center text-[11px] font-medium text-white">
                    <div className="rounded-lg bg-slate-800/75 py-2 backdrop-blur">
                      🤖 ChatGPT
                    </div>
                    <div className="rounded-lg bg-slate-800/75 py-2 backdrop-blur">
                      🛠️ Công cụ AI
                    </div>
                    <div className="col-span-2 rounded-lg bg-slate-800/75 py-2 backdrop-blur">
                      ⭐ ChatGPT Business 45,000đ (Còn 5)
                    </div>
                    <div className="rounded-lg bg-slate-800/75 py-2 backdrop-blur">
                      📦 Đơn của tôi
                    </div>
                    <div className="rounded-lg bg-slate-800/75 py-2 backdrop-blur">
                      🛠 Bảo hành
                    </div>
                    <div className="rounded-lg bg-slate-800/75 py-2 backdrop-blur">
                      🔄 Làm mới
                    </div>
                    <div className="rounded-lg bg-slate-800/75 py-2 backdrop-blur">
                      🏠 Menu chính
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </SurfaceCard>
      )}
    </div>
  );
}
