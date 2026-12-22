import { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const states = {
  active: 'Hoạt động', disabled: 'Đã khóa', blocked: 'Bị chặn', paused: 'Bot đang tắt', no_key: 'Chưa có key',
};
export type Status = keyof typeof states;
export type Tab = 'overview' | 'orders' | 'transactions' | 'api';
export type Money = number | string;
export type Partner = {
  id: number; name: string; walletBalanceVnd: Money; sharedWallet: boolean;
  isActive: boolean; lastUsedAt: string | null; orderCount: number;
};
export type Row = Partner & {
  status: Status; fullName: string | null; username: string | null; telegramId: string | null;
};
export type Directory = {
  endpoint: string; docsUrl: string; pageSize: number; matched: number; partners: Row[];
  summary: { total: number; active: number; ordersToday: number; revenueTodayVnd: Money };
};
export type PartnerDetail = Partner & {
  legacyBalanceVnd: Money; createdAt: string; botActive: boolean; spentVnd: Money;
  tokens: { tokenPrefix: string; createdAt: string; lastUsedAt: string | null; expiresAt: string | null }[];
  telegram: { id: string; fullName: string | null; username: string | null; adminBlocked: boolean } | null;
};

const dates = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
export const dateTime = (value: string) => dates.format(new Date(value));
export const money = (amount: Money) => BigInt(amount).toLocaleString('vi-VN') + 'đ';

export function Activity({ value }: { value: string | null }) {
  if (!value) return <span className="text-muted-foreground">Chưa sử dụng</span>;
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  return <time title={dateTime(value)} dateTime={value}>{minutes < 1 ? 'Vừa xong' : minutes < 60 ? minutes + ' phút trước'
    : minutes < 1440 ? Math.floor(minutes / 60) + ' giờ trước' : dateTime(value)}</time>;
}

export function displayName(row: Row) {
  return row.fullName || (row.username ? '@' + row.username : row.telegramId ? 'Telegram ' + row.telegramId : row.name);
}

export function Identity({ row }: { row: Row }) {
  const title = displayName(row);
  const initials = row.fullName || !row.telegramId ? title.trim().split(/\s+/).slice(0, 2).map(s => s[0]).join('')
    : row.username?.slice(0, 2) || 'TG';
  return <span className="flex min-w-0 items-center gap-3 text-left">
    <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-50 text-sm font-semibold uppercase text-primary-600 dark:bg-primary-500/20 dark:text-primary-300">{initials}</span>
    <span className="min-w-0">
      <span className="block truncate text-sm font-semibold" title={title}>{title}</span>
      <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">
        {row.username && row.fullName && '@' + row.username + ' · '}{row.telegramId && (row.username || row.fullName) && row.telegramId + ' · '}#{row.id}
      </span>
    </span>
  </span>;
}

export function StatusBadge({ status }: { status: Status }) {
  const color = status === 'active' ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/20 dark:text-primary-300'
    : status === 'blocked' ? 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300'
    : status === 'no_key' ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300'
    : 'bg-muted text-muted-foreground';
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${color}`}>
    <span className="size-1.5 rounded-full bg-current" />{states[status]}
  </span>;
}

export function CopyButton({ value, label = 'Sao chép' }: { value: string; label?: string }) {
  const [result, setResult] = useState('');
  return <Button variant="toolbarSecondary" size="toolbar" type="button" onClick={async () => {
    try { await navigator.clipboard.writeText(value); setResult('Đã sao chép'); }
    catch { setResult('Hãy sao chép thủ công'); }
    window.setTimeout(() => setResult(''), 2200);
  }}>{result === 'Đã sao chép' ? <Check /> : <Copy />}<span aria-live="polite">{result || label}</span></Button>;
}

export function Pager({ page, more, onPage, total }: {
  page: number; more: boolean; onPage: (page: number) => void; total?: number;
}) {
  return <div className="flex items-center gap-2 text-xs">
    <Button size="icon-sm" variant="toolbarSecondary" aria-label="Trang trước" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft /></Button>
    <span className="tabular-nums">Trang {page}{total !== undefined && ' / ' + total}</span>
    <Button size="icon-sm" variant="toolbarSecondary" aria-label="Trang sau" disabled={!more} onClick={() => onPage(page + 1)}><ChevronRight /></Button>
  </div>;
}
