import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Play, Plus, Save, Square } from 'lucide-react';
import { BotUiConfig, DEFAULT_BOT_UI_CONFIG } from '@bot/shared';
import { apiFetch } from '../lib/api';

interface BotRecord {
  id: number;
  name: string;
  username: string | null;
  telegramBotId: string | null;
  isActive: boolean;
  uiConfigJson: Partial<BotUiConfig>;
  _count?: {
    categories: number;
    products: number;
    botUsers: number;
    orders: number;
  };
}

export function BotsPage() {
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');

  const [editingBot, setEditingBot] = useState<BotRecord | null>(null);
  const [uiDraft, setUiDraft] = useState<BotUiConfig>(DEFAULT_BOT_UI_CONFIG);
  const [editToken, setEditToken] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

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
      setNotice('Đã thêm Bot mới thành công.');
    },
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
      setNotice('Đã lưu cấu hình Bot.');
    },
  });

  const pollingMutation = useMutation({
    mutationFn: (payload: { id: number; action: 'start' | 'stop' }) =>
      apiFetch<{ running: boolean; username?: string }>(
        `/admin/bots/${payload.id}/${payload.action}-polling`,
        { method: 'POST' },
      ),
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['bots'] });
      setNotice(
        vars.action === 'start'
          ? `Bot #${vars.id} (@${res.username ?? 'bot'}) đã bật polling nhận tin Telegram!`
          : `Bot #${vars.id} đã dừng polling.`,
      );
    },
    onError: (err) => {
      setNotice(err instanceof Error ? err.message : 'Lỗi kết nối Telegram');
    },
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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Quản lý Bots & Giao diện Bot
          </h1>
          <p className="text-sm text-slate-500">
            Token bot được mã hóa AES-256-GCM. Bật Polling để chạy thử trực tiếp trên máy local.
          </p>
        </div>
        <button
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Thêm Bot mới
        </button>
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 text-sm flex justify-between">
          <span>{notice}</span>
          <button
            onClick={() => setNotice(null)}
            className="text-xs underline cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl border border-slate-200 p-5 grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          <div>
            <label className="text-xs font-medium text-slate-600">Tên cửa hàng / Bot *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ví dụ: Nexora Hub Store"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Telegram Bot Token (@BotFather) *</label>
            <input
              required
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="123456:ABC-DEF..."
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Username (tùy chọn)</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="my_shop_bot"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="md:col-span-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium cursor-pointer"
            >
              Lưu Bot
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {isLoading ? (
          <div className="text-sm text-slate-500">Đang tải danh sách bot...</div>
        ) : (
          bots.map((bot) => (
            <div
              key={bot.id}
              className="bg-white rounded-xl border border-slate-200 p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
                    <Bot className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-semibold text-slate-900">
                      #{bot.id} · {bot.name}
                    </div>
                    <div className="text-xs text-slate-500">
                      {bot.username ? `@${bot.username}` : 'Chưa đồng bộ username'}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() =>
                    updateMutation.mutate({
                      id: bot.id,
                      body: { isActive: !bot.isActive },
                    })
                  }
                  className={`px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer ${
                    bot.isActive
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {bot.isActive ? 'Đang bật' : 'Đang tắt'}
                </button>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center bg-slate-50 rounded-lg p-2.5 text-xs">
                <div>
                  <div className="font-bold text-slate-900">{bot._count?.categories ?? 0}</div>
                  <div className="text-slate-500">Danh mục</div>
                </div>
                <div>
                  <div className="font-bold text-slate-900">{bot._count?.products ?? 0}</div>
                  <div className="text-slate-500">Sản phẩm</div>
                </div>
                <div>
                  <div className="font-bold text-slate-900">{bot._count?.botUsers ?? 0}</div>
                  <div className="text-slate-500">Users</div>
                </div>
                <div>
                  <div className="font-bold text-slate-900">{bot._count?.orders ?? 0}</div>
                  <div className="text-slate-500">Đơn hàng</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  onClick={() => openEditor(bot)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-medium cursor-pointer"
                >
                  Sửa giao diện & Token
                </button>
                <button
                  onClick={() => pollingMutation.mutate({ id: bot.id, action: 'start' })}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Bật Polling (Dev)
                </button>
                <button
                  onClick={() => pollingMutation.mutate({ id: bot.id, action: 'stop' })}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-medium cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  Dừng
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {editingBot && (
        <div className="bg-white rounded-xl border border-indigo-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-slate-900">
              Cấu hình Giao diện Bot: {editingBot.name}
            </h2>
            <button
              onClick={() => setEditingBot(null)}
              className="text-xs text-slate-500 underline cursor-pointer"
            >
              Đóng
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-medium text-slate-600">
                Lời chào đầu menu (/start)
              </label>
              <textarea
                rows={3}
                value={uiDraft.welcomeMessage}
                onChange={(e) =>
                  setUiDraft({ ...uiDraft, welcomeMessage: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">
                Hướng dẫn thanh toán (hiển thị khi tạo đơn)
              </label>
              <textarea
                rows={3}
                value={uiDraft.paymentGuide}
                onChange={(e) =>
                  setUiDraft({ ...uiDraft, paymentGuide: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-600">
                Mẫu tin trả tài khoản ({'{{orderCode}}, {{productName}}, {{warrantyInfo}}, {{credentials}}'})
              </label>
              <textarea
                rows={4}
                value={uiDraft.deliveryTemplate}
                onChange={(e) =>
                  setUiDraft({ ...uiDraft, deliveryTemplate: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm font-mono text-xs"
              />
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-600">
                  Thông tin liên hệ hỗ trợ / bảo hành
                </label>
                <input
                  value={uiDraft.supportContact}
                  onChange={(e) =>
                    setUiDraft({ ...uiDraft, supportContact: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">
                  Đổi Bot Token mới (để trống nếu giữ nguyên)
                </label>
                <input
                  type="password"
                  value={editToken}
                  onChange={(e) => setEditToken(e.target.value)}
                  placeholder="Nhập token mới từ @BotFather nếu cần xoay token"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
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
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
            >
              <Save className="w-4 h-4" />
              Lưu cấu hình
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
