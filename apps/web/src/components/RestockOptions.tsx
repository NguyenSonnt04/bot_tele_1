import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BotUiConfig, ProductNoticeType } from '@bot/shared';
import { Button } from './ui/button';
import { Switch } from './ui/switch';
import { apiFetch } from '../lib/api';

interface RestockSettings {
  history: {
    batchId: string;
    kind: ProductNoticeType;
    createdAt: string;
    total: number;
    sent: number;
    skipped: number;
    failed: number;
    pending: number;
    retrying: number;
    nextRetryAt: string | null;
    waiting: boolean;
    reason: string | null;
  }[];
  customerCount: number;
  channelChat: string;
  postRestocks: boolean;
  canBroadcast: boolean;
  currencyLabel?: BotUiConfig['currencyLabel'];
}

export interface RestockResult {
  message: string;
  warning: boolean;
}

export function useRestockOptions(productId: string, mode: 'manual' | 'import') {
  const [selection, setSelection] = useState<{ productId: string; bot?: boolean; channel?: boolean }>({ productId });
  const current = selection.productId === productId ? selection : { productId };
  const { data, isError, refetch } = useQuery({
    queryKey: ['restock-options', productId],
    queryFn: () => apiFetch<RestockSettings>(`/admin/products/${productId}/restock-options`),
    enabled: Boolean(productId),
    refetchOnMount: 'always',
    refetchInterval: query => mode === 'manual' && query.state.data?.history?.some(batch => batch.pending > 0) ? 3000 : false,
  });
  const notifyRestock = current.bot ?? (mode === 'manual');
  const notifyChannel = Boolean(data?.channelChat && (current.channel ?? (mode === 'import' && data.postRestocks)));
  const importing = mode === 'import';
  const controls = data ? (
    <div className={importing
      ? 'grid divide-y divide-border text-sm [&>label]:py-3 md:grid-cols-2 md:divide-x md:divide-y-0 md:[&>label:first-child]:pr-5 md:[&>label:last-child]:pl-5'
      : 'grid gap-3 text-sm'}>
      <label className="flex cursor-pointer items-center justify-between gap-4">
        <span className="min-w-0">
          <span className={importing ? 'block font-semibold' : 'block text-xs font-semibold'}>
            {importing ? 'Báo hàng về cho khách qua bot' : 'Nhắn riêng qua bot'}
          </span>
          <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
            {importing
              ? `Nhắn riêng cho ${data.customerCount.toLocaleString('vi-VN')} khách sau khi nhập kho.`
              : `Tất cả ${data.customerCount.toLocaleString('vi-VN')} khách có thể nhận tin`}
          </span>
        </span>
        <Switch checked={notifyRestock} onCheckedChange={bot => setSelection({ ...current, bot })} />
      </label>
      <label className="flex items-center justify-between gap-4 has-enabled:cursor-pointer">
        <span className="min-w-0">
          <span className={importing ? 'block font-semibold' : 'block text-xs font-semibold'}>Đăng lên kênh Telegram</span>
          <span className="mt-1 block wrap-anywhere text-xs leading-relaxed text-muted-foreground">
            {importing
              ? data.channelChat ? `Đăng tin hàng về lên ${data.channelChat}.` : 'Kết nối kênh trong mục Kênh thông báo.'
              : data.channelChat || 'Chưa kết nối kênh. Hãy thiết lập ở mục Kênh thông báo.'}
          </span>
        </span>
        <Switch checked={notifyChannel} disabled={!data.channelChat} onCheckedChange={channel => setSelection({ ...current, channel })} />
      </label>
    </div>
  ) : (
    <div className={`text-xs text-muted-foreground ${importing ? 'py-4' : ''}`} role="status">
      {isError ? <>
        Không tải được tùy chọn báo hàng về. {mode === 'import' && 'Bạn vẫn có thể nhập kho mà không gửi cho khách hoặc kênh.'}
        {' '}<Button type="button" size="toolbar" variant="toolbarSecondary" onClick={() => refetch()}>Thử lại</Button>
      </> : 'Đang tải tùy chọn báo hàng về…'}
    </div>
  );
  return {
    settings: data,
    controls,
    ready: Boolean(data) || (mode === 'import' && isError),
    selected: notifyRestock || notifyChannel,
    payload: {
      notifyRestock: Boolean(data && notifyRestock),
      // Preserve the automatic channel setting unless this import overrides it.
      notifyChannel: mode === 'import' && current.channel === undefined && data?.postRestocks ? undefined : notifyChannel,
    },
  };
}
