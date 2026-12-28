import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { botField, botInput } from '../components/bot-control-styles';
import { Button } from '../components/ui/button';
import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ExternalLink,
  MoreVertical,
  Paperclip,
  Send,
  SendHorizontal,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  NoticeBanner,
  PageHeader,
  QueryFailure,
  SurfaceCard,
  TelegramLogo,
} from '../components/ui';

interface BroadcastSummary {
  recipients: {
    allActiveCount: number;
    buyersCount: number;
    blockedCount: number;
  };
  campaigns: {
    batchId: string;
    text: string;
    audience: string;
    createdAt: string;
    total: number;
    done: number;
    skipped?: number;
    pending: number;
    failed: number;
  }[];
}

interface BotBrief {
  id: number;
  name: string;
  username: string | null;
}

export function BroadcastPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const qc = useQueryClient();

  const [audience, setAudience] = useState<'ALL_ACTIVE' | 'BUYERS_ONLY'>(
    'ALL_ACTIVE',
  );
  const [text, setText] = useState('');
  const [buttonLabel, setButtonLabel] = useState('');
  const [buttonUrl, setButtonUrl] = useState('');
  const [notice, setNotice] = useState<{
    msg: string;
    tone: 'success' | 'error';
  } | null>(null);

  const { data: bots = [] } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotBrief[]>('/admin/bots'),
  });
  const activeBot = bots.find((b) => String(b.id) === botId) ?? bots[0];

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['broadcast-summary', botId],
    queryFn: () =>
      apiFetch<BroadcastSummary>(`/admin/broadcast/summary?bot_id=${botId}`),
    enabled: Boolean(botId),
    refetchInterval: 6000,
  });

  const sendMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ batchId: string; queuedCount: number; message: string }>(
        '/admin/broadcast',
        {
          method: 'POST',
          body: JSON.stringify({
            botId: Number(botId),
            text,
            audience,
            ...(buttonLabel.trim() && buttonUrl.trim()
              ? {
                  buttonLabel: buttonLabel.trim(),
                  buttonUrl: buttonUrl.trim(),
                }
              : {}),
          }),
        },
      ),
    onSuccess: (res) => {
      setText('');
      setButtonLabel('');
      setButtonUrl('');
      qc.invalidateQueries({ queryKey: ['broadcast-summary', botId] });
      setNotice({ msg: res.message, tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Không thể gửi tin',
        tone: 'error',
      }),
  });

  const targetCount =
    audience === 'BUYERS_ONLY'
      ? (data?.recipients.buyersCount ?? 0)
      : (data?.recipients.allActiveCount ?? 0);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || error || !targetCount || sendMutation.isPending) return;
    if (
      window.confirm(
        `Xác nhận gửi tin nhắn Broadcast tới ${targetCount} khách hàng qua hàng đợi Outbox?`,
      )
    ) {
      sendMutation.mutate();
    }
  };

  if (!botId) {
    return (
      <SurfaceCard className="p-8 text-center text-xs text-[#64706c]">
        Chọn Bot để gửi tin Broadcast.
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Gửi tin Broadcast"
        subtitle="Gửi thông báo khuyến mãi, cập nhật kho qua làn BROADCAST riêng biệt (không làm chậm đơn hàng, tự xử lý rate-limit Telegram)."
      />

      {error && <QueryFailure error={error} retry={() => refetch()} busy={isFetching} />}
      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      {/* Composer + Live Telegram Preview */}
      <SurfaceCard className="overflow-hidden">
        <div className="grid grid-cols-1 gap-6 p-6 lg:grid-cols-12 items-stretch">
          <form
            onSubmit={handleSubmit}
            className="flex flex-col justify-between gap-4 lg:col-span-7 xl:col-span-8"
          >
            <div className="space-y-4">
              {/* Audience selector */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                  Đối tượng nhận tin
                </label>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    {
                      id: 'ALL_ACTIVE' as const,
                      title: 'Tất cả khách đang hoạt động',
                      count: data?.recipients.allActiveCount ?? 0,
                      sub: `Loại trừ ${data?.recipients.blockedCount ?? 0} khách đã chặn bot`,
                    },
                    {
                      id: 'BUYERS_ONLY' as const,
                      title: 'Chỉ khách đã từng mua hàng',
                      count: data?.recipients.buyersCount ?? 0,
                      sub: 'Khách có tối thiểu 1 đơn đã giao thành công',
                    },
                  ].map((opt) => {
                    const active = audience === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAudience(opt.id)}
                        className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                          active
                            ? 'border-primary-500 bg-primary-50/50 ring-2 ring-primary-500/15 dark:bg-primary-500/10'
                            : 'border-neutral-200 bg-neutral-50 hover:border-neutral-300 dark:border-white/10 dark:bg-white/[0.02]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#1c2220] dark:text-white">
                            {opt.title}
                          </span>
                          <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-primary-700 border border-neutral-200 dark:border-white/10 dark:bg-white/10 dark:text-primary-300">
                            {opt.count}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-[#64706c] dark:text-slate-400">
                          {opt.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Message body */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                  Nội dung tin nhắn <span className="text-red-500">*</span>
                </label>
                <Textarea
                  required
                  rows={5}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Nhập thông báo hàng mới về, chương trình ưu đãi hoặc lưu ý vận hành..."
                  className={`${botField} field-sizing-fixed`}
                />
              </div>

              {/* Optional CTA URL button */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Nút bấm đính kèm{' '}
                    <span className="font-normal text-[#8b9490]">(tuỳ chọn)</span>
                  </label>
                  <Input
                    value={buttonLabel}
                    onChange={(e) => setButtonLabel(e.target.value)}
                    placeholder="VD: Xem kênh thông báo"
                    className={botInput}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                    Đường dẫn nút (https://...)
                  </label>
                  <Input
                    value={buttonUrl}
                    onChange={(e) => setButtonUrl(e.target.value)}
                    placeholder="https://t.me/..."
                    className={`${botInput} font-mono`}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-4 dark:border-white/[0.07]">
              <span className="text-xs text-[#64706c]">
                Sẽ xếp hàng gửi tới{' '}
                <strong className="text-[#1c2220] dark:text-white">
                  {targetCount}
                </strong>{' '}
                khách hàng (~20 tin/giây)
              </span>
              <Button size="toolbar" variant="toolbarPrimary"
                type="submit"
                disabled={sendMutation.isPending || !!error || targetCount === 0}
              >
                <Send className="h-3.5 w-3.5" />
                {sendMutation.isPending ? 'Đang xếp hàng...' : 'Bắt đầu gửi tin'}
              </Button>
            </div>
          </form>

          {/* Authentic Telegram Preview */}
          <div className="lg:col-span-5 xl:col-span-4">
            <div className="mb-2 text-xs font-semibold text-[#64706c] dark:text-slate-400">
              Xem trước tin Broadcast trên Telegram
            </div>
            <div className="overflow-hidden rounded-[22px] border border-neutral-300 bg-white shadow-[0_14px_38px_-14px_rgba(20,36,28,0.16)] dark:border-white/10 dark:bg-[#17212b]">
              <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] bg-white/95 px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-[#17212b]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChevronLeft className="h-4.5 w-4.5 shrink-0 text-[#6e7b76]" />
                  <TelegramLogo className="h-8 w-8 shrink-0" />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-[13px] font-bold text-[#1c2220] dark:text-white">
                      {activeBot?.name ?? 'Shop Bot'}
                    </div>
                    <div className="truncate text-[11px] text-[#707579]">
                      {activeBot?.username ? `@${activeBot.username}` : 'bot'}
                    </div>
                  </div>
                </div>
                <MoreVertical className="h-4 w-4 shrink-0 text-[#707579]" />
              </div>

              <div className="telegram-preview-canvas min-h-[280px] px-3.5 py-4 space-y-2.5">
                <div className="flex justify-center">
                  <span className="rounded-full bg-[#162721]/28 px-2.5 py-0.5 text-[10.5px] font-medium text-white">
                    Hôm nay
                  </span>
                </div>

                <div className="max-w-[96%] space-y-1.5">
                  <div className="rounded-[15px] rounded-bl-[4px] bg-white px-3.5 py-2.5 text-[12px] leading-[1.48] text-[#1c2220] shadow-[0_1px_2px_rgba(0,0,0,0.09)] dark:bg-[#182533] dark:text-slate-100 whitespace-pre-wrap">
                    {text.trim() ||
                      'Nội dung tin nhắn Broadcast của bạn sẽ hiển thị tại đây...'}
                    <div className="mt-1 text-right text-[9.5px] text-[#9aa3a0]">
                      04:20
                    </div>
                  </div>

                  {buttonLabel.trim() && (
                    <div className="flex">
                      <div className="flex-1 inline-flex items-center justify-center gap-1 rounded-[9px] bg-[#162721]/42 px-3 py-[7px] text-[11.5px] font-medium text-white backdrop-blur-md">
                        <span className="truncate">{buttonLabel.trim()}</span>
                        <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-75" />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 border-t border-black/[0.06] bg-white px-3 py-2 dark:border-white/[0.06] dark:bg-[#17212b]">
                <span className="rounded-full bg-[#229ED9]/12 px-2.5 py-1 text-[11px] font-semibold text-[#1884ba]">
                  Menu
                </span>
                <span className="flex-1 text-xs text-[#9aa3a0]">
                  Nhắn tin cho bot...
                </span>
                <Paperclip className="h-3.5 w-3.5 text-[#8b9490]" />
                <SendHorizontal className="h-3.5 w-3.5 text-[#229ED9]" />
              </div>
            </div>
          </div>
        </div>
      </SurfaceCard>

      {/* Campaign History */}
      <SurfaceCard className="overflow-hidden">
        <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-3 text-xs font-bold text-[#1c2220] dark:border-white/[0.07] dark:bg-white/[0.02] dark:text-white">
          Lịch sử chiến dịch gửi tin gần đây (tự cập nhật tiến độ)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-neutral-200 bg-neutral-50/60 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.02] dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Mã đợt</th>
                <th className="px-4 py-2.5">Nội dung</th>
                <th className="px-4 py-2.5">Đối tượng</th>
                <th className="px-4 py-2.5">Tiến độ Outbox</th>
                <th className="px-4 py-2.5">Thời gian</th>
              </tr>
            </thead>
            <tbody>
              {error ? null : isLoading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Đang tải lịch sử...
                  </td>
                </tr>
              ) : (data?.campaigns.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Chưa có chiến dịch Broadcast nào.
                  </td>
                </tr>
              ) : (
                data?.campaigns.map((c) => (
                  <tr
                    key={c.batchId}
                    className="border-t border-neutral-100 hover:bg-neutral-50 dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-[#1c2220] dark:text-white whitespace-nowrap">
                      {c.batchId}
                    </td>
                    <td className="max-w-md truncate px-4 py-3 text-xs text-[#1c2220] dark:text-slate-200">
                      {c.text}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                      {c.audience === 'BUYERS_ONLY'
                        ? 'Khách đã mua'
                        : 'Tất cả active'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                          Đã gửi {c.done}/{c.total}
                        </span>
                        {c.pending > 0 && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">
                            Chờ {c.pending}
                          </span>
                        )}
                        {!!c.skipped && c.skipped > 0 && (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                            Bỏ qua {c.skipped}
                          </span>
                        )}
                        {c.failed > 0 && (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 text-red-600">
                            Lỗi {c.failed}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                      {new Date(c.createdAt).toLocaleString('vi-VN')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SurfaceCard>
    </div>
  );
}
