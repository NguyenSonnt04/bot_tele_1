import { Button } from '../components/ui/button';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  BookOpen,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Palette,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  Drawer,
  Modal,
  PageHeader,
  SurfaceCard,
  TelegramLogo,
  Toast,
  ToastState,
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
      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2.5 text-[11.5px] font-medium text-[#1c2220] transition hover:bg-neutral-100 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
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

  // Create Modal & Guide Drawer state
  const [showCreate, setShowCreate] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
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
  const [savedSnapshot, setSavedSnapshot] = useState<{
    name: string;
    username: string;
  }>({ name: '', username: '' });
  const [syncedBotId, setSyncedBotId] = useState<number | null>(null);

  const [toast, setToast] = useState<ToastState | null>(null);
  const handleCloseToast = useCallback(() => setToast(null), []);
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
    const nextName = selectedBot.name;
    const nextUsername = selectedBot.username ?? '';
    setEditName(nextName);
    setEditUsername(nextUsername);
    setEditToken('');
    setShowEditToken(false);
    setSavedSnapshot({
      name: nextName.trim(),
      username: nextUsername.trim(),
    });
    setSyncedBotId(selectedBot.id);
  }, [selectedBot?.id, selectedBot?.name, selectedBot?.username]);

  const selectBot = (bot: BotRecord) => {
    const nextName = bot.name;
    const nextUsername = bot.username ?? '';
    setSelectedBotId(bot.id);
    setEditName(nextName);
    setEditUsername(nextUsername);
    setEditToken('');
    setShowEditToken(false);
    setSavedSnapshot({
      name: nextName.trim(),
      username: nextUsername.trim(),
    });
    setSyncedBotId(bot.id);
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
      setToast({
        id: Date.now(),
        msg: `Đã thêm Bot #${created.id} và mã hóa Token thành công`,
        tone: 'success',
      });
    },
    onError: (err) =>
      setToast({
        id: Date.now(),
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
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['bots'] });
      const nextName = String(vars.body.name ?? '').trim();
      const nextUsername = String(vars.body.username ?? '').trim();
      setEditName(nextName);
      setEditUsername(nextUsername);
      setEditToken('');
      setShowEditToken(false);
      setSavedSnapshot({ name: nextName, username: nextUsername });
      setToast({
        id: Date.now(),
        msg: 'Đã lưu thông tin Bot thành công',
        tone: 'success',
      });
    },
    onError: (err) =>
      setToast({
        id: Date.now(),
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
      setToast({
        id: Date.now(),
        msg:
          vars.action === 'start'
            ? `Bot #${vars.id} (@${res.username ?? 'bot'}) đã bật và đang nhận tin Telegram`
            : `Bot #${vars.id} đã tạm tắt`,
        tone: 'success',
      });
    },
    onError: (err) =>
      setToast({
        id: Date.now(),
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
      setToast({
        id: Date.now(),
        msg: `Đã xoá Bot #${deletedId}`,
        tone: 'success',
      });
    },
    onError: (err) =>
      setToast({
        id: Date.now(),
        msg: err instanceof Error ? err.message : 'Không thể xoá Bot',
        tone: 'error',
      }),
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  const hasChanges =
    !!selectedBot &&
    syncedBotId === selectedBot.id &&
    editName.trim().length > 0 &&
    (editName.trim() !== savedSnapshot.name ||
      editUsername.trim() !== savedSnapshot.username ||
      editToken.trim().length > 0);

  const isSavingForm = updateMutation.isPending;

  const isTogglingBot = (botId: number) =>
    pollingMutation.isPending && pollingMutation.variables?.id === botId;

  const handleToggleBot = (bot: BotRecord) => {
    if (isTogglingBot(bot.id)) return;
    pollingMutation.mutate({
      id: bot.id,
      action: bot.pollingRunning ? 'stop' : 'start',
    });
  };

  const handleSaveSelected = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedBot || !hasChanges) return;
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
          <>
            <Button size="toolbar" variant="toolbarSecondary"
              type="button"
              onClick={() => setShowGuide(true)}
            >
              <BookOpen className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" />
              Hướng dẫn
            </Button>
            <Button size="toolbar" variant="toolbarPrimary"
              type="button"
              onClick={() => setShowCreate(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm Bot mới
            </Button>
          </>
        }
      />

      <Toast toast={toast} onClose={handleCloseToast} />

      {/* Beginner Guide Slide-Over Drawer */}
      <Drawer
        open={showGuide}
        onClose={() => setShowGuide(false)}
        title="Hướng dẫn cho người mới"
        subtitle="Các bước tạo, kết nối và vận hành Bot Telegram trên BotDesk"
        maxWidthClass="md:max-w-[70vw] lg:max-w-[50vw]"
        footer={
          <>
            <a
              href="https://t.me/BotFather"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#229ED9]/10 px-3.5 py-2 text-xs font-semibold text-[#1884ba] transition hover:bg-[#229ED9]/18 dark:bg-[#229ED9]/20 dark:text-[#6bc4f0]"
            >
              Mở @BotFather
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <div className="flex items-center gap-2">
              <Button size="toolbar" variant="toolbarPrimary"
                type="button"
                onClick={() => {
                  setShowGuide(false);
                  setShowCreate(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm Bot mới
              </Button>
              <Button size="toolbar" variant="toolbarPrimary"
                type="button"
                onClick={() => setShowGuide(false)}
              >
                Đã hiểu
              </Button>
            </div>
          </>
        }
      >
        <div className="space-y-6">
          {/* Step-by-step Onboarding Card */}
          <div className="space-y-3.5 rounded-2xl border border-neutral-200 bg-neutral-50 p-5 dark:border-white/[0.07] dark:bg-white/[0.03]">
            <div className="text-xs font-bold uppercase tracking-wider text-primary-700 dark:text-primary-400">
              Lộ trình 4 bước bắt đầu nhanh
            </div>
            <ol className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 text-[13px] leading-relaxed text-[#4b5753] dark:text-slate-300">
              <li className="flex gap-3 rounded-xl border border-neutral-200 bg-white p-4 dark:border-white/[0.06] dark:bg-[#141b18]">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-500 text-xs font-bold text-white">
                  1
                </span>
                <div>
                  <div className="font-semibold text-[#1c2220] dark:text-white">
                    Tạo Bot và lấy Token từ @BotFather
                  </div>
                  <p className="mt-1 text-xs leading-relaxed">
                    Mở chat với{' '}
                    <a
                      href="https://t.me/BotFather"
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-[#1884ba] hover:underline dark:text-[#6bc4f0]"
                    >
                      @BotFather
                    </a>{' '}
                    trên Telegram, gửi lệnh{' '}
                    <code className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-[#1c2220] dark:bg-white/10 dark:text-white">
                      /newbot
                    </code>
                    , nhập tên cửa hàng và username kết thúc bằng{' '}
                    <code className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-[#1c2220] dark:bg-white/10 dark:text-white">
                      bot
                    </code>
                    , sau đó sao chép đoạn mã <b>HTTP API Token</b>.
                  </p>
                </div>
              </li>

              <li className="flex gap-3 rounded-xl border border-neutral-200 bg-white p-4 dark:border-white/[0.06] dark:bg-[#141b18]">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-500 text-xs font-bold text-white">
                  2
                </span>
                <div>
                  <div className="font-semibold text-[#1c2220] dark:text-white">
                    Thêm Bot vào hệ thống
                  </div>
                  <p className="mt-1 text-xs leading-relaxed">
                    Bấm nút <b>+ Thêm Bot mới</b> ở góc trên phải, nhập tên hiển thị và dán Token vừa lấy. Bạn có thể để trống ô Username để hệ thống tự đồng bộ từ Telegram.
                  </p>
                </div>
              </li>

              <li className="flex gap-3 rounded-xl border border-neutral-200 bg-white p-4 dark:border-white/[0.06] dark:bg-[#141b18]">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-500 text-xs font-bold text-white">
                  3
                </span>
                <div>
                  <div className="font-semibold text-[#1c2220] dark:text-white">
                    Kiểm tra kết nối &amp; bật công tắc hoạt động
                  </div>
                  <p className="mt-1 text-xs leading-relaxed">
                    Bấm <b>Kiểm tra</b> để xác nhận Token hợp lệ, sau đó gạt <b>công tắc xanh</b> trên thẻ Bot để chuyển sang trạng thái <b>Đang chạy</b> và bắt đầu nhận lệnh{' '}
                    <code className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-[#1c2220] dark:bg-white/10 dark:text-white">
                      /start
                    </code>{' '}
                    từ khách hàng.
                  </p>
                </div>
              </li>

              <li className="flex gap-3 rounded-xl border border-neutral-200 bg-white p-4 dark:border-white/[0.06] dark:bg-[#141b18]">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-500 text-xs font-bold text-white">
                  4
                </span>
                <div>
                  <div className="font-semibold text-[#1c2220] dark:text-white">
                    Tuỳ chỉnh giao diện &amp; thêm sản phẩm
                  </div>
                  <p className="mt-1 text-xs leading-relaxed">
                    Mở mục <b>Giao diện</b> để chỉnh lời chào, số cột nút và mẫu tin nhắn 5 màn hình; sau đó tạo <b>Danh mục</b> và nạp kho ở <b>Sản phẩm &amp; Kho</b> để bot bán tự động.
                  </p>
                </div>
              </li>
            </ol>
          </div>

          {/* Controls Reference Card */}
          <div className="space-y-3.5 rounded-2xl border border-neutral-200 p-5 dark:border-white/[0.08]">
            <div className="text-xs font-bold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              Ý nghĩa các nút &amp; chức năng
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-xl border border-neutral-100 bg-neutral-50/70 p-3.5 dark:border-white/[0.06] dark:bg-white/[0.02]">
                <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
                  Công tắc hoạt động (Đang chạy / Offline)
                </div>
                <p className="mt-1 leading-relaxed text-[#64706c] dark:text-slate-400">
                  Bật để kết nối Telegram và nhận tin nhắn/đơn hàng tự động; tắt để tạm ngưng bot khi bảo trì kho. Khi server khởi động lại, các bot đang bật sẽ tự động chạy tiếp.
                </p>
              </div>
              <div className="rounded-xl border border-neutral-100 bg-neutral-50/70 p-3.5 dark:border-white/[0.06] dark:bg-white/[0.02]">
                <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
                  Kiểm tra / Kiểm tra API
                </div>
                <p className="mt-1 leading-relaxed text-[#64706c] dark:text-slate-400">
                  Kiểm tra tốc độ phản hồi của Telegram API và tự động cập nhật lại Telegram Bot ID cùng Username thật của bot.
                </p>
              </div>
              <div className="rounded-xl border border-neutral-100 bg-neutral-50/70 p-3.5 dark:border-white/[0.06] dark:bg-white/[0.02]">
                <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
                  Đổi Telegram Bot Token
                </div>
                <p className="mt-1 leading-relaxed text-[#64706c] dark:text-slate-400">
                  Token cũ luôn được mã hóa AES-256-GCM và không hiển thị lại. Chỉ dán token mới khi bạn vừa thu hồi (revoke) token cũ trên @BotFather — hệ thống sẽ tự làm mới phiên chạy mà không mất dữ liệu.
                </p>
              </div>
              <div className="rounded-xl border border-neutral-100 bg-neutral-50/70 p-3.5 dark:border-white/[0.06] dark:bg-white/[0.02]">
                <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
                  Sửa giao diện 5 tab
                </div>
                <p className="mt-1 leading-relaxed text-[#64706c] dark:text-slate-400">
                  Chuyển sang trang Giao diện Bot để chỉnh sửa nội dung menu, nút thao tác nhanh và xem trước trực tiếp như trên ứng dụng Telegram.
                </p>
              </div>
            </div>
          </div>

          {/* Troubleshooting & Notes */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#64706c] dark:text-slate-400">
              Lưu ý &amp; xử lý lỗi thường gặp
            </div>
            <div className="space-y-2.5 rounded-2xl border border-dashed border-neutral-200 p-4.5 text-[13px] leading-relaxed text-[#4b5753] dark:border-white/10 dark:text-slate-300">
              <p>
                • <b>Không chạy trùng 1 Token ở 2 nơi:</b> Nếu cùng 1 Bot Token đang chạy trên máy/server khác, Telegram sẽ báo lỗi xung đột (<code className="font-mono text-xs">409 Conflict</code>).
              </p>
              <p>
                • <b>Gõ /start trên Telegram không phản hồi:</b> Hãy kiểm tra công tắc đã bật xanh (<b>Đang chạy</b>) chưa và bấm <b>Kiểm tra</b> để xác nhận Token vẫn còn hiệu lực.
              </p>
              <p>
                • <b>Bảo vệ doanh thu:</b> Bot đã phát sinh đơn hàng sẽ không cho xoá cứng để giữ nguyên lịch sử — bạn chỉ cần gạt tắt công tắc khi ngừng bán.
              </p>
            </div>
          </div>
        </div>
      </Drawer>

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
              <Button size="toolbar" variant="toolbarSecondary"
                type="button"
                onClick={() => setShowCreate(false)}
              >
                Huỷ
              </Button>
              <Button size="toolbar" variant="toolbarPrimary"
                type="submit"
                form="create-bot-form"
                disabled={createMutation.isPending}
              >
                {createMutation.isPending ? 'Đang tạo...' : 'Tạo Bot'}
              </Button>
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
                className="h-10.5 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3.5 text-sm text-[#1c2220] placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Username <span className="font-normal text-[#8b9490]">(tuỳ chọn)</span>
              </label>
              <div className="flex h-10.5 items-center overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 transition focus-within:border-primary-500 focus-within:bg-white focus-within:ring-3 focus-within:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04]">
                <span className="flex h-full items-center border-r border-neutral-200 bg-neutral-100 px-3 text-xs font-semibold text-[#64706c] dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-400">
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
                className="h-10.5 w-full rounded-xl border border-neutral-200 bg-neutral-50 pl-10 pr-10 font-mono text-xs text-[#1c2220] placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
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

          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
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
                <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-[10.5px] font-bold text-[#1c2220] dark:bg-white/10 dark:text-slate-200">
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
                <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-[10.5px] font-bold text-[#1c2220] dark:bg-white/10 dark:text-slate-200">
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
                <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-[10.5px] font-bold text-[#1c2220] dark:bg-white/10 dark:text-slate-200">
                  3
                </span>
                <span>
                  Copy đoạn mã <b>HTTP API</b> (dạng{' '}
                  <code className="font-mono text-[11px]">7123456:AAH...</code>) rồi dán vào ô{' '}
                  <b>Telegram Bot Token</b> ở trên.
                </span>
              </li>
            </ol>
            <p className="mt-2.5 border-t border-neutral-200 pt-2 text-[11px] text-[#7c8783] dark:border-white/[0.06] dark:text-slate-400">
              Mẹo: Bạn có thể để trống ô Username — hệ thống sẽ tự lấy username thật từ Telegram ngay khi bấm «Kiểm tra» hoặc bật công tắc hoạt động của Bot.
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
              <Button size="toolbar" variant="toolbarPrimary"
                type="button"
                onClick={() => setShowCreate(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm Bot mới
              </Button>
            </SurfaceCard>
          ) : (
            bots.map((bot) => {
              const isSelected = selectedBot?.id === bot.id;
              const check = checkResults[bot.id];
              const toggling = isTogglingBot(bot.id);
              return (
                <SurfaceCard
                  key={bot.id}
                  className={`p-4 transition cursor-pointer ${
                    isSelected
                      ? 'border-primary-500 ring-2 ring-primary-500/15 dark:border-primary-400'
                      : 'hover:border-neutral-300 dark:hover:border-white/20'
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
                                toggling
                                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                                  : bot.pollingRunning
                                    ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/20 dark:text-primary-300'
                                    : 'bg-neutral-100 text-[#64706c] dark:bg-white/[0.06] dark:text-slate-400'
                              }`}
                            >
                              {toggling ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    bot.pollingRunning ? 'bg-primary-500' : 'bg-[#9aa39f]'
                                  }`}
                                />
                              )}
                              {toggling
                                ? bot.pollingRunning
                                  ? 'Đang tắt...'
                                  : 'Đang bật...'
                                : bot.pollingRunning
                                  ? 'Đang chạy'
                                  : 'Offline'}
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

                      <div
                        onClick={(e) => e.stopPropagation()}
                        title={
                          bot.pollingRunning
                            ? 'Bot đang chạy — Gạt để tắt'
                            : 'Bot đang tắt — Gạt để bật chạy ngay'
                        }
                      >
                        <ToggleSwitch
                          checked={Boolean(bot.pollingRunning)}
                          disabled={toggling}
                          label="Bật/tắt chạy Bot"
                          onChange={() => handleToggleBot(bot)}
                        />
                      </div>
                    </div>

                    <div className="flex items-center divide-x divide-neutral-200 rounded-lg bg-neutral-50 py-2 text-center text-xs dark:divide-white/[0.06] dark:bg-white/[0.03]">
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
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-neutral-100 pt-2.5 dark:border-white/[0.06]">
                  <div className="flex items-center gap-1.5">
                    <ConnectionCheckButton
                      checking={checkingBotId === bot.id}
                      result={check}
                      label="Kiểm tra"
                      onClick={() => checkConnectionMutation.mutate(bot.id)}
                    />

                      <Button asChild size="toolbar" variant="toolbarSecondary">
                        <Link
                          to={`/admin/bot-ui?bot_id=${bot.id}`}
                        >
                          <Palette className="h-3 w-3 text-[#64706c]" />
                          Giao diện
                        </Link>
                      </Button>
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
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-neutral-50 px-6 py-4 dark:border-white/[0.07] dark:bg-white/[0.02]">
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
                  <Button asChild size="toolbar" variant="toolbarSecondary">
                    <Link
                      to={`/admin/bot-ui?bot_id=${selectedBot.id}`}
                    >
                      <Palette className="h-3.5 w-3.5 text-primary-600" />
                      Sửa giao diện 5 tab
                    </Link>
                  </Button>
                  <Button size="toolbar" variant="toolbarPrimary"
                    type="submit"
                    form="inline-edit-bot-form"
                    disabled={!hasChanges || isSavingForm}
                    title={
                      hasChanges
                        ? 'Lưu thông tin thay đổi của Bot'
                        : 'Chưa có thay đổi nào để lưu'
                    }
                  >
                    {isSavingForm ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    {isSavingForm ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </Button>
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
                      className="h-10.5 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3.5 text-sm text-[#1c2220] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Username Telegram
                    </label>
                    <div className="flex h-10.5 items-center overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 transition focus-within:border-primary-500 focus-within:bg-white focus-within:ring-3 focus-within:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04]">
                      <span className="flex h-full items-center border-r border-neutral-200 bg-neutral-100 px-3 text-xs font-semibold text-[#64706c] dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-400">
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
                      className="h-10.5 w-full rounded-xl border border-neutral-200 bg-neutral-50 pl-10 pr-10 font-mono text-xs text-[#1c2220] placeholder:text-[#9aa39f] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white"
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

                {/* Unified Bot Power Switch */}
                <div className="flex items-center justify-between gap-4 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1c2220] dark:text-slate-100">
                      <span>Trạng thái hoạt động của Bot</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isTogglingBot(selectedBot.id)
                            ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                            : selectedBot.pollingRunning
                              ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/20 dark:text-primary-300'
                              : 'bg-neutral-200 text-[#64706c] dark:bg-white/[0.06] dark:text-slate-400'
                        }`}
                      >
                        {isTogglingBot(selectedBot.id) ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              selectedBot.pollingRunning
                                ? 'bg-primary-500'
                                : 'bg-[#9aa39f]'
                            }`}
                          />
                        )}
                        {isTogglingBot(selectedBot.id)
                          ? selectedBot.pollingRunning
                            ? 'Đang tắt...'
                            : 'Đang bật...'
                          : selectedBot.pollingRunning
                            ? 'Đang chạy'
                            : 'Offline'}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[#64706c] dark:text-slate-400">
                      Bật để kết nối Telegram và nhận tin nhắn, đơn hàng tự động; tắt để tạm dừng bot khi bảo trì.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={Boolean(selectedBot.pollingRunning)}
                    disabled={isTogglingBot(selectedBot.id)}
                    label="Bật/tắt chạy Bot"
                    onChange={() => handleToggleBot(selectedBot)}
                  />
                </div>

                {/* Connection & Runtime Summary */}
                <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#1c2220] dark:text-white">
                      Trạng thái kết nối Telegram & Lối tắt dữ liệu
                    </span>
                    <div className="flex items-center gap-1.5">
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
                    <div className="rounded-lg border border-neutral-200 bg-white px-3 py-2.5 dark:border-white/[0.07] dark:bg-[#121816]">
                      <div className="text-[10.5px] text-[#8b9490]">
                        Telegram Bot ID
                      </div>
                      <div className="mt-0.5 font-mono font-semibold text-[#1c2220] dark:text-white">
                        {selectedBot.telegramBotId ?? 'Chưa đồng bộ'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-neutral-200 bg-white px-3 py-2.5 dark:border-white/[0.07] dark:bg-[#121816]">
                      <div className="text-[10.5px] text-[#8b9490]">
                        Chế độ nhận tin
                      </div>
                      <div className="mt-0.5 font-semibold text-[#1c2220] dark:text-white">
                        {selectedBot.pollingRunning
                          ? 'Đang chạy Polling'
                          : 'Chưa bật Polling'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-neutral-200 bg-white px-3 py-2.5 dark:border-white/[0.07] dark:bg-[#121816]">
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
                        className="group flex items-center justify-between rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs transition hover:border-primary-400 dark:border-white/[0.07] dark:bg-[#121816]"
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
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-4 dark:border-white/[0.07]">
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
