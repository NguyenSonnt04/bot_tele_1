import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, Copy, Eye, EyeOff, Landmark, X } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { apiFetch } from '../lib/api';
import { domesticMethods, type DomesticMethod } from './domestic-payment-methods';
import { vietQrBanks } from './vietqr-banks';

export type Channel = {
  id: number | string; bankCode: string; bankBin: string; accountNumber: string;
  accountHolder: string; memoPrefix: string; isActive: boolean;
};

export function webhookUrl(method: DomesticMethod, id: Channel['id']) {
  return window.location.origin + '/api/payments/' + method.toLowerCase() + '/' + id;
}

type Props = {
  botId: string;
  method: DomesticMethod;
  active?: Channel;
  onClose: () => void;
  onSaved: () => void;
};

export function PaymentAccountDialog({ botId, method, active, onClose, onSaved }: Props) {
  const [open, setOpen] = useState(true);
  const [showSecret, setShowSecret] = useState(false);
  const [copied, setCopied] = useState(false);
  const [choice, setChoice] = useState('');
  const bank = vietQrBanks.find(item => item.bin === choice);
  const provider = domesticMethods[method];
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const endpoint = '/admin/payments/channels';
  const query = '?bot_id=' + botId;

  // Orders and transfers keep their original channel. Activate only after webhook setup.
  const create = useMutation({
    mutationFn: (body: Record<string, string>) =>
      apiFetch<Channel>(endpoint + query, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { onSaved(); },
  });
  const target = create.data;
  const activate = useMutation({
    mutationFn: (id: Channel['id']) => apiFetch(endpoint + '/' + id + query, {
      method: 'PATCH', body: JSON.stringify({ status: 'active' }),
    }),
    onSuccess: () => {
      onSaved();
      setOpen(false);
    },
  });
  const pending = create.isPending || activate.isPending;
  const error = create.error ?? activate.error;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (target) return activate.mutate(target.id);
    if (!bank) return;
    const fields = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value).trim()]));
    create.mutate({
      ...fields, provider: method, bankBin: bank.bin, bankCode: fields.bankCode || bank.name,
      memoPrefix: fields.memoPrefix.toUpperCase(),
    });
  }

  const inputStyle = 'h-8 rounded-lg border-border px-2.5 text-xs font-normal shadow-none focus-visible:border-primary-500 focus-visible:ring-primary-500/10 md:text-xs';
  const labelStyle = 'grid min-w-0 content-start gap-1.5 text-xs font-medium';
  const url = target && webhookUrl(method, target.id);

  return <Dialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}>
    <DialogContent showCloseButton={false} onCloseAutoFocus={() => { if (!open) onClose(); }}
      overlayClassName="payment-dialog-fade bg-[#101b18]/40"
      className="payment-dialog-fade flex max-h-[94dvh] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden rounded-2xl border-border bg-background p-0 text-foreground shadow-[0_24px_80px_-12px_rgba(10,25,20,0.3)] sm:max-w-[min(46rem,94vw)]">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border px-4 py-4 sm:px-6">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-500/10 text-primary-500 dark:text-primary-300">
          {target ? <Check className="size-4" /> : <Landmark className="size-4" />}
        </span>
        <DialogHeader className="min-w-0 flex-1 gap-0.5 text-left">
          <DialogTitle className="text-[15px] leading-5 font-semibold tracking-[-0.015em]">
            {target ? 'Đã lưu tài khoản' : 'Thêm tài khoản'}
          </DialogTitle>
          <DialogDescription className="text-xs leading-4">
            {target ? 'Tài khoản mới chỉ áp dụng cho đơn tạo sau khi kích hoạt.'
              : method === 'BANK' ? 'Nhận chuyển khoản qua mã VietQR' : `Nhận thanh toán qua ${provider}`}
          </DialogDescription>
        </DialogHeader>
        <DialogClose asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Đóng hộp thoại" disabled={pending} className="size-7 text-muted-foreground">
            <X className="size-3.5" />
          </Button>
        </DialogClose>
      </div>
      <form className="flex min-h-0 flex-col" onSubmit={submit}>
        <div className="thin-scroll min-h-0 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
          {target ? <div className="grid min-w-0 gap-5 text-xs">
            <div className="space-y-1 wrap-anywhere">
              <p className="text-[13px] font-semibold">{target.bankCode} · {target.accountNumber}</p>
              <p className="text-muted-foreground">{target.accountHolder} · Tiền tố {target.memoPrefix}</p>
            </div>
            {method !== 'BANK' && url && <div className="grid min-w-0 gap-1.5">
              <label htmlFor="account-webhook" className="font-medium">URL webhook {provider}</label>
              <div className="flex items-center gap-2">
                <Input id="account-webhook" readOnly spellCheck={false} className={`${inputStyle} font-mono`} value={url}
                  onFocus={event => event.currentTarget.select()} />
                <Button type="button" variant="toolbarSecondary" size="toolbar" aria-label="Sao chép URL webhook" onClick={async event => {
                  const input = event.currentTarget.previousElementSibling as HTMLInputElement;
                  try { await navigator.clipboard.writeText(url); setCopied(true); }
                  catch { input.focus(); input.select(); }
                }}>
                  {copied ? <Check /> : <Copy />}<span className="hidden sm:inline">{copied ? 'Đã sao chép' : 'Sao chép'}</span>
                </Button>
              </div>
              <p className="leading-5 text-muted-foreground">{local
                ? `Thay ${window.location.origin} bằng địa chỉ HTTPS công khai của máy chủ trước khi gắn webhook trên ${provider}.`
                : `Gắn URL này với đúng tài khoản trên ${provider} trước khi nhận tiền.`}</p>
            </div>}
          </div> : <fieldset disabled={pending} className="grid min-w-0 gap-x-5 gap-y-4 sm:grid-cols-2">
            <div className={labelStyle}>
              <label htmlFor="receiving-bank">Ngân hàng</label>
              <Select value={choice} disabled={pending} onValueChange={value => {
                setChoice(value);
                create.reset();
                activate.reset();
              }}>
                <SelectTrigger size="sm" id="receiving-bank" className={`${inputStyle} w-full min-w-0`}>
                  <SelectValue placeholder="Chọn ngân hàng" />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-[min(18rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width) border-border">
                  {vietQrBanks.map(item => <SelectItem className="text-xs" key={item.bin} value={item.bin} textValue={item.name}>
                    {item.name} <span className="text-[11px] tabular-nums text-muted-foreground">· {item.bin}</span>
                  </SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <label className={labelStyle}>Số tài khoản hoặc VA
              <Input className={inputStyle} name="accountNumber" required pattern="[A-Za-z0-9]{4,40}" autoComplete="off" placeholder="Nhập số tài khoản" />
            </label>
            <label className={labelStyle}>Chủ tài khoản
              <Input className={inputStyle} name="accountHolder" required maxLength={100} pattern=".*\S.*" placeholder="Tên trên tài khoản ngân hàng" />
            </label>
            <label className={labelStyle}>Tiền tố mã đơn
              <Input className={`${inputStyle} uppercase`} name="memoPrefix" required pattern="[A-Za-z]{2,5}" defaultValue={active?.memoPrefix ?? 'NT'} />
            </label>
            {method !== 'BANK' && <div className="grid min-w-0 gap-1.5 border-t border-border pt-4 text-xs sm:col-span-2">
              <label htmlFor="account-webhook-key" className="font-medium">
                {method === 'SEPAY' ? 'Khóa ký HMAC-SHA256' : method === 'PAY2S' ? 'Token webhook (Bearer)' : 'Khóa webhook (signature)'}
              </label>
              <div className="relative">
                <Input id="account-webhook-key" className={`${inputStyle} pr-9`} name="webhookSecret" type={showSecret ? 'text' : 'password'}
                  autoComplete="new-password" required minLength={16} maxLength={500} pattern="\S{16,500}" placeholder="Ít nhất 16 ký tự, không có khoảng trắng" />
                <Button type="button" variant="ghost" size="icon-sm" className="absolute top-0.5 right-1 size-7 text-muted-foreground"
                  aria-label={showSecret ? 'Ẩn khóa' : 'Hiện khóa'} onClick={() => setShowSecret(!showSecret)}>
                  {showSecret ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </Button>
              </div>
              {bank && (method === 'SEPAY' || method === 'PAY2S') && <details className="mt-1">
                <summary className="cursor-pointer text-muted-foreground">Tên ngân hàng trên webhook · {bank.name}</summary>
                <Input key={bank.bin} className={`${inputStyle} mt-2`} aria-label="Tên ngân hàng trên webhook" name="bankCode" maxLength={50} defaultValue={bank.name} />
              </details>}
            </div>}
          </fieldset>}
          {error && <p role="alert" className="mt-3 text-xs text-destructive">{error.message}</p>}
        </div>
        <DialogFooter className="shrink-0 flex-col gap-3 border-t border-border bg-muted/40 px-4 py-3 sm:items-center sm:px-6">
          {active && <p className="min-w-0 truncate text-xs text-muted-foreground sm:mr-auto">
            Đang dùng <span className="font-medium text-foreground">{active.bankCode} · {active.accountNumber}</span>
          </p>}
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="toolbarSecondary" size="toolbar" disabled={pending}>{target ? 'Để sau' : 'Hủy'}</Button>
            </DialogClose>
            <Button type="submit" variant="toolbarPrimary" size="toolbar" disabled={pending || (!bank && !target)}>
              {pending ? 'Đang lưu…' : target ? 'Dùng cho đơn mới' : 'Lưu tài khoản'}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
