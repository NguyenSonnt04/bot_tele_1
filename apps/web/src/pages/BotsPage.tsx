import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  Wifi,
} from 'lucide-react';
import { BotUiConfig, DEFAULT_BOT_UI_CONFIG } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  INPUT_CLS,
  Modal,
  NoticeBanner,
  PageHeader,
  SurfaceCard,
  TelegramLogo,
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
  error?: string;
}

export function BotsPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlBotId = searchParams.get('bot_id');

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [showNewToken, setShowNewToken] = useState(false);
  const [username, setUsername] = useState('');

  const [selectedBotId, setSelectedBotId] = useState<number | null>(
    urlBotId ? Number(urlBotId) : null,
  );
  const [uiDraft, setUiDraft] = useState<BotUiConfig>(DEFAULT_BOT_UI_CONFIG);
  const [editName, setEditName] = useState('');
  const [editToken, setEditToken] = useState('');
  const [notice, setNotice] = useState<{
    msg: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);
  const [checkResults, setCheckResults] = useState<
    Record<number, ConnectionCheckResult>
  >({});
  const [checkingBotId, setCheckingBotId] = useState<number | null>(null);

  const { data: bots = [], isLoading } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotRecord[]>('/admin/bots'),
  });

  const selectedBot =
    bots.find((b) => b.id === selectedBotId) ?? bots[0] ?? null;

  useEffect(() => {
    if (!selectedBot) return;
    if (selectedBotId !== selectedBot.id) {
      setSelectedBotId(selectedBot.id);
    }
    setEditName(selectedBot.name);
    setUiDraft({
      ...DEFAULT_BOT_UI_CONFIG,
      ...(selectedBot.uiConfigJson ?? {}),
    });
    setEditToken('');
  }, [selectedBot?.id]);

  const selectBot = (bot: BotRecord) => {
    setSelectedBotId(bot.id);
    setEditName(bot.name);
    setUiDraft({ ...DEFAULT_BOT_UI_CONFIG, ...(bot.uiConfigJson ?? {}) });
    setEditToken('');
    const next = new URLSearchParams(searchParams);
    next.set('bot_id', String(bot.id));
    setSearchParams(next, { replace: true });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<BotRecord>('/admin/bots', {
        method: 'POST',
        body: JSON.stringify({ name, token, username: username || undefined }),
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['bots'] });
      setShowCreate(false);
      setName('');
      setToken('');
      setUsername('');
      setSelectedBotId(created.id);
      setNotice({
        msg: `Đã thêm Bot #${created.id} và mã hóa Token thành công.`,
        tone: 'success',
      });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Lỗi tạo Bot',
        tone: 'error',
      }),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { id: number; body: Record<string, unknown> }) =>
      apiFetch(`/admin/bots/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bots'] });
      setEditToken('');
      setNotice({ msg: 'Đã lưu cấu hình Bot.', tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Lỗi cập nhật',
        tone: 'error',
      }),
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
            ? `Bot #${vars.id} (@${res.username ?? 'bot'}) đã chạy Polling nhận tin Telegram!`
            : `Bot #${vars.id} đã dừng Polling.`,
        tone: 'success',
      });
    },
    onError: (err) =>
      setNotice({
        msg:
          err instanceof Error
            ? err.message
            : 'Lỗi kết nối Telegram (kiểm tra lại Token)',
        tone: 'error',
      }),
  });

  const checkConnectionMutation = useMutation({
    mutationFn: async (id: number) => {
      setCheckingBotId(id);
      return apiFetch<ConnectionCheckResult>(
        `/admin/bots/${id}/check-connection`,
        { method: 'POST' },
      );
    },
    onSuccess: (res, id) => {
      setCheckingBotId(null);
      setCheckResults((prev) => ({ ...prev, [id]: res }));
      qc.invalidateQueries({ queryKey: ['bots'] });
      setNotice(
        res.ok
          ? {
              msg: `Kết nối Bot #${id} (@${res.username ?? 'bot'}) thành công (${res.latencyMs}ms).`,
              tone: 'success',
            }
          : {
              msg: `Bot #${id} kết nối thất bại: ${res.error ?? 'Token không hợp lệ'}`,
              tone: 'error',
            },
      );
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
      if (selectedBotId === deletedId) setSelectedBotId(null);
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

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Quản lý Bots & Giao diện Bot"
        subtitle="Kết nối đa bot theo bot_id, kiểm tra API Telegram, bật Polling local và xem trước bố cục menu trực tiếp."
        actions={
          <button
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#1c2220] px-3.5 text-xs font-semibold text-white transition hover:bg-primary-500 dark:bg-primary-500 dark:hover:bg-primary-600 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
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

      {/* Polished Animated Create Bot Modal */}
      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Thêm Bot Telegram mới"
        subtitle="Kết nối bot từ @BotFather để quản lý kho tài khoản và bán hàng tự động."
        icon={<TelegramLogo className="h-10 w-10" />}
        rawIcon
        maxWidthClass="max-w-[700px]"
        footer={
          <>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64706c] dark:text-slate-400">
              <ShieldCheck className="h-4 w-4 text-primary-500" />
              Token mã hóa AES-256-GCM
            </span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="h-9 rounded-lg border border-[#e3e1db] bg-white px-4 text-xs font-medium text-[#64706c] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-transparent dark:text-slate-300 cursor-pointer"
              >
                Huỷ
              </button>
              <button
                type="submit"
                form="create-bot-form"
                disabled={createMutation.isPending}
                className="h-9 rounded-lg bg-primary-500 px-5 text-xs font-semibold text-white transition hover:bg-primary-600 disabled:opacity-50 cursor-pointer"
              >
                {createMutation.isPending ? 'Đang tạo...' : 'Tạo Bot'}
              </button>
            </div>
          </>
        }
      >
        <form
          id="create-bot-form"
          autoComplete="off"
          onSubmit={handleCreate}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Tên cửa hàng / Bot <span className="text-red-500">*</span>
              </label>
              <input
                required
                autoFocus
                name="bot_display_name"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Shop Tài Khoản AI"
                className="h-10.5 w-full rounded-xl border border-[#e3e1db] bg-[#faf9f6] px-3.5 text-sm text-[#1c2220] placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Username <span className="font-normal text-[#8b9490]">(tuỳ chọn)</span>
              </label>
              <div className="flex h-10.5 items-center overflow-hidden rounded-xl border border-[#e3e1db] bg-[#faf9f6] transition focus-within:border-primary-500 focus-within:bg-white focus-within:ring-3 focus-within:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04]">
                <span className="flex h-full items-center border-r border-[#e7e5e0] bg-[#f2f1ec] px-3 text-xs font-semibold text-[#64706c] dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-400">
                  @
                </span>
                <input
                  name="telegram_bot_handle"
                  autoComplete="off"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/^@/, ''))}
                  placeholder="ten_bot_cua_ban"
                  className="h-full w-full bg-transparent px-3 text-sm text-[#1c2220] placeholder:text-[#9aa39f] focus:outline-none dark:text-white"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
              Telegram Bot Token <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9aa39f]" />
              <input
                required
                type={showNewToken ? 'text' : 'password'}
                name="telegram_bot_api_token"
                autoComplete="new-password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                className="h-10.5 w-full rounded-xl border border-[#e3e1db] bg-[#faf9f6] pl-10 pr-10 font-mono text-xs text-[#1c2220] placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowNewToken((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-[#64706c] hover:text-[#1c2220] dark:hover:text-white cursor-pointer"
                aria-label="Hiện/ẩn token"
              >
                {showNewToken ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Step-by-step guide */}
          <div className="rounded-xl border border-[#e9e7e1] bg-[#faf9f6] p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1c2220] dark:text-slate-100">
                Hướng dẫn lấy Bot Token trên Telegram
              </span>
              <a
                href="https://t.me/BotFather"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md bg-[#229ED9]/10 px-2.5 py-1 text-[11.5px] font-semibold text-[#1884ba] transition hover:bg-[#229ED9]/18 dark:bg-[#229ED9]/20 dark:text-[#6bc4f0]"
              >
                Mở @BotFather
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <ol className="space-y-1.5 text-xs leading-relaxed text-[#55615d] dark:text-slate-300">
              <li className="flex gap-2">
                <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#e9e7e1] text-[10.5px] font-bold text-[#1c2220] dark:bg-white/10 dark:text-slate-200">
                  1
                </span>
                <span>
                  Mở chat với{' '}
                  <a
                    href="https://t.me/BotFather"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-[#1884ba] hover:underline dark:text-[#6bc4f0]"
                  >
                    @BotFather
                  </a>{' '}
                  trên Telegram, bấm <b>Start</b> và gửi lệnh{' '}
                  <code className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-[#1c2220] dark:bg-white/10 dark:text-white">
                    /newbot
                  </code>
                  .
                </span>
              </li>
              <li className="flex gap-2">
                <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#e9e7e1] text-[10.5px] font-bold text-[#1c2220] dark:bg-white/10 dark:text-slate-200">
                  2
                </span>
                <span>
                  Nhập <b>tên hiển thị</b> cho bot, sau đó nhập <b>username</b> kết thúc bằng{' '}
                  <code className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-[#1c2220] dark:bg-white/10 dark:text-white">
                    bot
                  </code>{' '}
                  (VD: <code className="font-mono text-[11px]">shopcuatoi_bot</code>).
                </span>
              </li>
              <li className="flex gap-2">
                <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-[#e9e7e1] text-[10.5px] font-bold text-[#1c2220] dark:bg-white/10 dark:text-slate-200">
                  3
                </span>
                <span>
                  Copy đoạn mã <b>HTTP API</b> (dạng{' '}
                  <code className="font-mono text-[11px]">7123456:AAH...</code>) rồi dán vào ô{' '}
                  <b>Telegram Bot Token</b> ở trên.
                </span>
              </li>
            </ol>
            <p className="mt-2.5 border-t border-[#eceae4] pt-2 text-[11px] text-[#7c8783] dark:border-white/[0.06] dark:text-slate-400">
              Mẹo: Bạn có thể để trống ô Username — hệ thống sẽ tự lấy username thật từ Telegram ngay khi bấm «Kiểm tra» hoặc «Chạy bot».
            </p>
          </div>
        </form>
      </Modal>

      {/* Main Split Workspace: Left Bot List + Right Live Studio & Telegram Preview */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
        {/* Left: Compact Bot Cards */}
        <div className="space-y-3 xl:col-span-5">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              Danh sách Bot ({bots.length})
            </span>
            <span className="text-[11px] text-[#8b9490]">
              Bấm vào thẻ để chỉnh giao diện bên phải
            </span>
          </div>

          {isLoading ? (
            <SurfaceCard className="h-36 animate-pulse p-4" />
          ) : bots.length === 0 ? (
            <SurfaceCard className="p-8 text-center text-sm text-[#64706c]">
              Chưa có Bot nào. Bấm «Thêm Bot mới» ở góc trên để kết nối.
            </SurfaceCard>
          ) : (
            bots.map((bot) => {
              const isSelected = selectedBot?.id === bot.id;
              const check = checkResults[bot.id];
              return (
                <SurfaceCard
                  key={bot.id}
                  className={`p-4 transition cursor-pointer ${
                    isSelected
                      ? 'border-primary-500 ring-2 ring-primary-500/15 dark:border-primary-400'
                      : 'hover:border-[#d5d3cc] dark:hover:border-white/20'
                  }`}
                >
                  <div onClick={() => selectBot(bot)} className="space-y-3">
                    {/* Top line */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <TelegramLogo
                          className={`h-9 w-9 shrink-0 transition ${
                            bot.pollingRunning ? '' : 'opacity-85 saturate-75'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-bold text-[#1c2220] dark:text-white">
                              #{bot.id} · {bot.name}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                bot.pollingRunning
                                  ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/20 dark:text-primary-300'
                                  : 'bg-[#f2f1ec] text-[#64706c] dark:bg-white/[0.06] dark:text-slate-400'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  bot.pollingRunning ? 'bg-primary-500' : 'bg-[#9aa39f]'
                                }`}
                              />
                              {bot.pollingRunning ? 'Polling' : 'Offline'}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-xs text-[#64706c] dark:text-slate-400">
                            {bot.username ? (
                              <a
                                href={`https://t.me/${bot.username}`}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 font-medium text-primary-600 hover:underline dark:text-primary-400"
                              >
                                @{bot.username}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : (
                              <span>Chưa đồng bộ</span>
                            )}
                            {bot.telegramBotId && (
                              <span className="font-mono text-[10.5px] text-[#96a09c]">
                                {bot.telegramBotId}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div onClick={(e) => e.stopPropagation()}>
                        <ToggleSwitch
                          checked={bot.isActive}
                          label="Bật/tắt nhận đơn"
                          onChange={() =>
                            updateMutation.mutate({
                              id: bot.id,
                              body: { isActive: !bot.isActive },
                            })
                          }
                        />
                      </div>
                    </div>

                    {/* Clean Compact Stats Strip */}
                    <div className="flex items-center divide-x divide-[#eceae4] rounded-lg bg-[#faf9f6] py-2 text-center text-xs dark:divide-white/[0.06] dark:bg-white/[0.03]">
                      {[
                        { label: 'Danh mục', val: bot._count?.categories ?? 0 },
                        { label: 'Sản phẩm', val: bot._count?.products ?? 0 },
                        { label: 'Khách', val: bot._count?.botUsers ?? 0 },
                        { label: 'Đơn', val: bot._count?.orders ?? 0 },
                      ].map((s) => (
                        <div key={s.label} className="flex-1">
                          <span className="font-bold text-[#1c2220] dark:text-white">
                            {s.val}
                          </span>{' '}
                          <span className="text-[11px] text-[#64706c] dark:text-slate-400">
                            {s.label}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Inline Connection Check Result */}
                    {check && (
                      <div
                        className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
                          check.ok
                            ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                            : 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-300'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          {check.ok
                            ? `Telegram OK · ${check.latencyMs}ms · ${check.webhookUrl ? 'Webhook' : 'Sẵn sàng Polling'}`
                            : check.error}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Slim Footer Action Bar (only 3 tight controls!) */}
                  <div className="mt-3 flex items-center justify-between border-t border-[#f0eee9] pt-2.5 dark:border-white/[0.06]">
                    <div className="flex items-center gap-1.5">
                      {bot.pollingRunning ? (
                        <button
                          type="button"
                          onClick={() =>
                            pollingMutation.mutate({ id: bot.id, action: 'stop' })
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-amber-50 px-2.5 text-[11.5px] font-semibold text-amber-700 transition hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 cursor-pointer"
                        >
                          <Square className="h-3 w-3" />
                          Dừng
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            pollingMutation.mutate({ id: bot.id, action: 'start' })
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-primary-500 px-2.5 text-[11.5px] font-semibold text-white transition hover:bg-primary-600 cursor-pointer"
                        >
                          <Play className="h-3 w-3" />
                          Chạy bot
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={checkingBotId === bot.id}
                        onClick={() => checkConnectionMutation.mutate(bot.id)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-[#e3e1db] bg-white px-2.5 text-[11.5px] font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
                      >
                        <Wifi className="h-3 w-3 text-primary-500" />
                        {checkingBotId === bot.id ? 'Đang test...' : 'Kiểm tra'}
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={deleteMutation.isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Xoá Bot #${bot.id} "${bot.name}" cùng danh mục/sản phẩm chưa có đơn của bot này?`,
                          )
                        ) {
                          deleteMutation.mutate(bot.id);
                        }
                      }}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#8b9490] transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
                      title="Xoá Bot"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </SurfaceCard>
              );
            })
          )}
        </div>

        {/* Right: Always-visible Bot Studio & Live Telegram Preview */}
        <div className="xl:col-span-7">
          {!selectedBot ? (
            <SurfaceCard className="p-10 text-center text-sm text-[#64706c]">
              Chọn một Bot bên trái để cấu hình giao diện và xem trước menu Telegram.
            </SurfaceCard>
          ) : (
            <SurfaceCard className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eceae4] bg-[#faf9f6] px-5 py-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div>
                  <h2 className="text-sm font-bold text-[#1c2220] dark:text-white">
                    Cấu hình Giao diện & Token · #{selectedBot.id} {selectedBot.name}
                  </h2>
                  <p className="text-[11.5px] text-[#64706c] dark:text-slate-400">
                    Chỉnh sửa văn bản lời chào `/start`, mẫu giao tài khoản và xem trước trực tiếp
                  </p>
                </div>
                <button
                  type="button"
                  disabled={updateMutation.isPending}
                  onClick={() =>
                    updateMutation.mutate({
                      id: selectedBot.id,
                      body: {
                        name: editName.trim() || selectedBot.name,
                        uiConfigJson: uiDraft,
                        ...(editToken.trim() ? { token: editToken.trim() } : {}),
                      },
                    })
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary-500 px-3.5 text-xs font-semibold text-white transition hover:bg-primary-600 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  Lưu thay đổi
                </button>
              </div>

              <div className="grid grid-cols-1 gap-5 p-5 lg:grid-cols-12">
                {/* Editor Fields */}
                <div className="space-y-3.5 lg:col-span-7">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-300">
                        Tên Bot hiển thị
                      </label>
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className={`${INPUT_CLS} !py-2 !text-xs`}
                      />
                    </div>
                    <div>
                      <label className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-[#64706c] dark:text-slate-300">
                        <KeyRound className="h-3 w-3" />
                        Đổi Bot Token (để trống nếu giữ)
                      </label>
                      <input
                        type="password"
                        name="bot_rotate_token"
                        autoComplete="new-password"
                        value={editToken}
                        onChange={(e) => setEditToken(e.target.value)}
                        placeholder="Dán token mới từ @BotFather"
                        className={`${INPUT_CLS} !py-2 !text-xs`}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-300">
                      Lời chào đầu menu (/start)
                    </label>
                    <textarea
                      rows={3}
                      value={uiDraft.welcomeMessage}
                      onChange={(e) =>
                        setUiDraft({ ...uiDraft, welcomeMessage: e.target.value })
                      }
                      className={`${INPUT_CLS} !py-2 !text-xs`}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-300">
                      Hướng dẫn thanh toán (hiện khi khách tạo đơn)
                    </label>
                    <textarea
                      rows={2}
                      value={uiDraft.paymentGuide}
                      onChange={(e) =>
                        setUiDraft({ ...uiDraft, paymentGuide: e.target.value })
                      }
                      className={`${INPUT_CLS} !py-2 !text-xs`}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-300">
                      Mẫu tin trả tài khoản ({'{{orderCode}}, {{productName}}, {{warrantyInfo}}, {{credentials}}'})
                    </label>
                    <textarea
                      rows={3}
                      value={uiDraft.deliveryTemplate}
                      onChange={(e) =>
                        setUiDraft({ ...uiDraft, deliveryTemplate: e.target.value })
                      }
                      className={`${INPUT_CLS} !py-2 font-mono !text-[11.5px]`}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-300">
                      Thông tin liên hệ hỗ trợ / bảo hành
                    </label>
                    <input
                      value={uiDraft.supportContact}
                      onChange={(e) =>
                        setUiDraft({ ...uiDraft, supportContact: e.target.value })
                      }
                      className={`${INPUT_CLS} !py-2 !text-xs`}
                    />
                  </div>
                </div>

                {/* Live Telegram Preview Phone Canvas */}
                <div className="lg:col-span-5 flex flex-col">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#64706c] dark:text-slate-400">
                    <span>Xem trước trên Telegram</span>
                    <span className="font-mono text-[10.5px] text-primary-600 dark:text-primary-400">
                      {selectedBot.username ? `@${selectedBot.username}` : selectedBot.name}
                    </span>
                  </div>
                  <div className="telegram-preview-canvas flex-1 rounded-xl border border-[#e3e1db] p-3.5 dark:border-white/10">
                    <div className="space-y-2">
                      <div className="flex justify-end">
                        <span className="rounded-xl rounded-br-xs bg-primary-500 px-3 py-1 text-[11px] font-medium text-white">
                          /start
                        </span>
                      </div>

                      <div className="rounded-xl rounded-tl-xs border border-[#e5e3dd] bg-white p-3 text-[11.5px] leading-relaxed text-[#1c2220] shadow-2xs dark:border-white/10 dark:bg-[#17201d] dark:text-slate-100 whitespace-pre-wrap">
                        {uiDraft.welcomeMessage}
                      </div>

                      <div className="grid grid-cols-2 gap-1 text-center text-[10.5px] font-medium text-white">
                        <div className="rounded-lg bg-[#24322e]/90 py-1.5">
                          🤖 Danh mục 1
                        </div>
                        <div className="rounded-lg bg-[#24322e]/90 py-1.5">
                          🛠️ Danh mục 2
                        </div>
                        <div className="col-span-2 rounded-lg bg-[#24322e]/90 py-1.5">
                          ⭐ Sản phẩm ghim ★ · 45,000đ (Còn 5)
                        </div>
                        <div className="rounded-lg bg-[#24322e]/90 py-1.5">
                          📦 Đơn của tôi
                        </div>
                        <div className="rounded-lg bg-[#24322e]/90 py-1.5">
                          🛠 Bảo hành
                        </div>
                        <div className="rounded-lg bg-[#24322e]/90 py-1.5">
                          🔄 Làm mới
                        </div>
                        <div className="rounded-lg bg-[#24322e]/90 py-1.5">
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
      </div>
    </div>
  );
}
