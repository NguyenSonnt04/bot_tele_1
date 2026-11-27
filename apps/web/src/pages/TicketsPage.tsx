import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, Send } from 'lucide-react';
import { TicketStatus } from '@bot/shared';
import { apiFetch } from '../lib/api';

interface TicketRow {
  id: number;
  subject: string;
  status: TicketStatus;
  isUrgent: boolean;
  hasUnreadCustomerMsg: boolean;
  updatedAt: string;
  botUser: { username: string | null; firstName: string | null; telegramUserId: string };
  order: { orderCode: string; product: { name: string; warrantyCode: string | null } };
}

interface TicketDetail {
  id: number;
  subject: string;
  status: TicketStatus;
  isUrgent: boolean;
  order: {
    id: number;
    orderCode: string;
    warrantyExpiresAt: string | null;
    product: { name: string; availableCount: number; stockMode: string };
    accounts: {
      id: number;
      status: string;
      maskedCredential: string;
      defectReason: string | null;
    }[];
  };
  messages: {
    id: number;
    senderType: 'CUSTOMER' | 'ADMIN' | 'SYSTEM';
    content: string;
    createdAt: string;
    senderAdmin?: { username: string } | null;
  }[];
}

export function TicketsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const statusParam = searchParams.get('status') ?? '';
  const urgentParam = searchParams.get('is_urgent') ?? '';
  const unreadParam = searchParams.get('unread') ?? '';

  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['tickets', botId, statusParam, urgentParam, unreadParam],
    queryFn: () => {
      const qs = new URLSearchParams({ bot_id: botId });
      if (statusParam) qs.set('status', statusParam);
      if (urgentParam) qs.set('is_urgent', urgentParam);
      if (unreadParam) qs.set('unread', unreadParam);
      return apiFetch<{ items: TicketRow[] }>(`/admin/tickets?${qs.toString()}`);
    },
    enabled: Boolean(botId),
  });

  const { data: detail } = useQuery({
    queryKey: ['ticket-detail', selectedId],
    queryFn: () => apiFetch<TicketDetail>(`/admin/tickets/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const replyMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/admin/tickets/${selectedId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ content: replyText }),
      }),
    onSuccess: () => {
      setReplyText('');
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] });
      qc.invalidateQueries({ queryKey: ['tickets'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch(`/admin/tickets/${selectedId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] });
      qc.invalidateQueries({ queryKey: ['tickets'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const swapMutation = useMutation({
    mutationFn: (payload: { oldAccountId: number; reason: string }) =>
      apiFetch(`/admin/tickets/${selectedId}/swap-account`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setNotice('Đã đổi bảo hành 1-1 và đưa tài khoản mới vào hàng đợi gửi khách!');
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => setNotice(err instanceof Error ? err.message : 'Lỗi đổi bảo hành'),
  });

  const setFilter = (params: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    if (botId) next.set('bot_id', botId);
    for (const [k, v] of Object.entries(params)) {
      if (v) next.set(k, v);
    }
    setSearchParams(next);
  };

  const handleReply = (e: FormEvent) => {
    e.preventDefault();
    if (replyText.trim() && selectedId) replyMutation.mutate();
  };

  if (!botId) {
    return <div className="text-sm text-slate-500">Chọn Bot để xem Bảo hành.</div>;
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Báo lỗi & Bảo hành</h1>
        <p className="text-sm text-slate-500">
          Hỗ trợ 4 hàng đợi Dashboard và thao tác đổi tài khoản bảo hành 1-1 trực tiếp từ kho.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { label: 'Tất cả', active: !statusParam && !urgentParam && !unreadParam, params: {} },
          { label: 'Cần phản hồi', active: statusParam === 'NEED_REPLY', params: { status: 'NEED_REPLY' } },
          { label: 'Chờ khách hàng', active: statusParam === 'WAITING_CUSTOMER', params: { status: 'WAITING_CUSTOMER' } },
          { label: 'Khẩn cấp', active: urgentParam === 'true', params: { is_urgent: 'true' } },
          { label: 'Chưa đọc', active: unreadParam === 'true', params: { unread: 'true' } },
          { label: 'Đã đóng', active: statusParam === 'CLOSED', params: { status: 'CLOSED' } },
        ].map((tab) => (
          <button
            key={tab.label}
            onClick={() => setFilter(tab.params)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              tab.active
                ? 'bg-indigo-600 text-white'
                : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="p-3 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200 text-sm flex justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="text-xs underline cursor-pointer">
            Đóng
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* Ticket list */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-[640px] overflow-auto">
          {isLoading ? (
            <div className="p-5 text-sm text-slate-500">Đang tải...</div>
          ) : (data?.items.length ?? 0) === 0 ? (
            <div className="p-5 text-sm text-slate-500">Không có ticket nào.</div>
          ) : (
            data?.items.map((t) => (
              <button
                key={t.id}
                onClick={() => setSelectedId(t.id)}
                className={`w-full text-left p-4 hover:bg-slate-50 cursor-pointer ${
                  selectedId === t.id ? 'bg-indigo-50/70' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900 truncate">
                    #{t.id} · {t.subject}
                  </span>
                  {t.isUrgent && <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Đơn {t.order.orderCode} · {t.botUser.username ? `@${t.botUser.username}` : t.botUser.telegramUserId}
                </div>
                <div className="mt-2 flex items-center gap-2 text-[11px]">
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                    {t.status}
                  </span>
                  {t.hasUnreadCustomerMsg && (
                    <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-medium">
                      Chưa đọc
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Ticket detail */}
        <div className="lg:col-span-3 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          {!detail ? (
            <div className="text-sm text-slate-500">Chọn một ticket bên trái để xử lý.</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="font-bold text-slate-900">
                    Ticket #{detail.id} · Đơn {detail.order.orderCode}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {detail.order.product.name} · Kho còn: {detail.order.product.availableCount}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => updateMutation.mutate({ isUrgent: !detail.isUrgent })}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                      detail.isUrgent
                        ? 'bg-red-100 text-red-700'
                        : 'border border-slate-300 text-slate-700'
                    }`}
                  >
                    {detail.isUrgent ? 'Bỏ khẩn cấp' : 'Đánh dấu khẩn cấp'}
                  </button>
                  <button
                    onClick={() =>
                      updateMutation.mutate({
                        status: detail.status === 'CLOSED' ? 'NEED_REPLY' : 'CLOSED',
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
                  >
                    {detail.status === 'CLOSED' ? 'Mở lại' : 'Đóng ticket'}
                  </button>
                </div>
              </div>

              {/* Order accounts & 1-1 warranty swap */}
              {detail.order.accounts.length > 0 && (
                <div className="bg-slate-50 rounded-lg p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Tài khoản thuộc đơn {detail.order.orderCode}
                  </div>
                  {detail.order.accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between gap-2 text-xs bg-white rounded border border-slate-200 px-3 py-2"
                    >
                      <div className="font-mono">
                        #{acc.id} · {acc.maskedCredential}{' '}
                        <span className="font-sans text-[11px] px-1.5 py-0.5 rounded bg-slate-100 ml-1">
                          {acc.status}
                        </span>
                      </div>
                      {(acc.status === 'SOLD' || acc.status === 'WARRANTY_REPLACED') && (
                        <button
                          onClick={() => {
                            const reason = window.prompt(
                              'Nhập lý do lỗi (vd: Sai mật khẩu / Die offer):',
                            );
                            if (reason && reason.trim()) {
                              swapMutation.mutate({
                                oldAccountId: acc.id,
                                reason: reason.trim(),
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-medium cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Đổi 1-1 từ kho
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Messages */}
              <div className="space-y-2 max-h-72 overflow-auto">
                {detail.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-3 rounded-lg text-sm ${
                      m.senderType === 'ADMIN'
                        ? 'bg-indigo-50 text-indigo-950 ml-8'
                        : m.senderType === 'SYSTEM'
                          ? 'bg-amber-50 text-amber-900 text-xs'
                          : 'bg-slate-100 text-slate-900 mr-8'
                    }`}
                  >
                    <div className="text-[11px] text-slate-500 mb-1">
                      {m.senderType === 'ADMIN'
                        ? `Admin (${m.senderAdmin?.username ?? 'staff'})`
                        : m.senderType === 'SYSTEM'
                          ? 'Hệ thống'
                          : 'Khách hàng'}{' '}
                      · {new Date(m.createdAt).toLocaleString('vi-VN')}
                    </div>
                    <div className="whitespace-pre-wrap">{m.content}</div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleReply} className="flex gap-2 pt-2 border-t border-slate-100">
                <input
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Nhập phản hồi gửi thẳng tới khách trên Telegram..."
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={replyMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  Gửi
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
