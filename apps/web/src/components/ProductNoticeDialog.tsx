import { botField, botInput } from './bot-control-styles';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import {
  formatVnd, productNoticeText, validateProductNotice, type ProductNotice, type ProductNoticeType,
} from '@bot/shared';
import { apiFetch } from '../lib/api';
import type { ProductItem } from './ProductTable';
import { useRestockOptions, type RestockResult } from './RestockOptions';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';
import { Textarea } from './ui/textarea';

const noticeLabels = { RESTOCK: 'Hàng về', SALE: 'Khuyến mãi', CUSTOM: 'Tùy chỉnh' };

export function ProductNoticeDialog({ product, close, onSent }: {
  product: ProductItem;
  close: () => void;
  onSent: (result: RestockResult) => void;
}) {
  const targets = useRestockOptions(String(product.id), 'manual');
  const [kind, setKind] = useState<ProductNoticeType>('RESTOCK');
  const [quantity, setQuantity] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [title, setTitle] = useState('');
  const [buttonLabel, setButtonLabel] = useState('Mua ngay');
  const [messages, setMessages] = useState({ RESTOCK: '', SALE: '', CUSTOM: '' });
  const canBroadcast = targets.settings?.canBroadcast;
  const currency = targets.settings?.currencyLabel;
  const message = messages[kind];
  const draft: ProductNotice = {
    noticeType: kind,
    quantity: kind === 'RESTOCK' && quantity.trim() ? (/^\d+$/.test(quantity.trim()) ? Number(quantity) : NaN) : undefined,
    salePriceVnd: kind === 'SALE' && /^\d+$/.test(salePrice.trim()) ? Number(salePrice) : undefined,
    title: kind === 'CUSTOM' ? title.trim() : undefined,
    message: canBroadcast ? message.trim() || undefined : undefined,
  };
  const error = validateProductNotice(draft, product.priceVnd);
  const preview = !error && productNoticeText(product, draft, currency);
  const send = useMutation({
    mutationFn: () => apiFetch<RestockResult>(`/admin/products/${product.id}/notify-restock`, {
      method: 'POST', body: JSON.stringify({ ...targets.payload, ...draft, buttonLabel }),
    }),
    onSuccess: onSent,
  });
  const inStock = product.stockMode !== 'ACCOUNT_POOL' || product.availableCount > 0;
  return (
    <Dialog open onOpenChange={open => { if (!open && !send.isPending) close(); }}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl lg:max-w-3xl" showCloseButton={!send.isPending}>
        <DialogHeader className="border-b border-border px-5 py-4 pr-10 text-left">
          <DialogTitle>Thông báo sản phẩm</DialogTitle>
          <DialogDescription className="break-words">{product.name} · {formatVnd(product.priceVnd, currency)}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={send.isPending} className="grid min-h-0 min-w-0 gap-5 overflow-y-auto p-5 text-sm lg:grid-cols-2" onChange={() => send.reset()}>
          <div className="grid min-w-0 content-start gap-4">
            {canBroadcast && <Tabs value={kind} onValueChange={value => { setKind(value as ProductNoticeType); send.reset(); }}>
              <TabsList className="w-full" aria-label="Loại thông báo">
                <TabsTrigger className="text-xs" value="RESTOCK">Hàng về</TabsTrigger>
                <TabsTrigger className="text-xs" value="SALE">Khuyến mãi</TabsTrigger>
                <TabsTrigger className="text-xs" value="CUSTOM">Tùy chỉnh</TabsTrigger>
              </TabsList>
            </Tabs>}
            {kind === 'RESTOCK' && <label className="grid gap-1.5">
              <span className="text-xs font-semibold">Số lượng hiển thị</span>
              <Input className={botInput} value={quantity} inputMode="numeric" placeholder="Để trống để dùng tồn kho hiện tại"
                onChange={e => setQuantity(e.target.value)} />
              <span className="text-xs text-muted-foreground">Số lượng nhập ở đây chỉ hiển thị trong tin nhắn. Tồn kho thực tế giữ nguyên.</span>
            </label>}
            {kind === 'SALE' && <label className="grid gap-1.5">
              <span className="text-xs font-semibold">Giá khuyến mãi (VNĐ)</span>
              <Input className={botInput} value={salePrice} inputMode="numeric" placeholder="Ví dụ 89000" onChange={e => setSalePrice(e.target.value)} />
              <span className="text-xs text-muted-foreground">Giá này chỉ hiển thị trong tin. Hãy kiểm tra giá bán trước khi gửi.</span>
            </label>}
            {kind === 'CUSTOM' && <label className="grid gap-1.5">
              <span className="text-xs font-semibold">Tiêu đề (tùy chọn)</span>
              <Input className={botInput} value={title} maxLength={100} placeholder="Ví dụ: Cập nhật chính sách bảo hành" onChange={e => setTitle(e.target.value)} />
            </label>}
            {canBroadcast && <label className="grid gap-1.5">
              <span className="text-xs font-semibold">{kind === 'CUSTOM' ? 'Nội dung' : 'Lời nhắn thêm (tùy chọn)'}</span>
              <Textarea className={`${botField} max-h-32`} rows={2} maxLength={2000} value={message}
                placeholder={kind === 'SALE' ? 'Thời gian và điều kiện áp dụng…' : 'Nhập lời nhắn cho khách…'}
                onChange={e => setMessages({ ...messages, [kind]: e.target.value })} />
            </label>}
            <div className="grid gap-1.5">
              <label htmlFor="notice-button" className="text-xs font-semibold">Nút mở sản phẩm</label>
              <Select value={buttonLabel} onValueChange={setButtonLabel} disabled={send.isPending}>
                <SelectTrigger id="notice-button"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Mua ngay">Mua ngay</SelectItem>
                  <SelectItem value="Xem sản phẩm">Xem sản phẩm</SelectItem>
                </SelectContent>
              </Select>
              {!inStock && <span className="text-xs text-muted-foreground">Kho đang hết hàng. Khách có thể mở sản phẩm và đăng ký chờ.</span>}
            </div>
          </div>
          <div className="grid min-w-0 content-start gap-4">
            <section className="min-w-0 rounded-lg border border-border bg-muted/40 p-3">
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">Xem trước trên Telegram</h3>
              {preview ? <>
                <p className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words leading-relaxed">{preview}</p>
                <div className="mt-2 rounded-md bg-primary-500/10 py-1.5 text-center text-xs font-medium">
                  {buttonLabel}
                </div>
              </> : <p className="text-sm text-muted-foreground">{error}</p>}
            </section>
            {targets.controls}
            <p className="text-xs text-muted-foreground">Các đợt của sản phẩm này được gửi lần lượt. Bot tự gửi lại một lần cho từng nơi nhận gặp lỗi tạm thời.</p>
            {!!targets.settings?.history?.length && <section className="grid gap-1 border-t border-border pt-3 text-xs">
              <h3 className="font-medium">Các đợt gửi gần đây</h3>
              <p className="text-muted-foreground">Mỗi tin riêng và mỗi bài đăng kênh được tính là một tin.</p>
              <ol className="divide-y divide-border" aria-live="polite">
                {targets.settings.history.map(batch => <li key={batch.batchId} className="space-y-1 py-2">
                  <div className="flex flex-wrap justify-between gap-1">
                    <span className="text-xs font-semibold">{noticeLabels[batch.kind]}</span>
                    <time className="text-muted-foreground" dateTime={batch.createdAt}>{new Date(batch.createdAt).toLocaleString('vi-VN')}</time>
                  </div>
                  <p>
                    {batch.waiting ? 'Chờ đợt trước · ' : ''}Đã gửi {batch.sent}/{batch.total}
                    {batch.pending > 0 && ` · Còn ${batch.pending}`}
                    {batch.retrying > 0 && ` · Chờ gửi lại ${batch.retrying}`}
                    {batch.skipped > 0 && ` · Bỏ qua ${batch.skipped}`}
                    {batch.failed > 0 && <span className="text-destructive"> · Lỗi {batch.failed}</span>}
                  </p>
                  {batch.reason && <p className="break-words text-muted-foreground">{batch.reason}</p>}
                  {batch.nextRetryAt && <p className="text-muted-foreground">Tự động gửi lại từ {new Date(batch.nextRetryAt).toLocaleString('vi-VN')}.</p>}
                </li>)}
              </ol>
            </section>}
          </div>
        </fieldset>
        {send.error && <p role="alert" className="px-5 pb-3 text-sm text-destructive">{send.error.message}</p>}
        <DialogFooter className="border-t border-border px-5 py-4">
          <Button size="toolbar" variant="toolbarSecondary" disabled={send.isPending} onClick={close}>Huỷ</Button>
          <Button size="toolbar" variant="toolbarPrimary" disabled={send.isPending || !targets.ready || !targets.selected || !!error} onClick={() => send.mutate()}>
            <Send />{send.isPending ? 'Đang xử lý…' : 'Gửi thông báo'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
