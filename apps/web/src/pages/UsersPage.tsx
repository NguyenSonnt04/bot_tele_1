import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, UserPlus } from 'lucide-react';
import { formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  BTN_SECONDARY,
  INPUT_CLS,
  PageHeader,
  SurfaceCard,
} from '../components/ui';

interface UserRow {
  id: number;
  telegramUserId: string;
  username: string | null;
  firstName: string | null;
  firstSeenAt: string;
  isBlocked: boolean;
  ordersCount: number;
  ticketsCount: number;
  totalSpentVnd: number;
}

export function UsersPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const qc = useQueryClient();
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['users', botId, search],
    queryFn: () => {
      const qs = new URLSearchParams({ bot_id: botId });
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<{ items: UserRow[]; pagination: { total: number } }>(
        `/admin/users?${qs.toString()}`,
      );
    },
    enabled: Boolean(botId),
  });

  const demoMutation = useMutation({
    mutationFn: () =>
      apiFetch('/admin/users/demo', {
        method: 'POST',
        body: JSON.stringify({ botId: Number(botId) }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  if (!botId) {
    return (
      <SurfaceCard className="p-8 text-center text-sm text-[#6d7878]">
        Chọn Bot để xem Khách hàng.
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Khách hàng"
        subtitle={`Tổng cộng ${data?.pagination.total ?? 0} khách hàng Telegram đã tương tác với Bot.`}
        actions={
          <button
            onClick={() => demoMutation.mutate()}
            disabled={demoMutation.isPending}
            className={BTN_SECONDARY}
          >
            <UserPlus className="h-4 w-4" />
            Tạo khách demo (test)
          </button>
        }
      />

      <SurfaceCard className="p-4">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9aa3a3]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo username, tên hoặc Telegram ID..."
            className={`${INPUT_CLS} pl-10`}
          />
        </div>
      </SurfaceCard>

      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-[#fafafa] text-[11px] font-medium uppercase tracking-wider text-[#6d7878] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Telegram ID</th>
                <th className="px-4 py-3">Khách hàng</th>
                <th className="px-4 py-3">Số đơn</th>
                <th className="px-4 py-3 text-right">Tổng chi tiêu</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Lần đầu vào</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#6d7878]">
                    Đang tải...
                  </td>
                </tr>
              ) : (data?.items.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#6d7878]">
                    Chưa có khách hàng nào.
                  </td>
                </tr>
              ) : (
                data?.items.map((u) => (
                  <tr
                    key={u.id}
                    className="border-t border-[#f2f2f2] transition hover:bg-[#fafafa] dark:border-white/[0.05] dark:hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3.5 font-mono text-xs text-[#6d7878]">
                      {u.telegramUserId}
                    </td>
                    <td className="px-4 py-3.5 text-sm font-medium text-[#252b31] dark:text-white">
                      {u.username ? `@${u.username}` : '—'}{' '}
                      <span className="font-normal text-[#6d7878]">
                        ({u.firstName ?? ''})
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-sm text-[#252b31] dark:text-slate-300">
                      {u.ordersCount}
                    </td>
                    <td className="px-4 py-3.5 text-right text-sm font-semibold text-[#252b31] dark:text-white">
                      {formatVnd(u.totalSpentVnd)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          u.isBlocked
                            ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                            : 'bg-[#e8f7ef] text-[#24945f] dark:bg-emerald-500/15 dark:text-emerald-400'
                        }`}
                      >
                        {u.isBlocked ? 'Đã chặn bot' : 'Hoạt động'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-[#6d7878]">
                      {new Date(u.firstSeenAt).toLocaleString('vi-VN')}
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
