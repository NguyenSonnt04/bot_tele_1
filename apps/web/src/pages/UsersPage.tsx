import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Filter,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { formatVnd } from '@bot/shared';
import { apiFetch } from '../lib/api';
import {
  BTN_ACCENT,
  BTN_PRIMARY,
  BTN_SECONDARY,
  INPUT_CLS,
  NoticeBanner,
  PageHeader,
  SELECT_CLS,
  SurfaceCard,
  ToggleSwitch,
} from '../components/ui';

interface UserRow {
  id: number;
  telegramUserId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  firstSeenAt: string;
  isBlocked: boolean;
  pointsBalance: number;
  ordersCount: number;
  ticketsCount: number;
  totalSpentVnd: number;
}

interface UsersListResponse {
  totalAllForBot: number;
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  items: UserRow[];
}

interface UserDetail {
  id: number;
  telegramUserId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  isBlocked: boolean;
  pointsBalance: number;
  orders: {
    id: number;
    orderCode: string;
    quantity: number;
    totalVnd: number;
    status: string;
    createdAt: string;
    product: { name: string };
  }[];
  tickets: {
    id: number;
    subject: string;
    status: string;
    createdAt: string;
  }[];
}

export function UsersPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const qc = useQueryClient();

  // Draft filter inputs
  const [telegramIdInput, setTelegramIdInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [statusInput, setStatusInput] = useState('');
  const [sortInput, setSortInput] = useState('');

  // Applied filters
  const [filters, setFilters] = useState({
    telegramId: '',
    name: '',
    username: '',
    isBlocked: '',
    sortBalance: '',
  });
  const [page, setPage] = useState(1);

  const [showImport, setShowImport] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [balanceDraft, setBalanceDraft] = useState('');
  const [notice, setNotice] = useState<{
    msg: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['users', botId, filters, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        bot_id: botId,
        page: String(page),
        pageSize: '30',
      });
      if (filters.telegramId) qs.set('telegram_id', filters.telegramId);
      if (filters.name) qs.set('name', filters.name);
      if (filters.username) qs.set('username', filters.username);
      if (filters.isBlocked) qs.set('is_blocked', filters.isBlocked);
      if (filters.sortBalance) qs.set('sort_balance', filters.sortBalance);
      return apiFetch<UsersListResponse>(`/admin/users?${qs.toString()}`);
    },
    enabled: Boolean(botId),
  });

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['user-detail', selectedUserId],
    queryFn: async () => {
      const res = await apiFetch<UserDetail>(`/admin/users/${selectedUserId}`);
      setBalanceDraft(String(res.pointsBalance));
      return res;
    },
    enabled: Boolean(selectedUserId),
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
      setNotice({ msg: 'Đã tạo 1 thành viên demo.', tone: 'success' });
    },
  });

  const importMutation = useMutation({
    mutationFn: () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        throw new Error('JSON không đúng cú pháp. Cần là mảng JSON [...].');
      }
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as { users?: unknown[] })?.users)
          ? (parsed as { users: unknown[] }).users
          : null;
      if (!list) {
        throw new Error('Dữ liệu phải là mảng JSON [...] hoặc { "users": [...] }');
      }
      return apiFetch<{ message: string }>('/admin/users/import-json', {
        method: 'POST',
        body: JSON.stringify({ botId: Number(botId), users: list }),
      });
    },
    onSuccess: (res) => {
      setShowImport(false);
      setJsonText('');
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setNotice({ msg: res.message, tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Lỗi nhập JSON',
        tone: 'error',
      }),
  });

  const updateUserMutation = useMutation({
    mutationFn: (payload: {
      id: number;
      body: { isBlocked?: boolean; pointsBalance?: number };
    }) =>
      apiFetch(`/admin/users/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload.body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['user-detail', selectedUserId] });
      setNotice({ msg: 'Đã cập nhật thông tin thành viên.', tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Lỗi cập nhật',
        tone: 'error',
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/admin/users/${id}`, { method: 'DELETE' }),
    onSuccess: (_res, id) => {
      if (selectedUserId === id) setSelectedUserId(null);
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setNotice({ msg: `Đã xoá thành viên #${id}.`, tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Không thể xoá thành viên',
        tone: 'error',
      }),
  });

  const applyFilter = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setFilters({
      telegramId: telegramIdInput.trim(),
      name: nameInput.trim(),
      username: usernameInput.trim(),
      isBlocked: statusInput,
      sortBalance: sortInput,
    });
  };

  const resetFilters = () => {
    setTelegramIdInput('');
    setNameInput('');
    setUsernameInput('');
    setStatusInput('');
    setSortInput('');
    setPage(1);
    setFilters({
      telegramId: '',
      name: '',
      username: '',
      isBlocked: '',
      sortBalance: '',
    });
  };

  if (!botId) {
    return (
      <SurfaceCard className="p-8 text-center text-sm text-[#64706c]">
        Chọn Bot để xem Người dùng Telegram.
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Người dùng Telegram"
        subtitle="Danh sách thành viên tương tác với bot, hỗ trợ lọc nhanh, nhập từ JSON và quản lý số dư."
        actions={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#e3e1db] bg-white px-3.5 py-2 text-xs font-medium text-[#64706c] dark:border-white/10 dark:bg-[#121816] dark:text-slate-300">
              Tổng số:{' '}
              <strong className="text-sm font-bold text-primary-600 dark:text-primary-400">
                {(data?.totalAllForBot ?? 0).toLocaleString('en-US')}
              </strong>{' '}
              thành viên
            </span>
            <button
              type="button"
              onClick={() => demoMutation.mutate()}
              disabled={demoMutation.isPending}
              className={BTN_SECONDARY}
            >
              <UserPlus className="h-4 w-4" />
              Thêm demo
            </button>
            <button
              type="button"
              onClick={() => setShowImport((v) => !v)}
              className={BTN_ACCENT}
            >
              <Upload className="h-4 w-4" />
              Nhập user từ JSON
            </button>
          </>
        }
      />

      {notice && (
        <NoticeBanner
          message={notice.msg}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      )}

      {/* Import JSON Panel */}
      {showImport && (
        <SurfaceCard className="p-5 border-primary-200 dark:border-primary-500/30 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#1c2220] dark:text-white">
                Nhập danh sách thành viên từ JSON
              </h2>
              <p className="text-xs text-[#64706c] dark:text-slate-400">
                Hỗ trợ mảng JSON dạng{' '}
                <code className="font-mono">
                  {`[{"telegram_user_id": 6246958481, "first_name": "Le Nhi", "username": "nhilt12"}]`}
                </code>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="rounded-lg p-1 text-[#64706c] hover:bg-[#f4f3ee] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <textarea
            rows={5}
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder={`[\n  { "telegram_user_id": 6246958481, "first_name": "Le Nhi", "username": "nhilt12" }\n]`}
            className={`${INPUT_CLS} font-mono text-xs`}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className={BTN_SECONDARY}
            >
              Huỷ
            </button>
            <button
              type="button"
              disabled={!jsonText.trim() || importMutation.isPending}
              onClick={() => importMutation.mutate()}
              className={BTN_ACCENT}
            >
              {importMutation.isPending ? 'Đang nhập...' : 'Xác nhận nhập'}
            </button>
          </div>
        </SurfaceCard>
      )}

      {/* Compact 1-Row Multi-Filter Card */}
      <SurfaceCard className="p-4">
        <form
          onSubmit={applyFilter}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 items-end"
        >
          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-400">
              Telegram ID
            </label>
            <input
              value={telegramIdInput}
              onChange={(e) => setTelegramIdInput(e.target.value)}
              placeholder="Telegram ID..."
              className={INPUT_CLS}
            />
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-400">
              Tên (first_name)
            </label>
            <input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Tên..."
              className={INPUT_CLS}
            />
          </div>

          <div className="lg:col-span-3">
            <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-400">
              Username
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#96a09c]" />
              <input
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="Username..."
                className={`${INPUT_CLS} pl-9`}
              />
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-400">
              Trạng thái
            </label>
            <select
              value={statusInput}
              onChange={(e) => setStatusInput(e.target.value)}
              className={`${SELECT_CLS} w-full`}
            >
              <option value="">Tất cả</option>
              <option value="false">Hoạt động</option>
              <option value="true">Đã chặn bot</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-[#64706c] dark:text-slate-400">
              Sắp xếp số dư
            </label>
            <select
              value={sortInput}
              onChange={(e) => setSortInput(e.target.value)}
              className={`${SELECT_CLS} w-full`}
            >
              <option value="">Mặc định</option>
              <option value="desc">Cao → Thấp</option>
              <option value="asc">Thấp → Cao</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 lg:col-span-1">
            <button
              type="submit"
              className="inline-flex h-[42px] flex-1 items-center justify-center gap-1 rounded-xl bg-primary-500 px-3 text-xs font-semibold text-white transition hover:bg-primary-600 cursor-pointer"
              title="Áp dụng bộ lọc"
            >
              <Filter className="h-3.5 w-3.5" />
              Lọc
            </button>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border border-[#e3e1db] bg-white text-[#64706c] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 cursor-pointer"
              title="Reset bộ lọc"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      </SurfaceCard>

      {/* Clean Full-Width Table */}
      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-[#faf9f6] text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">Telegram ID</th>
                <th className="px-4 py-3">Tên</th>
                <th className="px-4 py-3">Username</th>
                <th className="px-4 py-3">Số dư</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Ngày tham gia</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-[#64706c]">
                    Đang tải danh sách thành viên...
                  </td>
                </tr>
              ) : (data?.items.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-[#64706c]">
                    Không tìm thấy thành viên nào.
                  </td>
                </tr>
              ) : (
                data?.items.map((u) => {
                  const fullName =
                    [u.firstName, u.lastName].filter(Boolean).join(' ') || '—';
                  return (
                    <tr
                      key={u.id}
                      className="border-t border-[#f0eee9] text-sm transition hover:bg-[#faf9f6] dark:border-white/[0.05] dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3 font-mono text-xs text-[#64706c]">
                        {u.id}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-medium text-[#1c2220] dark:text-slate-200">
                        {u.telegramUserId}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#1c2220] dark:text-white">
                        {fullName}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#64706c] dark:text-slate-300">
                        {u.username ? `@${u.username}` : '—'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-xs font-semibold text-[#1c2220] dark:text-white">
                          {formatVnd(u.pointsBalance)}
                        </div>
                        {u.ordersCount > 0 && (
                          <div className="text-[11px] text-[#64706c]">
                            {u.ordersCount} đơn · {formatVnd(u.totalSpentVnd)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            u.isBlocked
                              ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                              : 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                          }`}
                        >
                          {u.isBlocked ? 'Đã chặn' : 'Hoạt động'}
                        </span>
                      </td>
                      <td
                        className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap"
                        title={new Date(u.firstSeenAt).toLocaleString('vi-VN')}
                      >
                        {new Date(u.firstSeenAt).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedUserId(u.id)}
                            className="rounded-lg bg-primary-50 px-2.5 py-1 text-xs font-semibold text-primary-700 transition hover:bg-primary-100 dark:bg-primary-500/15 dark:text-primary-300 cursor-pointer"
                          >
                            Chi tiết
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Xoá thành viên ${fullName} (${u.telegramUserId})?`,
                                )
                              ) {
                                deleteMutation.mutate(u.id);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-xs font-medium text-red-600 transition hover:bg-red-50 dark:border-red-500/20 dark:text-red-400 dark:hover:bg-red-500/10 cursor-pointer"
                            title="Xoá thành viên"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Xoá
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {(data?.pagination.totalPages ?? 1) > 1 && (
          <div className="flex items-center justify-between border-t border-[#f0eee9] px-4 py-3 text-xs text-[#64706c] dark:border-white/[0.07]">
            <span>
              Trang {data?.pagination.page} / {data?.pagination.totalPages} (hiển thị{' '}
              {data?.items.length} / {data?.pagination.total})
            </span>
            <div className="space-x-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg border border-[#e3e1db] px-3 py-1 disabled:opacity-40 cursor-pointer"
              >
                Trước
              </button>
              <button
                disabled={page >= (data?.pagination.totalPages ?? 1)}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-[#e3e1db] px-3 py-1 disabled:opacity-40 cursor-pointer"
              >
                Sau
              </button>
            </div>
          </div>
        )}
      </SurfaceCard>

      {/* User Detail Slide-Over Drawer */}
      {selectedUserId && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/30 backdrop-blur-xs"
            onClick={() => setSelectedUserId(null)}
          />
          <div className="relative z-10 flex h-full w-full max-w-lg flex-col bg-white shadow-2xl dark:bg-[#121816]">
            <div className="flex items-center justify-between border-b border-[#eceae4] px-5 py-4 dark:border-white/[0.08]">
              <div>
                <h2 className="text-base font-bold text-[#1c2220] dark:text-white">
                  Chi tiết thành viên #{selectedUserId}
                </h2>
                <p className="text-xs text-[#64706c] dark:text-slate-400">
                  {detail?.username ? `@${detail.username}` : 'Chưa có username'} · ID{' '}
                  {detail?.telegramUserId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                className="rounded-lg p-1.5 text-[#64706c] hover:bg-[#f4f3ee] dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="thin-scroll flex-1 space-y-5 overflow-y-auto p-5">
              {detailLoading || !detail ? (
                <div className="text-sm text-[#64706c]">Đang tải chi tiết...</div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#eceae4] bg-[#faf9f6] p-4 text-xs dark:border-white/[0.07] dark:bg-white/[0.03]">
                    <div>
                      <div className="text-[#64706c]">Họ tên</div>
                      <div className="mt-0.5 font-semibold text-[#1c2220] dark:text-white">
                        {[detail.firstName, detail.lastName].filter(Boolean).join(' ') || '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#64706c]">Ngày tham gia</div>
                      <div className="mt-0.5 font-semibold text-[#1c2220] dark:text-white">
                        {new Date(detail.firstSeenAt).toLocaleString('vi-VN')}
                      </div>
                    </div>
                    <div className="col-span-2 flex items-center justify-between border-t border-[#e6e4de] pt-3 dark:border-white/[0.07]">
                      <span className="font-medium text-[#1c2220] dark:text-slate-200">
                        Trạng thái hoạt động (không bị chặn bot)
                      </span>
                      <ToggleSwitch
                        checked={!detail.isBlocked}
                        onChange={() =>
                          updateUserMutation.mutate({
                            id: detail.id,
                            body: { isBlocked: !detail.isBlocked },
                          })
                        }
                      />
                    </div>
                  </div>

                  {/* Balance Update */}
                  <div className="space-y-2 rounded-xl border border-[#eceae4] p-4 dark:border-white/[0.08]">
                    <div className="text-xs font-semibold text-[#1c2220] dark:text-white">
                      Số dư tài khoản (VND / Điểm thưởng)
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={0}
                        value={balanceDraft}
                        onChange={(e) => setBalanceDraft(e.target.value)}
                        className={INPUT_CLS}
                      />
                      <button
                        type="button"
                        disabled={updateUserMutation.isPending}
                        onClick={() =>
                          updateUserMutation.mutate({
                            id: detail.id,
                            body: { pointsBalance: Number(balanceDraft) || 0 },
                          })
                        }
                        className={BTN_PRIMARY}
                      >
                        Lưu
                      </button>
                    </div>
                  </div>

                  {/* Recent Orders */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#64706c]">
                      Đơn hàng gần đây ({detail.orders.length})
                    </div>
                    {detail.orders.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#e3e1db] p-4 text-center text-xs text-[#64706c]">
                        Chưa phát sinh đơn hàng nào.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#f0eee9] rounded-xl border border-[#eceae4] dark:divide-white/[0.06] dark:border-white/[0.08]">
                        {detail.orders.map((o) => (
                          <div
                            key={o.id}
                            className="flex items-center justify-between px-3.5 py-2.5 text-xs"
                          >
                            <div>
                              <span className="font-mono font-semibold text-[#1c2220] dark:text-white">
                                {o.orderCode}
                              </span>
                              <div className="text-[#64706c]">
                                {o.product.name} ×{o.quantity}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="font-semibold text-[#1c2220] dark:text-white">
                                {formatVnd(o.totalVnd)}
                              </div>
                              <div className="text-[11px] text-primary-600">{o.status}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
