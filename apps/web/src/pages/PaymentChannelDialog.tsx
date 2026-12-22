import { botInput } from '../components/bot-control-styles';
import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, Copy, KeyRound } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { apiFetch } from '../lib/api';
import { domesticMethods, type DomesticMethod } from './domestic-payment-methods';
import { webhookUrl, type Channel } from './PaymentAccountDialog';

type Props = {
  botId: string;
  method: DomesticMethod;
  channel: Channel;
  deleting: boolean;
  onClose: () => void;
  onSaved: () => void;
};

export function PaymentChannelDialog({ botId, method, channel, deleting, onClose, onSaved }: Props) {
  const bank = method === 'BANK';
  const url = webhookUrl(method, channel.id);
  const address = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const save = useMutation({
    mutationFn: (body?: Record<string, string>) => apiFetch(`/admin/payments/channels/${channel.id}?bot_id=${botId}`,
      deleting ? { method: 'DELETE' } : { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      address.current?.focus();
      address.current?.select();
    }
  }

  const canSubmit = deleting ? !channel.isActive : bank || rotating;
  const close = <Button type="button" variant="toolbarSecondary" size="toolbar" disabled={save.isPending} onClick={onClose}>
    {canSubmit ? 'Hủy' : 'Đóng'}
  </Button>;

  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto border-border text-[13px] sm:max-w-md" showCloseButton={!save.isPending}>
      <DialogHeader className="gap-1.5 text-left">
        <DialogTitle>{deleting ? 'Xóa ngân hàng?' : bank ? 'Sửa tên chủ tài khoản' : `Webhook ${domesticMethods[method]}`}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{channel.bankCode} · {channel.accountNumber} · {channel.accountHolder}</DialogDescription>
      </DialogHeader>
      {deleting ? <>
        <p>{channel.isActive
          ? 'Tài khoản này đang nhận tiền. Hãy tạm dừng hoặc chuyển sang tài khoản khác trước khi xóa.'
          : 'Tài khoản sẽ bị xóa khỏi bot. Chỉ có thể xóa khi chưa có đơn hàng, giao dịch hoặc yêu cầu nạp ví.'}</p>
        {save.isError && <p role="alert" className="text-destructive">{save.error.message}</p>}
        <DialogFooter>
          {close}
          {!channel.isActive && <Button variant="destructive" size="toolbar" className="px-3" disabled={save.isPending}
            onClick={() => save.mutate(undefined)}>{save.isPending ? 'Đang xóa…' : 'Xóa ngân hàng'}</Button>}
        </DialogFooter>
      </> : <form className="grid min-w-0 gap-4" onSubmit={event => {
        event.preventDefault();
        if (save.isPending || (!bank && !rotating)) return;
        const field = bank ? 'accountHolder' : 'webhookSecret';
        save.mutate({ [field]: String(new FormData(event.currentTarget).get(field)).trim() });
      }}>
        {bank ? <label className="grid gap-1.5 text-xs font-semibold">Chủ tài khoản
          <Input className={botInput} name="accountHolder" required pattern=".*\S.*" maxLength={100} defaultValue={channel.accountHolder} />
        </label> : <>
          <div className="grid min-w-0 gap-1.5">
            <label className="text-xs font-semibold" htmlFor="webhook-url">URL webhook</label>
            <div className="flex min-w-0 items-center gap-2">
              <Input id="webhook-url" ref={address} value={url} readOnly spellCheck={false} className={botInput}
                onFocus={event => event.currentTarget.select()} />
              <Button size="icon-sm" variant="toolbarSecondary" className="p-0" type="button" onClick={copyUrl}
                title={copied ? 'Đã sao chép' : 'Sao chép URL'} aria-label={copied ? 'Đã sao chép' : 'Sao chép URL'}>
                {copied ? <Check className="text-primary-500" /> : <Copy />}
              </Button>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              {['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) && 'Thay địa chỉ nội bộ bằng tên miền HTTPS công khai. '}
              Gắn URL với đúng tài khoản trên {domesticMethods[method]}, bật gửi JSON và để trống bộ lọc mã thanh toán.
            </p>
          </div>
          {rotating && <label className="grid gap-1.5 text-xs font-semibold">Khóa webhook mới
            <Input className={botInput} name="webhookSecret" type="password" autoFocus autoComplete="new-password" required pattern="\S{16,500}"
              minLength={16} maxLength={500} placeholder="Ít nhất 16 ký tự" />
          </label>}
        </>}
        {save.isError && <p role="alert" className="text-destructive">{save.error.message}</p>}
        <DialogFooter>
          {close}
          {bank || rotating
            ? <Button key="save" type="submit" size="toolbar" variant="toolbarPrimary" disabled={save.isPending}>{bank ? 'Lưu thay đổi' : 'Lưu khóa'}</Button>
            : <Button key="rotate" type="button" size="toolbar" variant="toolbarSecondary" onClick={() => setRotating(true)}>
                <KeyRound aria-hidden="true" />Đổi khóa webhook
              </Button>}
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}
