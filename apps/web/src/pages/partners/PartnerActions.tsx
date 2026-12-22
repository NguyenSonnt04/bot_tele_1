import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LockKeyhole, UnlockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiFetch } from '@/lib/api';
import { CopyButton, displayName, type Row } from './partner-ui';

export type Action = { row: Row; kind: 'key' | 'access' };
export const actionTitle = ({ row, kind }: Action) => kind === 'key' ? (row.status === 'no_key' ? 'Cấp API key' : 'Đổi API key')
  : row.isActive ? 'Khóa API' : 'Bật API';
export function ActionLabel(props: Action) {
  const Icon = props.kind === 'key' ? KeyRound : props.row.isActive ? LockKeyhole : UnlockKeyhole;
  return <><Icon className="size-4"/>{actionTitle(props)}</>;
}

export function ConfirmAction({ botId, action, onClose }: { botId: string; action: Action; onClose: () => void }) {
  const { row, kind } = action;
  const [key, setKey] = useState('');
  const qc = useQueryClient();
  const change = useMutation({
    retry: false,
    mutationFn: async () => {
      const path = '/admin/partner-api/' + row.id;
      if (kind === 'key') {
        const result = await apiFetch<{ token: string }>(path + '/rotate-token', { method: 'POST' });
        setKey(result.token);
      } else {
        await apiFetch(path, { method: 'PATCH', body: JSON.stringify({ isActive: !row.isActive }) });
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['partner-api', botId] });
      void qc.invalidateQueries({ queryKey: ['audit-logs'] });
      if (kind === 'access') onClose();
    },
  });
  const warning = kind === 'key' ? 'Key cũ sẽ mất hiệu lực ngay. Đối tác cần cập nhật key mới ở shop đang kết nối.'
    : row.isActive ? 'Toàn bộ key của đối tác sẽ bị thu hồi. Đối tác không thể mua qua API cho đến khi bạn bật lại và cấp key mới.'
    : 'Sau khi bật lại, cần cấp key mới' + (row.sharedWallet ? ' hoặc để đối tác bấm API trong Telegram.' : '.');
  return <Dialog open onOpenChange={open => { if (!open && !change.isPending && !key) onClose(); }}>
    <DialogContent className="rounded-2xl" showCloseButton={!change.isPending && !key}>
      <DialogHeader className="pr-5 text-left">
        <DialogTitle className="text-base">{key ? 'API key mới' : actionTitle(action)}</DialogTitle>
        <DialogDescription className="break-words">{displayName(row)} · #{row.id}</DialogDescription>
      </DialogHeader>
      {key ? <>
        <p className="text-sm">Hãy lưu key trước khi đóng. Trang quản trị chỉ hiển thị đầy đủ key một lần.</p>
        <code className="select-all break-all rounded-lg bg-muted p-3 text-sm">{key}</code>
        <DialogFooter><CopyButton value={key} /><Button variant="toolbarPrimary" size="toolbar" onClick={onClose}>Đã lưu key</Button></DialogFooter>
      </> : <>
        <p className="text-sm leading-relaxed">{warning} Số dư và lịch sử đơn hàng được giữ nguyên.</p>
        {change.error && <p role="alert" className="text-sm text-destructive">{change.error.message}</p>}
        <DialogFooter>
          <Button variant="toolbarSecondary" disabled={change.isPending} onClick={onClose}>Hủy</Button>
          <Button className="cursor-pointer" variant={row.isActive && kind === 'access' ? 'destructive' : 'toolbarPrimary'}
            disabled={change.isPending} onClick={() => change.mutate()}>{change.isPending ? 'Đang lưu…' : actionTitle(action)}</Button>
        </DialogFooter>
      </>}
    </DialogContent>
  </Dialog>;
}
