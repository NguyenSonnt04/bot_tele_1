import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, Send } from 'lucide-react';
import { TicketStatus } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  BTN_PRIMARY,
  INPUT_CLS,
  NoticeBanner,
  PageHeader,
  SurfaceCard,
} from '../components/ui';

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
  const [notice, setNotice] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null);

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
      setNotice({
        msg: 'Đã đổi bảo hành 1-1 và đưa tài khoản mới vào hàng đợi gửi khách!',
        tone: 'success',
      });
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId] });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Lỗi đổi bảo hành',
        tone: 'error',
      }),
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
    return (
      <SurfaceCard className="p-8 text-center text-sm text-[#6d7878]">
        Chọn Bot để xem Bảo hành.
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Báo lỗi & Bảo hành"
        subtitle="Phản hồi trực tiếp tới Telegram khách và đổi tài khoản bảo hành 1-1 nguyên tử từ kho."
      />

      <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-[#efeee9] p-1 dark:bg-white/[0.06]">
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
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              tab.active
                ? 'bg-white text-[#1c2220] shadow-[0_1px_3px_rgba(16,24,20,0.09)] dark:bg-[#1d2724] dark:text-white'
                : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        <SurfaceCard className="thin-scroll divide-y divide-[#f0eee9] overflow-auto max-h-[640px] lg:col-span-5 dark:divide-white/[0.06]">
          {isLoading ? (
            <div className="p-5 text-xs text-[#8b9490]">Đang tải...</div>
          ) : (data?.items.length ?? 0) === 0 ? (
            <div className="p-8 text-center text-xs text-[#8b9490]">
              Không có ticket nào.
            </div>
          ) : (
            data?.items.map((t) => (
              <button
                key={t.id}
                onClick={() => setSelectedId(t.id)}
                className={`w-full p-3.5 text-left transition hover:bg-[#faf9f6] dark:hover:bg-white/[0.03] cursor-pointer ${
                  selectedId === t.id ? 'bg-primary-50/70 dark:bg-primary-500/10' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold text-[#1c2220] dark:text-white">
                    #{t.id} · {t.subject}
                  </span>
                  {t.isUrgent && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-500" />}
                </div>
                <div className="mt-1 text-xs text-[#64706c] dark:text-slate-400">
                  Đơn <span className="font-mono">{t.order.orderCode}</span> ·{' '}
                  {t.botUser.username ? `@${t.botUser.username}` : t.botUser.telegramUserId}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[10.5px]">
                  <span className="rounded-full bg-[#f2f1ec] px-2 py-0.5 font-semibold text-[#55615d] dark:bg-white/[0.08] dark:text-slate-300">
                    {t.status}
                  </span>
                  {t.hasUnreadCustomerMsg && (
                    <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-600 dark:bg-red-500/15 dark:text-red-400">
                      Chưa đọc
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </SurfaceCard>

        <SurfaceCard className="overflow-hidden lg:col-span-7">
          {!detail ? (
            <div className="p-12 text-center text-xs text-[#8b9490]">
              Chọn một ticket bên trái để xem chi tiết & xử lý bảo hành.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eceae4] bg-[#faf9f6] px-5 py-3.5 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div>
                  <h2 className="text-sm font-bold text-[#1c2220] dark:text-white">
                    Ticket #{detail.id} · Đơn {detail.order.orderCode}
                  </h2>
                  <p className="text-xs text-[#64706c] dark:text-slate-400">
                    {detail.order.product.name} · Kho còn: {detail.order.product.availableCount}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => updateMutation.mutate({ isUrgent: !detail.isUrgent })}
                    className={`inline-flex h-7.5 items-center rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                      detail.isUrgent
                        ? 'bg-red-50 text-red-600 border border-red-200 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-400'
                        : 'border border-[#e3e1db] bg-white text-[#64706c] hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300'
                    }`}
                  >
                    {detail.isUrgent ? 'Bỏ khẩn cấp' : 'Khẩn cấp'}
                  </button>
                  <button
                    onClick={() =>
                      updateMutation.mutate({
                        status: detail.status === 'CLOSED' ? 'NEED_REPLY' : 'CLOSED',
                      })
                    }
                    className="inline-flex h-7.5 items-center rounded-lg border border-[#e3e1db] bg-white px-3 text-xs font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 cursor-pointer"
                  >
                    {detail.status === 'CLOSED' ? 'Mở lại' : 'Đóng ticket'}
                  </button>
                </div>
              </div>

              <div className="space-y-4 p-5">
                {detail.order.accounts.length > 0 && (
                  <div className="rounded-xl border border-[#ebe9e3] bg-[#faf9f6] p-3.5 space-y-2 dark:border-white/[0.07] dark:bg-white/[0.02]">
                    <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Tài khoản thuộc đơn {detail.order.orderCode}
                    </div>
                    {detail.order.accounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e7e5e0] bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-[#121816]"
                      >
                        <div className="font-mono text-[#1c2220] dark:text-slate-200">
                          #{acc.id} · {acc.maskedCredential}{' '}
                          <span className="ml-1 rounded-full bg-[#f2f1ec] px-2 py-0.5 font-sans text-[10px] font-semibold text-[#64706c] dark:bg-white/[0.08] dark:text-slate-300">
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
                            className="inline-flex h-7 items-center gap-1 rounded-md bg-amber-500 px-2.5 text-[11.5px] font-semibold text-white transition hover:bg-amber-600 cursor-pointer"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Đổi 1-1 từ kho
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="thin-scroll max-h-72 space-y-2.5 overflow-auto pr-1">
                  {detail.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl p-3 text-xs leading-relaxed ${
                        m.senderType === 'ADMIN'
                          ? 'ml-8 bg-primary-50 text-[#1c2220] dark:bg-primary-500/15 dark:text-slate-100'
                          : m.senderType === 'SYSTEM'
                            ? 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-300'
                            : 'mr-8 bg-[#f3f2ed] text-[#1c2220] dark:bg-white/[0.06] dark:text-slate-100'
                      }`}
                    >
                      <div className="mb-1 text-[10.5px] text-[#64706c] dark:text-slate-400">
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

                <form onSubmit={handleReply} className="flex gap-2 border-t border-[#efede8] pt-3 dark:border-white/[0.07]">
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Nhập phản hồi gửi thẳng tới Telegram khách..."
                    className={`${INPUT_CLS} h-8.5`}
                  />
                  <button
                    type="submit"
                    disabled={replyMutation.isPending}
                    className={`${BTN_PRIMARY} shrink-0`}
                  >
                    <Send className="h-3.5 w-3.5" />
                    Gửi
                  </button>
                </form>
              </div>
            </>
          )}
        </SurfaceCard>
      </div>
    </div>
  );
}
