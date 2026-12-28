import { Input } from '../components/ui/input';
import { botInput } from '../components/bot-control-styles';
import { Button } from '../components/ui/button';
import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, Send } from 'lucide-react';
import { TicketStatus } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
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
  botId?: number | string;
  subject: string;
  status: TicketStatus;
  isUrgent: boolean;
  order: {
    id: number;
    orderCode: string;
    status: string;
    warrantyExpiresAt: string | null;
    product: { name: string; availableCount: number; stockMode: string };
    accounts: {
      id: number;
      status: string;
      maskedCredential: string;
      defectReason: string | null;
      warrantyDelivery: { jobId: string; ticketId: string; status: string } | null;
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

type Draft = { content: string; requestId?: string; error?: string };

export function TicketsPage() {
  // AdminLayout remounts this page on bot changes. Drafts never enter browser storage.
  const [params] = useSearchParams();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const key = JSON.stringify([params.get('bot_id'), params.get('ticket_id')]);
  return <TicketView key={key} draft={drafts[key]} changeDraft={(next, expectedId) => {
    setDrafts(current => {
      if (expectedId && current[key]?.requestId !== expectedId) return current;
      const updated = { ...current };
      if (next?.content) updated[key] = next;
      else delete updated[key];
      return updated;
    });
  }} />;
}

function TicketView({ draft, changeDraft }: {
  draft?: Draft; changeDraft: (next?: Draft, expectedId?: string) => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const statusParam = searchParams.get('status') ?? '';
  const urgentParam = searchParams.get('is_urgent') ?? '';
  const unreadParam = searchParams.get('unread') ?? '';

  const qc = useQueryClient();
  const selectedId = searchParams.get('ticket_id');
  const [leaving, setLeaving] = useState(false);
  const replyText = draft?.content ?? '';
  const replyKey = ['ticket-reply', botId, selectedId];
  const sending = useIsMutating({ mutationKey: replyKey }) > 0;
  const [notice, setNotice] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null);

  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  function changePage(nextPage: number) {
    const params = new URLSearchParams(searchParams);
    params.set('page', String(nextPage));
    setSearchParams(params);
  }
  const { data, isLoading, error: listError, refetch: reloadList, isFetching: fetchingList } = useQuery({
    queryKey: ['tickets', botId, statusParam, urgentParam, unreadParam, page],
    queryFn: () => {
      const qs = new URLSearchParams({ bot_id: botId, page: String(page) });
      if (statusParam) qs.set('status', statusParam);
      if (urgentParam) qs.set('is_urgent', urgentParam);
      if (unreadParam) qs.set('unread', unreadParam);
      return apiFetch<{ items: TicketRow[]; pagination: { totalPages: number } }>(`/admin/tickets?${qs.toString()}`);
    },
    enabled: Boolean(botId),
  });

  const { data: detail, error: detailError, isLoading: loadingDetail, refetch: reloadDetail, isFetching: fetchingDetail } = useQuery({
    queryKey: ['ticket-detail', selectedId, botId],
    queryFn: async ({ signal }) => {
      const ticket = await apiFetch<TicketDetail>(`/admin/tickets/${encodeURIComponent(selectedId!)}?bot_id=${encodeURIComponent(botId)}`, { signal });
      if (String(ticket.id) !== selectedId || (ticket.botId !== undefined && String(ticket.botId) !== botId)) {
        throw new Error('Dữ liệu không khớp với ticket đã chọn.');
      }
      void qc.invalidateQueries({ queryKey: ['tickets', botId] });
      return ticket;
    },
    enabled: Boolean(selectedId && botId),
    refetchInterval: query => query.state.data?.order.accounts.some(acc =>
      acc.warrantyDelivery?.status === 'PENDING' || acc.warrantyDelivery?.status === 'PROCESSING',
    ) ? 5000 : false,
  });

  const replyMutation = useMutation({
    mutationKey: replyKey, retry: false, networkMode: 'always',
    mutationFn: (body: { content: string; requestId: string }) =>
      apiFetch(`/admin/tickets/${selectedId}/reply?bot_id=${botId}`, {
        method: 'POST',
        body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
      }),
    onError: (error, body) => changeDraft({ ...body, error: error.name === 'TimeoutError'
      ? 'Chưa rõ kết quả. Kiểm tra tin nhắn trước khi gửi lại.' : error.message }, body.requestId),
    onSuccess: (_, body) => {
      changeDraft(undefined, body.requestId);
      qc.invalidateQueries({ queryKey: ['ticket-detail', selectedId, botId] });
      qc.invalidateQueries({ queryKey: ['tickets', botId] });
      qc.invalidateQueries({ queryKey: ['dashboard', botId] });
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

  const retryWarranty = useMutation({
    mutationFn: ({ ticketId, jobId }: { ticketId: string; jobId: string }) =>
      apiFetch(`/admin/tickets/${ticketId}/retry-warranty/${jobId}`, { method: 'POST' }),
    onSuccess: () => setNotice({ msg: 'Đã yêu cầu gửi lại tài khoản đã cấp. Tồn kho không thay đổi.', tone: 'success' }),
    onError: err => setNotice({ msg: err.message, tone: 'error' }),
    onSettled: (_result, _err, { ticketId }) =>
      qc.invalidateQueries({ queryKey: ['ticket-detail', ticketId] }),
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
    const route = new URLSearchParams(window.location.search);
    if (!replyText.trim() || !selectedId || !detail || detailError || leaving || updateMutation.isPending ||
        route.get('bot_id') !== botId || route.get('ticket_id') !== selectedId || qc.isMutating({ mutationKey: replyKey })) return;
    const body = { content: replyText, requestId: draft?.requestId ?? crypto.randomUUID() };
    changeDraft(body);
    replyMutation.mutate(body);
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

      <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-neutral-100 p-1 dark:bg-white/[0.06]">
        {[
          { label: 'Tất cả', active: !statusParam && !urgentParam && !unreadParam, params: {} },
          { label: 'Cần phản hồi', active: statusParam === 'NEED_REPLY', params: { status: 'NEED_REPLY' } },
          { label: 'Chờ khách hàng', active: statusParam === 'WAITING_CUSTOMER', params: { status: 'WAITING_CUSTOMER' } },
          { label: 'Khẩn cấp', active: urgentParam === 'true', params: { is_urgent: 'true' } },
          { label: 'Chưa đọc', active: unreadParam === 'true', params: { unread: 'true' } },
          { label: 'Đã đóng', active: statusParam === 'CLOSED', params: { status: 'CLOSED' } },
        ].map((tab) => (
          <Button size="toolbar" variant="ghost"
            key={tab.label}
            onClick={() => setFilter(tab.params)}
            className={`px-3 font-semibold cursor-pointer ${
              tab.active
                ? 'bg-white text-[#1c2220] shadow-[0_1px_3px_rgba(16,24,20,0.09)] dark:bg-[#1d2724] dark:text-white'
                : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </Button>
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
        <SurfaceCard className="thin-scroll divide-y divide-neutral-100 overflow-auto max-h-[640px] lg:col-span-5 dark:divide-white/[0.06]">
          {(page > 1 || (data?.pagination.totalPages ?? 0) > 1) && <div className="flex items-center justify-between p-2 text-xs">
            <Button size="toolbar" variant="ghost" disabled={page <= 1} onClick={() => changePage(page - 1)}>Trước</Button>
            Trang {page} / {data?.pagination.totalPages ?? '…'}
            <Button size="toolbar" variant="ghost" disabled={page >= (data?.pagination.totalPages ?? 0)} onClick={() => changePage(page + 1)}>Sau</Button>
          </div>}
          {listError ? <div className="p-4 text-destructive" role="alert">{listError.message}
            <Button variant="ghost" size="toolbar" disabled={fetchingList} onClick={() => reloadList()}>Thử lại</Button>
          </div> : isLoading ? (
            <div className="p-5 text-xs text-[#8b9490]">Đang tải...</div>
          ) : (data?.items.length ?? 0) === 0 ? (
            <div className="p-8 text-center text-xs text-[#8b9490]">
              Không có ticket nào.
            </div>
          ) : (
            data?.items.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  if (String(t.id) === selectedId) return;
                  setLeaving(true);
                  const next = new URLSearchParams(searchParams);
                  next.set('ticket_id', String(t.id));
                  setSearchParams(next);
                }}
                className={`w-full p-3.5 text-left transition hover:bg-neutral-50 dark:hover:bg-white/[0.03] cursor-pointer ${
                  selectedId === String(t.id) ? 'bg-primary-50/70 dark:bg-primary-500/10' : ''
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
                  <span className="rounded-full bg-neutral-100 px-2 py-0.5 font-semibold text-[#55615d] dark:bg-white/[0.08] dark:text-slate-300">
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
          {detailError ? <div className="p-4 text-destructive" role="alert">{detailError.message}
            <Button variant="ghost" size="toolbar" disabled={fetchingDetail} onClick={() => reloadDetail()}>Thử lại</Button>
          </div> : !detail || leaving ? (
            <div className="p-12 text-center text-xs text-[#8b9490]">
              {loadingDetail || leaving ? 'Đang tải…' : 'Chọn một ticket để xem chi tiết và xử lý bảo hành.'}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-5 py-3.5 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div>
                  <h2 className="text-sm font-semibold text-[#1c2220] dark:text-white">
                    Ticket #{detail.id} · Đơn {detail.order.orderCode}
                  </h2>
                  <p className="text-xs text-[#64706c] dark:text-slate-400">
                    {detail.order.product.name} · Kho còn: {detail.order.product.availableCount}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="toolbar" variant="toolbarSecondary" className={detail.isUrgent ? "border-red-200 bg-red-50 text-red-600 hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-400" : undefined}
                    disabled={updateMutation.isPending || sending}
                    onClick={() => updateMutation.mutate({ isUrgent: !detail.isUrgent })}
                  >
                    {detail.isUrgent ? 'Bỏ khẩn cấp' : 'Khẩn cấp'}
                  </Button>
                  <Button size="toolbar" variant="toolbarSecondary"
                    disabled={updateMutation.isPending || sending}
                    onClick={() =>
                      updateMutation.mutate({
                        status: detail.status === 'CLOSED' ? 'NEED_REPLY' : 'CLOSED',
                      })
                    }
                  >
                    {detail.status === 'CLOSED' ? 'Mở lại' : 'Đóng ticket'}
                  </Button>
                </div>
              </div>

              <div className="space-y-4 p-5">
                {updateMutation.error && <p role="alert" className="text-sm text-destructive">{updateMutation.error.message}</p>}
                {detail.order.accounts.length > 0 && (
                  <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 space-y-2 dark:border-white/[0.07] dark:bg-white/[0.02]">
                    <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                      Tài khoản thuộc đơn {detail.order.orderCode}
                    </div>
                    {detail.order.accounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-[#121816]"
                      >
                        <div className="font-mono text-[#1c2220] dark:text-slate-200">
                          #{acc.id} · {acc.maskedCredential}{' '}
                          <span className="ml-1 rounded-full bg-neutral-100 px-2 py-0.5 font-sans text-[10px] font-semibold text-[#64706c] dark:bg-white/[0.08] dark:text-slate-300">
                            {acc.status}
                          </span>
                        </div>
                        {detail.order.status === 'DELIVERED' && detail.status !== 'CLOSED' &&
                          (acc.status === 'SOLD' || acc.status === 'WARRANTY_REPLACED') && (
                          acc.warrantyDelivery?.status === 'FAILED' ? (
                            acc.warrantyDelivery.ticketId === selectedId ?
                              <Button size="toolbar" variant="toolbarSecondary" disabled={retryWarranty.isPending}
                                onClick={() => retryWarranty.mutate(acc.warrantyDelivery!)}>
                                <Send /> Gửi lại tài khoản đã cấp
                              </Button>
                              : <span>Gửi lại tại ticket #{acc.warrantyDelivery.ticketId}</span>
                          ) : acc.warrantyDelivery && acc.warrantyDelivery.status !== 'DONE' ?
                            <span>Đang gửi tài khoản…</span> :
                          <Button size="toolbar" variant="toolbarSecondary" disabled={swapMutation.isPending}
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
                          >
                            <RefreshCw className="h-3 w-3" />
                            Đổi 1-1 từ kho
                          </Button>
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
                            : 'mr-8 bg-neutral-100 text-[#1c2220] dark:bg-white/[0.06] dark:text-slate-100'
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
                      <div className="whitespace-pre-wrap wrap-anywhere">{m.content}</div>
                    </div>
                  ))}
                </div>

                {draft?.error && <p role="alert" className="text-sm text-destructive">{draft.error}</p>}
                <form onSubmit={handleReply} className="flex gap-2 border-t border-neutral-100 pt-3 dark:border-white/[0.07]">
                  <Input
                    disabled={sending}
                    value={replyText}
                    onChange={(e) => changeDraft({ content: e.target.value })}
                    placeholder="Nhập phản hồi gửi thẳng tới Telegram khách..."
                    className={botInput}
                  />
                  <Button size="toolbar" variant="toolbarPrimary"
                    type="submit"
                    disabled={sending || updateMutation.isPending || !replyText.trim()}
                  >
                    <Send className="h-3.5 w-3.5" />
                    Gửi
                  </Button>
                </form>
              </div>
            </>
          )}
        </SurfaceCard>
      </div>
    </div>
  );
}
