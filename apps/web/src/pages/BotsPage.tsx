import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Palette,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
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
  createdAt?: string;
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
  checkedAt?: number;
}

function ConnectionCheckButton({
  checking,
  result,
  label = 'Kiểm tra',
  onClick,
}: {
  checking: boolean;
  result?: ConnectionCheckResult;
  label?: string;
  onClick: () => void;
}) {
  if (checking) {
    return (
      <button
        type="button"
        disabled
        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-primary-200 bg-primary-50/70 px-2.5 text-[11.5px] font-medium text-primary-700 transition dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300"
      >
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>Đang test...</span>
      </button>
    );
  }

  if (result?.ok) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={`Telegram API OK (${result.latencyMs}ms) · ${
          result.webhookUrl ? `Webhook: ${result.webhookUrl}` : 'Sẵn sàng Polling'
        } — Bấm để kiểm tra lại`}
        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-emerald-300/80 bg-emerald-50 px-2.5 text-[11.5px] font-semibold text-emerald-700 transition hover:bg-emerald-100/80 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
      >
        <span
          key={`ok-${result.checkedAt}`}
          className="animate-check-pop inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-emerald-500 text-white"
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            className="h-2.5 w-2.5"
            aria-hidden="true"
          >
            <path
              d="M3.5 8.5L6.5 11.5L12.5 4.5"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="animate-check-draw"
            />
          </svg>
        </span>
        <span>OK · {result.latencyMs}ms</span>
      </button>
    );
  }

  if (result && !result.ok) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={`${result.error ?? 'Token không hợp lệ hoặc mất mạng'} — Bấm để thử lại`}
        className="animate-check-shake inline-flex h-7 items-center gap-1.5 rounded-md border border-red-300/80 bg-red-50 px-2.5 text-[11.5px] font-semibold text-red-600 transition hover:bg-red-100/80 dark:border-red-500/35 dark:bg-red-500/15 dark:text-red-300 cursor-pointer"
      >
        <span
          key={`err-${result.checkedAt}`}
          className="animate-check-pop inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-red-500 text-white"
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            className="h-2.5 w-2.5"
            aria-hidden="true"
          >
            <path
              d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              className="animate-check-draw"
            />
          </svg>
        </span>
        <span>Lỗi kết nối</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#e3e1db] bg-white px-2.5 text-[11.5px] font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
    >
      <Wifi className="h-3 w-3 text-primary-500" />
      <span>{label}</span>
    </button>
  );
}

export function BotsPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlBotId = searchParams.get('bot_id');

  // Create Modal state
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [showNewToken, setShowNewToken] = useState(false);
  const [username, setUsername] = useState('');

  // Right-side Inline Editor state
  const [selectedBotId, setSelectedBotId] = useState<number | null>(
    urlBotId ? Number(urlBotId) : null,
  );
  const [editName, setEditName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editToken, setEditToken] = useState('');
  const [showEditToken, setShowEditToken] = useState(false);

  const [notice, setNotice] = useState<{
    msg: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);
  const [checkResults, setCheckResults] = useState<
    Record<number, ConnectionCheckResult>
  >({});
  const [checkingBotId, setCheckingBotId] = useState<number | null>(null);
  const checkTimersRef = useRef<Record<number, ReturnType<typeof setTimeout>>>({});

  const scheduleCheckClear = (id: number) => {
    if (checkTimersRef.current[id]) clearTimeout(checkTimersRef.current[id]);
    checkTimersRef.current[id] = setTimeout(() => {
      setCheckResults((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 6000);
  };

  useEffect(() => {
    return () => {
      Object.values(checkTimersRef.current).forEach(clearTimeout);
    };
  }, []);

  const { data: bots = [], isLoading } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotRecord[]>('/admin/bots'),
  });

  const selectedBot =
    bots.find((b) => b.id === selectedBotId) ??
    bots.find((b) => String(b.id) === urlBotId) ??
    bots[0] ??
    null;

  useEffect(() => {
    if (!selectedBot) return;
    if (selectedBotId !== selectedBot.id) {
      setSelectedBotId(selectedBot.id);
    }
    setEditName(selectedBot.name);
    setEditUsername(selectedBot.username ?? '');
    setEditToken('');
    setShowEditToken(false);
  }, [selectedBot?.id, selectedBot?.name, selectedBot?.username]);

  const selectBot = (bot: BotRecord) => {
    setSelectedBotId(bot.id);
    setEditName(bot.name);
    setEditUsername(bot.username ?? '');
    setEditToken('');
    setShowEditToken(false);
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
      setNotice({ msg: 'Đã lưu thông tin Bot thành công.', tone: 'success' });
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
      setCheckResults((prev) => ({
        ...prev,
        [id]: { ...res, checkedAt: Date.now() },
      }));
      scheduleCheckClear(id);
      qc.invalidateQueries({ queryKey: ['bots'] });
    },
    onError: (err, id) => {
      setCheckingBotId(null);
      setCheckResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          latencyMs: 0,
          error: err instanceof Error ? err.message : 'Không kết nối được API',
          checkedAt: Date.now(),
        },
      }));
      scheduleCheckClear(id);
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

  const handleSaveSelected = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedBot) return;
    updateMutation.mutate({
      id: selectedBot.id,
      body: {
        name: editName.trim() || selectedBot.name,
        username: editUsername.trim() || '',
        ...(editToken.trim() ? { token: editToken.trim() } : {}),
      },
    });
  };

  const selectedCheck = selectedBot ? checkResults[selectedBot.id] : undefined;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quản lý Bot"
        subtitle="Kết nối đa bot theo bot_id, quản lý trạng thái Polling, kiểm tra kết nối và chỉnh sửa thông tin Bot."
        actions={
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#1c2220] px-3.5 text-xs font-semibold text-white transition hover:bg-[#101413] dark:bg-primary-500 dark:hover:bg-primary-600 cursor-pointer"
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

      {/* Modal: Create Bot */}
      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Thêm Bot Telegram mới"
        subtitle="Kết nối bot từ @BotFather để quản lý kho tài khoản và bán hàng tự động."
        icon={<TelegramLogo className="h-10 w-10" />}
        rawIcon
        maxWidthClass="max-w-[900px]"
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

      {/* Split Workspace: Left Bot List + Right Inline Edit & Connection Panel */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
        {/* Left: Compact Bot Cards */}
        <div className="space-y-3 xl:col-span-5">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              Danh sách Bot ({bots.length})
            </span>
            <span className="text-[11px] text-[#8b9490]">
              Chọn Bot để sửa ở bên phải
            </span>
          </div>

          {isLoading ? (
            <SurfaceCard className="h-40 animate-pulse p-5" />
          ) : bots.length === 0 ? (
            <SurfaceCard className="p-10 text-center space-y-3">
              <p className="text-sm text-[#64706c]">
                Chưa có Bot Telegram nào được kết nối.
              </p>
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-primary-500 px-4 text-xs font-semibold text-white hover:bg-primary-600 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm Bot mới
              </button>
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
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <TelegramLogo
                          className={`h-9.5 w-9.5 shrink-0 transition ${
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

                    <div className="flex items-center divide-x divide-[#eceae4] rounded-lg bg-[#faf9f6] py-2 text-center text-xs dark:divide-white/[0.06] dark:bg-white/[0.03]">
                      {[
                        { label: 'Danh mục', val: bot._count?.categories ?? 0 },
                        { label: 'Sản phẩm', val: bot._count?.products ?? 0 },
                        { label: 'Khách', val: bot._count?.botUsers ?? 0 },
                        { label: 'Đơn', val: bot._count?.orders ?? 0 },
                      ].map((s) => (
                      <div className="flex-1" key={s.label}>
                        <span className="font-bold text-[#1c2220] dark:text-white">
                          {s.val}
                        </span>{' '}
                        <span className="text-[11px] text-[#64706c] dark:text-slate-400">
                          {s.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Quick card actions */}
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#f0eee9] pt-2.5 dark:border-white/[0.06]">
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

                    <ConnectionCheckButton
                      checking={checkingBotId === bot.id}
                      result={check}
                      label="Kiểm tra"
                      onClick={() => checkConnectionMutation.mutate(bot.id)}
                    />

                      <Link
                        to={`/admin/bot-ui?bot_id=${bot.id}`}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-[#e3e1db] bg-white px-2.5 text-[11.5px] font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
                      >
                        <Palette className="h-3 w-3 text-[#64706c]" />
                        Giao diện
                      </Link>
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

        {/* Right: Always-visible Edit Bot & Connection Panel */}
        <div className="xl:col-span-7">
          {!selectedBot ? (
            <SurfaceCard className="p-12 text-center text-sm text-[#64706c]">
              Chọn một Bot bên trái để xem thông tin kết nối và chỉnh sửa.
            </SurfaceCard>
          ) : (
            <SurfaceCard className="overflow-hidden">
              {/* Panel Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eceae4] bg-[#faf9f6] px-6 py-4 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="flex items-center gap-3 min-w-0">
                  <TelegramLogo className="h-9.5 w-9.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-[15px] font-bold text-[#1c2220] dark:text-white">
                        Chỉnh sửa Bot #{selectedBot.id} · {selectedBot.name}
                      </h2>
                    </div>
                    <p className="text-xs text-[#64706c] dark:text-slate-400">
                      Cập nhật tên hiển thị, username, xoay vòng Bot Token và trạng thái kết nối Telegram
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Link
                    to={`/admin/bot-ui?bot_id=${selectedBot.id}`}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-[#e3e1db] bg-white px-3 text-xs font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
                  >
                    <Palette className="h-3.5 w-3.5 text-primary-600" />
                    Sửa giao diện 5 tab
                  </Link>
                  <button
                    type="submit"
                    form="inline-edit-bot-form"
                    disabled={updateMutation.isPending}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-primary-500 px-4 text-xs font-semibold text-white transition hover:bg-primary-600 disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {updateMutation.isPending ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </button>
                </div>
              </div>

              {/* Form Body */}
              <form
                id="inline-edit-bot-form"
                autoComplete="off"
                onSubmit={handleSaveSelected}
                className="space-y-5 p-6"
              >
                {/* Basic Info */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Tên cửa hàng / Bot <span className="text-red-500">*</span>
                    </label>
                    <input
                      required
                      name="panel_bot_display_name"
                      autoComplete="off"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="h-10.5 w-full rounded-xl border border-[#e3e1db] bg-[#faf9f6] px-3.5 text-sm text-[#1c2220] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Username Telegram
                    </label>
                    <div className="flex h-10.5 items-center overflow-hidden rounded-xl border border-[#e3e1db] bg-[#faf9f6] transition focus-within:border-primary-500 focus-within:bg-white focus-within:ring-3 focus-within:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04]">
                      <span className="flex h-full items-center border-r border-[#e7e5e0] bg-[#f2f1ec] px-3 text-xs font-semibold text-[#64706c] dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-400">
                        @
                      </span>
                      <input
                        name="panel_bot_username"
                        autoComplete="off"
                        value={editUsername}
                        onChange={(e) =>
                          setEditUsername(e.target.value.replace(/^@/, ''))
                        }
                        placeholder="ten_bot_cua_ban"
                        className="h-full w-full bg-transparent px-3 text-sm text-[#1c2220] placeholder:text-[#9aa39f] focus:outline-none dark:text-white"
                      />
                    </div>
                  </div>
                </div>

                {/* Token Rotation */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Đổi Telegram Bot Token{' '}
                    <span className="font-normal text-[#8b9490]">
                      (để trống nếu giữ nguyên token đang mã hóa)
                    </span>
                  </label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9aa39f]" />
                    <input
                      type={showEditToken ? 'text' : 'password'}
                      name="panel_bot_rotate_token"
                      autoComplete="new-password"
                      value={editToken}
                      onChange={(e) => setEditToken(e.target.value)}
                      placeholder="Dán token mới từ @BotFather nếu muốn thay..."
                      className="h-10.5 w-full rounded-xl border border-[#e3e1db] bg-[#faf9f6] pl-10 pr-10 font-mono text-xs text-[#1c2220] placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEditToken((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-[#64706c] hover:text-[#1c2220] dark:hover:text-white cursor-pointer"
                      aria-label="Hiện/ẩn token"
                    >
                      {showEditToken ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-[#7c8783]">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary-500" />
                    Token cũ không bao giờ hiển thị lại dạng rõ; khi đổi token mới hệ thống sẽ tự làm mới phiên kết nối Telegram.
                  </p>
                </div>

                {/* Active Status Toggle Box */}
                <div className="flex items-center justify-between gap-4 rounded-xl border border-[#ebe9e3] bg-[#faf9f6] px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div>
                    <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-100">
                      Trạng thái nhận đơn của Bot
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[#64706c] dark:text-slate-400">
                      Tắt tạm thời khi bảo trì kho mà không cần xoá Bot hay ngắt lịch sử đơn hàng.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={selectedBot.isActive}
                    onChange={() =>
                      updateMutation.mutate({
                        id: selectedBot.id,
                        body: { isActive: !selectedBot.isActive },
                      })
                    }
                  />
                </div>

                {/* Connection & Runtime Summary */}
                <div className="rounded-xl border border-[#ebe9e3] bg-[#faf9f6] p-4 space-y-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#1c2220] dark:text-white">
                      Trạng thái kết nối Telegram & Lối tắt dữ liệu
                    </span>
                    <div className="flex items-center gap-1.5">
                      {selectedBot.pollingRunning ? (
                        <button
                          type="button"
                          onClick={() =>
                            pollingMutation.mutate({
                              id: selectedBot.id,
                              action: 'stop',
                            })
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-amber-50 px-2.5 text-[11.5px] font-semibold text-amber-700 hover:bg-amber-100 cursor-pointer"
                        >
                          <Square className="h-3 w-3" />
                          Dừng Polling
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            pollingMutation.mutate({
                              id: selectedBot.id,
                              action: 'start',
                            })
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-primary-500 px-2.5 text-[11.5px] font-semibold text-white hover:bg-primary-600 cursor-pointer"
                        >
                          <Play className="h-3 w-3" />
                          Chạy Polling
                        </button>
                      )}
                      <ConnectionCheckButton
                        checking={checkingBotId === selectedBot.id}
                        result={selectedCheck}
                        label="Kiểm tra API"
                        onClick={() =>
                          checkConnectionMutation.mutate(selectedBot.id)
                        }
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 text-xs">
                    <div className="rounded-lg border border-[#ebe9e3] bg-white px-3 py-2.5 dark:border-white/[0.07] dark:bg-[#121816]">
                      <div className="text-[10.5px] text-[#8b9490]">
                        Telegram Bot ID
                      </div>
                      <div className="mt-0.5 font-mono font-semibold text-[#1c2220] dark:text-white">
                        {selectedBot.telegramBotId ?? 'Chưa đồng bộ'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#ebe9e3] bg-white px-3 py-2.5 dark:border-white/[0.07] dark:bg-[#121816]">
                      <div className="text-[10.5px] text-[#8b9490]">
                        Chế độ nhận tin
                      </div>
                      <div className="mt-0.5 font-semibold text-[#1c2220] dark:text-white">
                        {selectedBot.pollingRunning
                          ? 'Đang chạy Polling'
                          : 'Chưa bật Polling'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#ebe9e3] bg-white px-3 py-2.5 dark:border-white/[0.07] dark:bg-[#121816]">
                      <div className="text-[10.5px] text-[#8b9490]">
                        Mở trên Telegram
                      </div>
                      <div className="mt-0.5 truncate">
                        {selectedBot.username ? (
                          <a
                            href={`https://t.me/${selectedBot.username}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-primary-600 hover:underline dark:text-primary-400"
                          >
                            t.me/{selectedBot.username}
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="text-[#9aa39f]">Chưa có</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Quick Jumps to Bot Data */}
                  <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                    {[
                      {
                        label: 'Danh mục',
                        val: selectedBot._count?.categories ?? 0,
                        to: `/admin/categories?bot_id=${selectedBot.id}`,
                      },
                      {
                        label: 'Sản phẩm',
                        val: selectedBot._count?.products ?? 0,
                        to: `/admin/products?bot_id=${selectedBot.id}`,
                      },
                      {
                        label: 'Khách hàng',
                        val: selectedBot._count?.botUsers ?? 0,
                        to: `/admin/users?bot_id=${selectedBot.id}`,
                      },
                      {
                        label: 'Đơn hàng',
                        val: selectedBot._count?.orders ?? 0,
                        to: `/admin/orders?bot_id=${selectedBot.id}`,
                      },
                    ].map((link) => (
                      <Link
                        key={link.label}
                        to={link.to}
                        className="group flex items-center justify-between rounded-lg border border-[#e7e5e0] bg-white px-3 py-2 text-xs transition hover:border-primary-400 dark:border-white/[0.07] dark:bg-[#121816]"
                      >
                        <div>
                          <div className="font-bold text-[#1c2220] dark:text-white">
                            {link.val}
                          </div>
                          <div className="text-[10.5px] text-[#64706c] dark:text-slate-400">
                            {link.label}
                          </div>
                        </div>
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#9aa39f] transition group-hover:text-primary-600" />
                      </Link>
                    ))}
                  </div>
                </div>

                {/* Danger Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#f0eee9] pt-4 dark:border-white/[0.07]">
                  <span className="text-[11.5px] text-[#8b9490]">
                    Bot đã phát sinh đơn hàng sẽ được bảo vệ khỏi xoá cứng để giữ lịch sử doanh thu.
                  </span>
                  <button
                    type="button"
                    disabled={deleteMutation.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Xoá Bot #${selectedBot.id} "${selectedBot.name}" cùng danh mục/sản phẩm chưa có đơn của bot này?`,
                        )
                      ) {
                        deleteMutation.mutate(selectedBot.id);
                      }
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-3 text-xs font-semibold text-red-600 transition hover:bg-red-100 disabled:opacity-50 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Xoá Bot này
                  </button>
                </div>
              </form>
            </SurfaceCard>
          )}
        </div>
      </div>
    </div>
  );
}
