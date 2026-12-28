import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { formatVnd } from '@bot/shared';
import { apiFetch } from '@/lib/api';
import { botInput } from '@/components/bot-control-styles';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { Directory, Partner, PartnerDetail } from './partner-ui';

export type Adjustment = { partner: Partner; direction: 'CREDIT' | 'DEBIT'; botId: string };

export function WalletDialog({ selection, onClose, onSuccess }: {
  selection: Adjustment; onClose: () => void; onSuccess: (message: string) => void;
}) {
  const { partner, direction, botId } = selection;
  const subtract = direction === 'DEBIT';
  const qc = useQueryClient();
  const [requestId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState('');
  const [evidence, setEvidence] = useState('');
  const [gift, setGift] = useState(false);
  const [note, setNote] = useState('');
  const before = BigInt(partner.walletBalanceVnd);
  const digits = amount.trim();
  const value = /^\d{1,16}$/.test(digits) ? BigInt(digits) : 0n;
  const after = before + (subtract ? -value : value);
  const limit = BigInt(Number.MAX_SAFE_INTEGER);
  const error = !digits ? '' : value < 1n || value > limit ? 'Nhập số tiền nguyên dương bằng đồng.'
    : after < 0n ? 'Số tiền trừ vượt quá số dư ví.' : after > limit ? 'Số dư vượt giới hạn cho phép.' : '';
  const valid = !error && value > 0n && before <= limit && !!note.trim() && evidence.trim().length >= 3;
  const adjust = useMutation({
    retry: false,
    mutationFn: () => apiFetch<{ id: number; walletBalanceVnd: number | string }>(`/admin/partner-api/${partner.id}/wallet-adjustments`, {
      method: 'POST',
      body: JSON.stringify({ direction, amountVnd: Number(value), expectedBalanceVnd: Number(before), note: note.trim(), requestId,
        evidence: evidence.trim(), kind: gift ? 'GIFT' : 'ADJUSTMENT' }),
    }),
    onSuccess: updated => {
      qc.setQueriesData<Directory>({ queryKey: ['partner-api', botId, 'dashboard'] }, current => current && ({
        ...current, partners: current.partners.map(row => row.id === updated.id ? { ...row, walletBalanceVnd: updated.walletBalanceVnd } : row),
      }));
      qc.setQueryData<PartnerDetail>(['partner-api', botId, partner.id], current => current && ({ ...current, ...updated }));
      onSuccess(`Đã ${subtract ? 'trừ' : 'cộng'} ${formatVnd(value)} · ${partner.name} (#${partner.id}) · Số dư ${formatVnd(updated.walletBalanceVnd)}`);
    },
    onSettled: () => {
      for (const queryKey of [['partner-api', botId], ['users'], ['user-detail'], ['audit-logs']]) {
        void qc.invalidateQueries({ queryKey });
      }
    },
  });
  return <Dialog open onOpenChange={open => { if (!open && !adjust.isPending) onClose(); }}>
    <DialogContent className="max-h-[90dvh] gap-5 overflow-y-auto rounded-2xl sm:max-w-[440px]" showCloseButton={!adjust.isPending}>
      <DialogHeader className="gap-1.5 pr-6 text-left">
        <DialogTitle className="text-lg">{subtract ? 'Trừ tiền khỏi ví' : 'Cộng tiền vào ví'}</DialogTitle>
        <DialogDescription className="break-words text-sm">{partner.name} · #{partner.id} · {partner.sharedWallet ? 'Ví chung với Telegram' : 'Ví riêng'}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        if (valid && !adjust.isPending) adjust.mutate();
      }}>
        <label className="grid gap-1.5 text-sm font-medium">Số tiền (₫)
          <Input autoFocus className={botInput} inputMode="numeric" autoComplete="off" placeholder="Nhập số tiền" required
            value={amount} disabled={adjust.isPending} onChange={event => setAmount(event.target.value)}
            aria-invalid={!!error} aria-describedby={error ? 'amount-error' : undefined} />
        </label>
        {error && <p role="alert" id="amount-error" className="-mt-2 text-xs text-destructive">{error}</p>}
        <label className="grid gap-1.5 text-sm font-medium">Lý do điều chỉnh
          <Input className={botInput} required maxLength={200} value={note} disabled={adjust.isPending}
            onChange={event => setNote(event.target.value)} placeholder="Mô tả sai lệch hoặc chương trình tặng tiền" />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">Mã chứng từ
          <Input className={botInput} required maxLength={100} value={evidence} disabled={adjust.isPending}
            onChange={event => setEvidence(event.target.value)} />
        </label>
        {!subtract && <label className="flex gap-2 text-sm"><Checkbox checked={gift} disabled={adjust.isPending}
          onCheckedChange={v => setGift(v === true)} />Tặng tiền</label>}
        <p className="text-xs text-muted-foreground">Với khoản chuyển ngân hàng, hãy chọn biên lai trong lịch sử thanh toán nội địa.</p>
        <dl className="grid gap-2.5 rounded-xl bg-muted/60 px-4 py-3 text-sm tabular-nums" aria-live="polite">
          <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Số dư hiện tại</dt><dd>{formatVnd(before)}</dd></div>
          <div className="flex justify-between gap-2"><dt>{subtract ? 'Trừ tiền' : 'Cộng tiền'}</dt>
            <dd className={subtract ? 'text-destructive' : 'text-primary-600 dark:text-primary-400'}>{value > 0n && value <= limit ? (subtract ? '−' : '+') + formatVnd(value) : '—'}</dd></div>
          <div className="flex justify-between gap-2 border-t pt-2.5 font-semibold"><dt>Số dư sau điều chỉnh</dt><dd>{error || !value ? '—' : formatVnd(after)}</dd></div>
        </dl>
        {adjust.error && <p role="alert" className="text-sm text-destructive">{adjust.error.message}</p>}
        <DialogFooter>
          <Button type="button" disabled={adjust.isPending} onClick={onClose} variant="toolbarSecondary">Huỷ</Button>
          <Button type="submit" className="cursor-pointer px-4" disabled={!valid || adjust.isPending} variant={subtract ? 'destructive' : 'toolbarPrimary'}>
            {adjust.isPending ? 'Đang lưu…' : subtract ? 'Xác nhận trừ tiền' : 'Xác nhận cộng tiền'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
