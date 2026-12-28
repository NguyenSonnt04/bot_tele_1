import { useRef, useState } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History } from 'lucide-react';
import type { BotUiConfig } from '@bot/shared';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { ApiError, apiFetch } from '../lib/api';

const labels: Record<string, string> = {
  welcomeMessage: 'Lời chào', welcomeMessageEn: 'Lời chào tiếng Anh', channelNotice: 'Thông báo kênh',
  shopCatalogMessage: 'Danh mục cửa hàng', guideMessage: 'Hướng dẫn', apiMessage: 'Thông tin API',
  supportContact: 'Liên hệ hỗ trợ', categoryHeaderTemplate: 'Tiêu đề danh mục', productButtonTemplate: 'Nút sản phẩm',
  productDetailTemplate: 'Chi tiết sản phẩm', deliveryTemplate: 'Tin nhắn giao hàng', paymentGuide: 'Hướng dẫn thanh toán',
  emptyCategoryText: 'Danh mục trống', stockAvailableLabel: 'Nhãn còn hàng',
};
type Values = Record<string, string>;
type Snapshot = { id: string; createdAt: string; values: Values };
type HistoryData = { version: string; currentValues: Values; versions: Snapshot[] };
type Props = { botId: string; name: string; dirty: boolean; saving: boolean; onRestored: (config: Partial<BotUiConfig>) => void };

const timestamp = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium',
});

async function readHistory(path: string, signal: AbortSignal) {
  const data = await apiFetch<HistoryData>(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  const keys = Object.keys(data.currentValues ?? {});
  if (!/^[a-f0-9]{64}$/.test(data.version) || !keys.length ||
      keys.some(key => !Object.hasOwn(labels, key) || typeof data.currentValues[key] !== 'string') ||
      !Array.isArray(data.versions) || data.versions.some(item => !/^[1-9]\d*$/.test(item.id) ||
        !Number.isFinite(Date.parse(item.createdAt)) || Object.keys(item.values ?? {}).length !== keys.length ||
        keys.some(key => typeof item.values[key] !== 'string'))) {
    throw new Error('Không xác minh được lịch sử mẫu tin.');
  }
  return data;
}

export function TemplateHistory({ botId, name, dirty, saving, onRestored }: Props) {
  const client = useQueryClient();
  const path = '/admin/bots/' + botId + '/template-versions';
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const lock = useRef(false);
  const mutationKey = ['restore-templates', botId];
  const pending = useIsMutating({ mutationKey }) > 0;
  const query = useQuery({
    queryKey: ['template-history', botId], enabled: open, gcTime: 0, retry: false,
    queryFn: ({ signal }) => readHistory(path, signal), refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const restore = useMutation({
    mutationKey, retry: false, networkMode: 'always',
    mutationFn: async ({ item, version }: { item: Snapshot; version: string }) => {
      const result = await apiFetch<{ id: string | number; uiConfigJson: Partial<BotUiConfig> }>(
        path + '/' + item.id + '/restore',
        { method: 'POST', body: JSON.stringify({ version }), signal: AbortSignal.timeout(20000) },
      );
      if (String(result.id) !== botId || !result.uiConfigJson ||
          Object.entries(item.values).some(([key, text]) => result.uiConfigJson[key as keyof BotUiConfig] !== text)) {
        throw new Error('Không xác minh được bản khôi phục.');
      }
      return result.uiConfigJson;
    },
    onSettled: () => {
      lock.current = false;
      setConfirmed(false);
      void client.invalidateQueries({ queryKey: ['bots'] });
      void client.invalidateQueries({ queryKey: ['audit-logs'] });
    },
  });
  const data = query.data;
  const item = data?.versions.find(row => row.id === id) ?? data?.versions[0];
  const changes = item && data ? Object.keys(item.values).filter(key => item.values[key] !== data.currentValues[key]) : [];
  const blocked = dirty || saving || pending || query.isFetching || query.isError || restore.isError || !changes.length;
  function submit() {
    if (!confirmed || blocked || lock.current || !data || !item || client.isMutating({ mutationKey })) return;
    lock.current = true;
    restore.mutate({ item, version: data.version }, {
      // Per-call callbacks are dropped on unmount when the operator changes bots.
      onSuccess: config => { onRestored(config); setOpen(false); },
    });
  }
  function reset() {
    setConfirmed(false);
    setId('');
    restore.reset();
  }

  return <Dialog open={open} onOpenChange={next => {
    if (pending || lock.current) return;
    reset();
    setOpen(next);
    if (!next) client.removeQueries({ queryKey: ['template-history', botId], exact: true });
  }}>
    <DialogTrigger asChild>
      <Button size="toolbar" variant="toolbarSecondary" aria-label="Lịch sử mẫu tin" disabled={saving || pending}>
        <History /><span className="hidden md:inline">Lịch sử mẫu tin</span>
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto p-4 text-xs sm:max-w-2xl sm:p-6"
      showCloseButton={!pending}>
      <DialogTitle className="pr-8">Lịch sử mẫu tin</DialogTitle>
      <DialogDescription className="wrap-anywhere">Bot {name} · Tối đa 20 bản gần nhất theo giờ Việt Nam.
        Khôi phục chỉ thay đổi các nội dung bên dưới.</DialogDescription>
      {query.isError || restore.isError ? <div className="space-y-3">
        <p role="alert" className="text-destructive">{restore.error instanceof ApiError ? restore.error.message :
          restore.isError ? 'Chưa xác nhận được kết quả khôi phục. Kiểm tra lại trước khi tiếp tục.' :
            'Không tải được lịch sử mẫu tin.'}</p>
        <Button size="toolbar" variant="toolbarSecondary" disabled={query.isFetching}
          onClick={() => { reset(); void query.refetch(); }}>Tải lại lịch sử</Button>
      </div> : query.isFetching || !data ? <p role="status">Đang tải lịch sử…</p> :
        !item ? <p>Chưa có phiên bản trước.</p> : <>
          <Select value={item.id} onValueChange={value => { setId(value); setConfirmed(false); }} disabled={pending}>
            <SelectTrigger aria-label="Phiên bản mẫu tin" className="w-full min-w-0"><SelectValue /></SelectTrigger>
            <SelectContent>{data.versions.map(row => <SelectItem key={row.id} value={row.id}>
              {timestamp.format(new Date(row.createdAt))} · #{row.id}
            </SelectItem>)}</SelectContent>
          </Select>
          {!changes.length && <p>Nội dung trùng với bản đang dùng.</p>}
          {changes.map(key => <section key={key} className="space-y-2">
            <h3 className="font-semibold">{labels[key]}</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {[data.currentValues[key], item.values[key]].map((text, index) =>
                <div key={index} className="min-w-0 rounded-lg border border-border bg-muted/25 p-3">
                  <h4 className="mb-2 font-medium text-muted-foreground">{index ? 'Sau khôi phục' : 'Đang dùng'}</h4>
                  <p className="whitespace-pre-wrap wrap-anywhere">{text || '(Trống)'}</p>
                </div>)}
            </div>
          </section>)}
          {dirty ? <p role="alert">Hãy lưu hoặc bỏ thay đổi đang soạn trước khi khôi phục.</p> : changes.length > 0 &&
            <label className="flex items-start gap-2">
              <Checkbox checked={confirmed} disabled={blocked} onCheckedChange={checked => setConfirmed(checked === true)} />
              Tôi đã kiểm tra và muốn áp dụng phiên bản #{item.id} cho bot này.
            </label>}
          <Button className="justify-self-end" size="toolbar" variant="toolbarPrimary" disabled={blocked || !confirmed}
            onClick={submit}>{pending ? 'Đang khôi phục…' : 'Khôi phục mẫu tin'}</Button>
        </>}
    </DialogContent>
  </Dialog>;
}
