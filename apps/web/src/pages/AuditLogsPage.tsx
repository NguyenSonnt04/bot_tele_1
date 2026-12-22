import { Input } from '../components/ui/input';
import { botInput } from '../components/bot-control-styles';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Button } from '../components/ui/button';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  PageHeader,
  SurfaceCard,
} from '../components/ui';

interface AuditLogRow {
  id: number;
  action: string;
  targetType: string;
  targetId: string | null;
  metadataRedacted: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  actor: { id: number; username: string } | null;
  bot: { id: number; name: string } | null;
}

interface AuditResponse {
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  actions: string[];
  items: AuditLogRow[];
}

function actionTone(action: string): string {
  if (action.includes('DELETE') || action.includes('CANCEL')) {
    return 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400';
  }
  if (action.includes('REVEAL') || action.includes('EXPORT')) {
    return 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300';
  }
  if (action.includes('CREATE') || action.includes('CONFIRM') || action.includes('IMPORT')) {
    return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400';
  }
  return 'bg-neutral-100 text-[#55615d] dark:bg-white/[0.08] dark:text-slate-300';
}

export function AuditLogsPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';

  const [scope, setScope] = useState<'current' | 'all'>('all');
  const [actionFilter, setActionFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { data: me } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ isSuperAdmin: boolean }>('/auth/me'),
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['audit-logs', scope === 'current' ? botId : 'all', actionFilter, search, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '30',
      });
      if (scope === 'current' && botId) qs.set('bot_id', botId);
      if (actionFilter) qs.set('action', actionFilter);
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<AuditResponse>(`/admin/audit-logs?${qs.toString()}`);
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Nhật ký hệ thống (Audit Logs)"
        subtitle="Ghi nhận bất biến mọi thao tác nhạy cảm: xem rõ tài khoản, xuất CSV, chỉnh sửa Bot, xác nhận đơn và phân quyền."
      />

      <SurfaceCard className="p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-neutral-200 p-0.5 dark:bg-white/[0.06]">
          {[
            { id: 'all' as const, label: me?.isSuperAdmin ? 'Toàn hệ thống' : 'Các bot tôi sở hữu' },
            { id: 'current' as const, label: 'Chỉ Bot đang xem' },
          ].map((opt) => (
            <Button size="toolbar" variant="ghost"
              key={opt.id}
              type="button"
              onClick={() => {
                setScope(opt.id);
                setPage(1);
              }}
              className={`px-3 font-semibold cursor-pointer ${
                scope === opt.id
                  ? 'bg-white text-[#1c2220] shadow-2xs dark:bg-[#1d2724] dark:text-white'
                  : 'text-[#64706c] hover:text-[#1c2220] dark:text-slate-400'
              }`}
            >
              {opt.label}
            </Button>
          ))}
        </div>

        <Select value={actionFilter || 'all'} onValueChange={value => {
          setActionFilter(value === 'all' ? '' : value);
          setPage(1);
        }}>
          <SelectTrigger size="sm" aria-label="Hành động" className="sm:w-72"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tất cả hành động</SelectItem>
            {(data?.actions ?? []).map((act) => (
              <SelectItem key={act} value={act}>
                {act}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa39f]" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Tìm theo người thao tác, hành động, đối tượng..."
            className={`${botInput} pl-8.5`}
          />
        </div>

        <span className="text-xs text-[#64706c]">
          Tổng {data?.pagination.total ?? 0} bản ghi
        </span>
      </SurfaceCard>

      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3">Người thực hiện</th>
                <th className="px-4 py-3">Hành động</th>
                <th className="px-4 py-3">Bot / Đối tượng</th>
                <th className="px-4 py-3">Chi tiết (đã ẩn bí mật)</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Đang tải nhật ký...
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs">
                    {error instanceof Error ? error.message : 'Không thể tải nhật ký.'}
                  </td>
                </tr>
              ) : (data?.items.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Chưa có bản ghi nhật ký phù hợp.
                  </td>
                </tr>
              ) : (
                data?.items.map((log) => (
                  <tr
                    key={log.id}
                    className="border-t border-neutral-100 transition hover:bg-neutral-50 dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('vi-VN')}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-[#1c2220] dark:text-white whitespace-nowrap">
                      {log.actor?.username ?? 'Hệ thống'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${actionTone(log.action)}`}
                      >
                        {log.action}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                      <div>
                        {log.targetType}
                        {log.targetId ? ` #${log.targetId}` : ''}
                      </div>
                      {log.bot && (
                        <div className="text-[11px] text-[#8b9490]">
                          Bot #{log.bot.id} · {log.bot.name}
                        </div>
                      )}
                    </td>
                    <td className="max-w-md truncate px-4 py-3 font-mono text-[11px] text-[#55615d] dark:text-slate-300">
                      {log.metadataRedacted
                        ? JSON.stringify(log.metadataRedacted)
                        : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {(data?.pagination.totalPages ?? 1) > 1 && (
          <div className="flex items-center justify-between border-t border-neutral-200 px-4 py-3 text-xs text-[#64706c] dark:border-white/[0.07]">
            <span>
              Trang {data?.pagination.page} / {data?.pagination.totalPages}
            </span>
            <div className="space-x-1.5">
              <Button size="toolbar" variant="toolbarSecondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Trước
              </Button>
              <Button size="toolbar" variant="toolbarSecondary"
                disabled={page >= (data?.pagination.totalPages ?? 1)}
                onClick={() => setPage((p) => p + 1)}
              >
                Sau
              </Button>
            </div>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
