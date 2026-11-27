import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';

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
    return <div className="text-sm text-slate-500">Chọn Bot để xem Người dùng.</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Người dùng Bot</h1>
          <p className="text-sm text-slate-500">
            Tổng cộng {data?.pagination.total ?? 0} khách hàng đã tương tác với Bot.
          </p>
        </div>
        <button
          onClick={() => demoMutation.mutate()}
          disabled={demoMutation.isPending}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          Tạo user demo (test)
        </button>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm theo username, tên hoặc Telegram ID..."
          className="w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Telegram ID</th>
              <th className="px-4 py-3">Khách hàng</th>
              <th className="px-4 py-3">Số đơn</th>
              <th className="px-4 py-3">Tổng chi tiêu</th>
              <th className="px-4 py-3">Trạng thái Bot</th>
              <th className="px-4 py-3">Lần đầu vào</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                  Đang tải...
                </td>
              </tr>
            ) : (data?.items.length ?? 0) === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                  Chưa có người dùng nào.
                </td>
              </tr>
            ) : (
              data?.items.map((u) => (
                <tr key={u.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs text-slate-700">
                    {u.telegramUserId}
                  </td>
                  <td className="px-4 py-3 text-sm font-medium text-slate-900">
                    {u.username ? `@${u.username}` : '—'}{' '}
                    <span className="text-slate-500 font-normal">
                      ({u.firstName ?? ''})
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-700">{u.ordersCount}</td>
                  <td className="px-4 py-3 text-sm font-semibold text-slate-900">
                    {formatVnd(u.totalSpentVnd)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        u.isBlocked
                          ? 'bg-red-100 text-red-700'
                          : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {u.isBlocked ? 'Đã chặn bot' : 'Bình thường'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">
                    {new Date(u.firstSeenAt).toLocaleString('vi-VN')}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
