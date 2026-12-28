import { Textarea } from '../components/ui/textarea';
import { botField, botInput } from '../components/bot-control-styles';
import { Button } from '../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Input } from '../components/ui/input';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Download,
  Filter,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatVnd } from '@bot/shared';
import { apiDownloadCsv, apiFetch } from '../lib/api';
import {
  Modal,
  NoticeBanner,
  PageHeader,
  QueryFailure,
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
  groupId: string | number | null;
  priceGroups: { id: string | number; name: string }[] | null;
  id: number;
  telegramUserId: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  isBlocked: boolean;
  telegramBlocked: boolean;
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

function PriceGroupEditor({ user, pending, save }: { user: UserDetail; pending: boolean; save: (name: string) => void }) {
  const groups = user.priceGroups ?? [];
  const current = user.groupId == null ? 'default' : String(user.groupId);
  const [selected, setSelected] = useState(current);
  const [name, setName] = useState('');
  const next = selected === 'new' ? name.trim() : groups.find(g => String(g.id) === selected)?.name ?? '';
  return <section className="space-y-2 rounded-xl border border-border p-4">
    <label className="text-xs font-semibold" htmlFor="price-group">Nhóm giá của khách</label>
    <div className="flex flex-wrap items-center gap-2">
      <Select value={selected} onValueChange={setSelected} disabled={pending}>
        <SelectTrigger id="price-group" className="min-w-40 flex-1"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="default">Khách hàng</SelectItem>
          {groups.map(g => <SelectItem key={g.id} value={String(g.id)}>{g.name}</SelectItem>)}
          <SelectItem value="new">Tạo nhóm mới</SelectItem>
        </SelectContent>
      </Select>
      {selected === 'new' && <Input aria-label="Tên nhóm mới" className={`${botInput} min-w-36 flex-1`} maxLength={64}
        placeholder="Tên nhóm mới" value={name} onChange={e => setName(e.target.value)} />}
      <Button type="button" size="toolbar" variant="toolbarPrimary" disabled={pending || selected === current || (selected !== 'default' && !next) || next === 'Khách hàng'}
        onClick={() => save(next)}>Lưu nhóm</Button>
    </div>
    <p className="text-xs text-muted-foreground">Đặt giá riêng cho nhóm trong phần chỉnh sửa sản phẩm. Đơn đã tạo giữ nguyên giá.</p>
  </section>;
}

type BalanceChange = { pointsBalance: number; expectedBalance: number; requestId: string;
  kind: 'ADJUSTMENT' | 'GIFT'; reason: string; evidence: string };

function BalanceEditor({ balance, pending, save }: {
  balance: number;
  pending: boolean;
  save: (change: BalanceChange) => void;
}) {
  const [draft, setDraft] = useState(String(balance));
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [kind, setKind] = useState<BalanceChange['kind']>('ADJUSTMENT');
  const [requestId] = useState(() => crypto.randomUUID());
  const amount = Number(draft);
  const valid = /^\d+$/.test(draft) && Number.isSafeInteger(amount) && Number.isSafeInteger(balance);
  return (
    <>
      <div className="flex gap-2">
        <Input className={botInput} inputMode="numeric" aria-label="Số dư mới" value={draft} disabled={pending}
          onChange={event => setDraft(event.target.value)} aria-invalid={!valid} />
        <Button size="toolbar" variant="toolbarPrimary" type="button"
          disabled={pending || !valid || amount === balance || reason.trim().length < 5 || evidence.trim().length < 3 || (amount < balance && kind === 'GIFT')}
          onClick={() => save({ pointsBalance: amount, expectedBalance: balance, requestId, kind,
            reason: reason.trim(), evidence: evidence.trim() })}>
          Lưu
        </Button>
      </div>
      {amount !== balance && <div className="grid gap-2 text-xs">
        <p className="text-muted-foreground">Để nạp từ ngân hàng, chọn biên lai trong Lịch sử giao dịch. Chỉ dùng mục này cho sai lệch hoặc quà tặng.</p>
        <Select value={kind} disabled={pending} onValueChange={v => setKind(v as BalanceChange['kind'])}>
          <SelectTrigger aria-label="Loại điều chỉnh"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="ADJUSTMENT">Điều chỉnh sai lệch</SelectItem>
            <SelectItem value="GIFT" disabled={amount < balance}>Tặng tiền</SelectItem></SelectContent>
        </Select>
        <label>Lý do điều chỉnh<Input className={botInput} disabled={pending} value={reason} maxLength={500}
          placeholder="Ít nhất 5 ký tự" onChange={event => setReason(event.target.value)} /></label>
        <label>Mã chứng từ<Input className={botInput} disabled={pending} value={evidence} maxLength={100}
          placeholder="Chỉ nhập mã tham chiếu" onChange={event => setEvidence(event.target.value)} /></label>
        {valid && <p>{formatVnd(balance)} → {formatVnd(amount)}</p>}
      </div>}
      {!valid && <p className="text-xs text-destructive">Nhập số nguyên từ 0 đến {Number.MAX_SAFE_INTEGER}.</p>}
    </>
  );
}

export function UsersPage() {
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id') ?? '';
  const qc = useQueryClient();

  const [telegramIdInput, setTelegramIdInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [statusInput, setStatusInput] = useState('');
  const [sortInput, setSortInput] = useState('');

  const [filters, setFilters] = useState({
    telegramId: '',
    name: '',
    username: '',
    isBlocked: '',
    sortBalance: '',
  });
  const [page, setPage] = useState(1);

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{
    msg: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);
  const [filterFeedback, setFilterFeedback] = useState<
    'idle' | 'applying' | 'done'
  >('idle');
  const filterFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const { data, isLoading, isFetching, isPlaceholderData, refetch, error } = useQuery({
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
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === botId ? previousData : undefined,
  });

  const displayedTotal = error ? null : data?.totalAllForBot ?? null;

  useEffect(() => {
    if (filterFeedback !== 'applying' || isFetching) return;
    if (error) { setFilterFeedback('idle'); return; }

    const doneDelay = setTimeout(() => {
      setFilterFeedback('done');
      if (filterFeedbackTimerRef.current) {
        clearTimeout(filterFeedbackTimerRef.current);
      }
      filterFeedbackTimerRef.current = setTimeout(() => {
        setFilterFeedback('idle');
      }, 900);
    }, 120);

    return () => clearTimeout(doneDelay);
  }, [filterFeedback, isFetching, error]);

  useEffect(() => {
    return () => {
      if (filterFeedbackTimerRef.current) {
        clearTimeout(filterFeedbackTimerRef.current);
      }
    };
  }, []);

  const { data: detail, isLoading: detailLoading, error: detailError, refetch: retryDetail, isFetching: fetchingDetail } = useQuery({
    queryKey: ['user-detail', selectedUserId],
    queryFn: () => apiFetch<UserDetail>(`/admin/users/${selectedUserId}`),
    enabled: Boolean(selectedUserId),
  });

  const items = error ? [] : data?.items ?? [];
  const allVisibleSelected =
    items.length > 0 && items.every((u) => selectedIds.includes(u.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((u) => u.id));
    }
  };

  const toggleOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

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
      body: { groupName: string } | { isBlocked: boolean } | BalanceChange;
    }) =>
      apiFetch(`/admin/users/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload.body),
      }),
    onSettled: async (_result, _error, { id }) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['users'] }),
        qc.invalidateQueries({ queryKey: ['user-detail', id] }),
        qc.invalidateQueries({ queryKey: ['partner-api', botId] }),
        qc.invalidateQueries({ queryKey: ['price-groups'] }),
      ]);
    },
    onSuccess: () => {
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
      setSelectedIds((prev) => prev.filter((x) => x !== id));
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

  const bulkDeleteMutation = useMutation({
    mutationFn: (ids: number[]) =>
      apiFetch<{ message: string }>('/admin/users/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ botId: Number(botId), ids }),
      }),
    onSuccess: (res) => {
      setSelectedIds([]);
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setNotice({ msg: res.message, tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Lỗi xoá hàng loạt',
        tone: 'error',
      }),
  });

  const activeFilterCount = useMemo(
    () => Object.values(filters).filter(Boolean).length,
    [filters],
  );

  const hasPendingFilterChanges =
    telegramIdInput.trim() !== filters.telegramId ||
    nameInput.trim() !== filters.name ||
    usernameInput.trim() !== filters.username ||
    statusInput !== filters.isBlocked ||
    sortInput !== filters.sortBalance;

  const applyFilter = (e: FormEvent) => {
    e.preventDefault();
    const nextFilters = {
      telegramId: telegramIdInput.trim(),
      name: nameInput.trim(),
      username: usernameInput.trim(),
      isBlocked: statusInput,
      sortBalance: sortInput,
    };
    const isUnchanged =
      page === 1 &&
      nextFilters.telegramId === filters.telegramId &&
      nextFilters.name === filters.name &&
      nextFilters.username === filters.username &&
      nextFilters.isBlocked === filters.isBlocked &&
      nextFilters.sortBalance === filters.sortBalance;

    if (filterFeedbackTimerRef.current) {
      clearTimeout(filterFeedbackTimerRef.current);
      filterFeedbackTimerRef.current = null;
    }
    setFilterFeedback('applying');
    setSelectedIds([]);

    if (isUnchanged) {
      void refetch();
      return;
    }

    setPage(1);
    setFilters(nextFilters);
  };

  const resetFilters = () => {
    if (filterFeedbackTimerRef.current) {
      clearTimeout(filterFeedbackTimerRef.current);
      filterFeedbackTimerRef.current = null;
    }
    setFilterFeedback('idle');
    setTelegramIdInput('');
    setNameInput('');
    setUsernameInput('');
    setStatusInput('');
    setSortInput('');
    setPage(1);
    setSelectedIds([]);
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
    <div className="space-y-3.5">
      <PageHeader
        title="Người dùng Telegram"
        subtitle="Danh sách thành viên tương tác với bot, hỗ trợ lọc nhanh, nhập từ JSON và xoá hàng loạt."
        actions={
          <>
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 text-xs text-[#64706c] dark:border-white/10 dark:bg-[#121816] dark:text-slate-300">
              <span>Tổng:</span>
              {displayedTotal !== null ? (
                <strong className="font-bold tabular-nums text-primary-600 dark:text-primary-400">
                  {displayedTotal.toLocaleString('en-US')}
                </strong>
              ) : isLoading ? (
                <span
                  aria-label="Đang tải tổng thành viên"
                  className="inline-block h-3.5 w-6 animate-pulse rounded bg-[#e8e6e0] dark:bg-white/10"
                />
              ) : (
                <strong className="font-bold text-[#96a09c] dark:text-slate-500">
                  —
                </strong>
              )}
            </span>
            <Button size="toolbar" variant="toolbarSecondary"
              type="button"
              onClick={() =>
                apiDownloadCsv(
                  `/admin/exports/users.csv?bot_id=${botId}`,
                  `users-bot-${botId}.csv`,
                ).catch((err) =>
                  setNotice({
                    msg: err instanceof Error ? err.message : 'Lỗi xuất CSV',
                    tone: 'error',
                  }),
                )
              }
            >
              <Download className="h-3.5 w-3.5" />
              Xuất CSV
            </Button>
            <Button size="toolbar" variant="toolbarPrimary"
              type="button"
              onClick={() => setShowImport((v) => !v)}
            >
              <Upload className="h-3.5 w-3.5" />
              Nhập JSON
            </Button>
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

      {/* Import JSON Animated Modal */}
      <Modal
        open={showImport}
        onClose={() => setShowImport(false)}
        title="Nhập thành viên từ JSON"
        subtitle="Tự động thêm mới hoặc cập nhật thông tin theo Telegram ID."
        icon={<Upload className="h-4.5 w-4.5" />}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <span className="text-[11px] text-[#8b9490]">Tối đa 20.000 dòng / lần</span>
            <div className="flex items-center gap-2">
              <Button size="toolbar" variant="toolbarSecondary"
                type="button"
                onClick={() => setShowImport(false)}
              >
                Huỷ
              </Button>
              <Button size="toolbar" variant="toolbarPrimary"
                type="button"
                disabled={!jsonText.trim() || importMutation.isPending}
                onClick={() => importMutation.mutate()}
              >
                {importMutation.isPending ? 'Đang nhập...' : 'Xác nhận nhập'}
              </Button>
            </div>
          </>
        }
      >
        <div className="space-y-2.5">
          <p className="text-xs text-[#64706c] dark:text-slate-400">
            Nhập mảng JSON. Mỗi phần tử cần có <code>telegram_user_id</code>, <code>telegramUserId</code> hoặc <code>id</code>. Có thể thêm <code>first_name</code> và <code>username</code>.
          </p>
          <Textarea
            rows={6}
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder="Dán danh sách khách hàng dạng JSON"
            className={`${botField} field-sizing-fixed font-mono`}
          />
        </div>
      </Modal>

      {/* Slim Compact 1-Row Filter Bar */}
      <SurfaceCard className="px-3.5 py-3">
        <form
          onSubmit={applyFilter}
          className="grid grid-cols-2 items-end gap-2.5 sm:grid-cols-3 xl:grid-cols-[1fr_1fr_1.5fr_1fr_1fr_auto]"
        >
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64706c] dark:text-slate-400">
              Telegram ID
            </label>
            <Input
              value={telegramIdInput}
              onChange={(e) => setTelegramIdInput(e.target.value)}
              placeholder="ID..."
              className={botInput}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64706c] dark:text-slate-400">
              Tên
            </label>
            <Input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Tên..."
              className={botInput}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#64706c] dark:text-slate-400">
              Username
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#96a09c]" />
              <Input
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="@username..."
                className={`${botInput} pl-8`}
              />
            </div>
          </div>

          <div>
            <label htmlFor="user-status" className="mb-1 block text-xs font-semibold text-[#64706c] dark:text-slate-400">
              Trạng thái
            </label>
            <Select value={statusInput || 'all'} onValueChange={value => setStatusInput(value === 'all' ? '' : value)}>
              <SelectTrigger size="sm" id="user-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Tất cả</SelectItem>
                <SelectItem value="false">Hoạt động</SelectItem>
                <SelectItem value="true">Đã chặn</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label htmlFor="user-balance-sort" className="mb-1 block text-xs font-semibold text-[#64706c] dark:text-slate-400">
              Số dư
            </label>
            <Select value={sortInput || 'default'} onValueChange={value => setSortInput(value === 'default' ? '' : value)}>
              <SelectTrigger size="sm" id="user-balance-sort"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="default">Mặc định</SelectItem>
                <SelectItem value="desc">Cao → Thấp</SelectItem>
                <SelectItem value="asc">Thấp → Cao</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex h-8.5 items-center gap-1.5">
            <Button size="toolbar" variant="toolbarPrimary"
              type="submit"
              disabled={filterFeedback === 'applying' && isFetching}
              className={`relative flex-1 duration-150 active:scale-[0.95] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-[#121816] cursor-pointer disabled:opacity-80 ${
                filterFeedback === 'done'
                  ? 'bg-emerald-600 hover:bg-emerald-600'
                  : ''
              } ${
                hasPendingFilterChanges
                  ? 'ring-2 ring-primary-500/35 ring-offset-1 dark:ring-offset-[#121816]'
                  : ''
              }`}
              title={
                hasPendingFilterChanges
                  ? 'Nhấn để áp dụng bộ lọc mới'
                  : 'Lọc danh sách'
              }
            >
              {filterFeedback === 'applying' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : filterFeedback === 'done' ? (
                <Check className="animate-check-pop h-3.5 w-3.5" />
              ) : (
                <Filter className="h-3 w-3" />
              )}
              <span>Lọc</span>
              {activeFilterCount > 0 && (
                <span className="pointer-events-none absolute -top-1.5 -right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#1c2220] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white dark:bg-primary-300 dark:text-[#0b1311] dark:ring-[#121816]">
                  {activeFilterCount}
                </span>
              )}
            </Button>
            <Button size="icon-sm" variant="toolbarSecondary"
              type="button"
              onClick={resetFilters}
              className={`group duration-150 active:scale-[0.94] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/35 cursor-pointer ${
                activeFilterCount > 0 || hasPendingFilterChanges
                  ? 'border-primary-300 bg-primary-50/70 text-primary-700 hover:bg-primary-100/70 dark:border-primary-500/30 dark:bg-primary-500/10 dark:text-primary-300'
                  : 'border-neutral-200 bg-white text-[#64706c] hover:bg-neutral-100 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300'
              }`}
              title="Đặt lại bộ lọc"
            >
              <RotateCcw className="h-3.5 w-3.5 transition-transform duration-200 group-active:-rotate-90" />
            </Button>
          </div>
        </form>
      </SurfaceCard>

      {/* Bulk Selection Action Bar (appears whenever >= 1 user checked) */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50/80 px-4 py-2 text-xs dark:border-red-500/25 dark:bg-red-500/10">
          <span className="font-semibold text-red-700 dark:text-red-300">
            Đã chọn {selectedIds.length} thành viên
          </span>
          <div className="flex items-center gap-2">
            <Button size="toolbar" variant="toolbarSecondary"
              type="button"
              onClick={() => setSelectedIds([])}
              className="border-red-200 text-[#64706c] hover:bg-red-50 dark:bg-transparent dark:text-slate-300"
            >
              Bỏ chọn
            </Button>
            <Button size="toolbar" variant="destructive"
              type="button"
              disabled={bulkDeleteMutation.isPending || deleteMutation.isPending || !!error || isPlaceholderData}
              onClick={() => {
                if (
                  window.confirm(
                    `Xoá ${selectedIds.length} thành viên đã chọn? Thành viên có số dư, nạp ví, đơn hàng hoặc ticket sẽ được giữ lại.`,
                  )
                ) {
                  bulkDeleteMutation.mutate(selectedIds);
                }
              }}
              className="px-3 font-semibold cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Xoá đã chọn ({selectedIds.length})
            </Button>
          </div>
        </div>
      )}

      {/* Clean Full-Width Table with Checkboxes */}
      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="w-10 px-3.5 py-2.5 text-center">
                  <input
                    type="checkbox"
                    disabled={isPlaceholderData || !items.length}
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    aria-label="Chọn tất cả"
                    className="h-3.5 w-3.5 rounded accent-primary-500 cursor-pointer"
                  />
                </th>
                <th className="px-3 py-2.5">#</th>
                <th className="px-3 py-2.5">Telegram ID</th>
                <th className="px-3 py-2.5">Tên</th>
                <th className="px-3 py-2.5">Username</th>
                <th className="px-3 py-2.5">Số dư</th>
                <th className="px-3 py-2.5">Trạng thái</th>
                <th className="px-3 py-2.5">Ngày tham gia</th>
                <th className="px-4 py-2.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody
              className={
                isPlaceholderData ? 'opacity-60 transition-opacity' : undefined
              }
            >
              {error ? (
                <tr><td colSpan={9} className="px-4"><QueryFailure error={error} retry={() => refetch()} busy={isFetching} /></td></tr>
              ) : isLoading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-sm text-[#64706c]">
                    Đang tải danh sách thành viên...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-sm text-[#64706c]">
                    Không tìm thấy thành viên nào.
                  </td>
                </tr>
              ) : (
                items.map((u) => {
                  const checked = selectedIds.includes(u.id);
                  const fullName =
                    [u.firstName, u.lastName].filter(Boolean).join(' ') || '—';
                  return (
                    <tr
                      key={u.id}
                      className={`border-t border-neutral-100 text-sm transition dark:border-white/[0.05] ${
                        checked
                          ? 'bg-primary-50/50 dark:bg-primary-500/10'
                          : 'hover:bg-neutral-50 dark:hover:bg-white/[0.02]'
                      }`}
                    >
                      <td className="px-3.5 py-2.5 text-center">
                        <input
                          type="checkbox"
                          disabled={isPlaceholderData}
                          checked={checked}
                          onChange={() => toggleOne(u.id)}
                          aria-label={`Chọn ${fullName}`}
                          className="h-3.5 w-3.5 rounded accent-primary-500 cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-[#64706c]">
                        {u.id}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs font-medium text-[#1c2220] dark:text-slate-200">
                        {u.telegramUserId}
                      </td>
                      <td className="px-3 py-2.5 text-[13px] font-medium text-[#1c2220] dark:text-white">
                        {fullName}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-[#64706c] dark:text-slate-300">
                        {u.username ? `@${u.username}` : '—'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="text-xs font-semibold text-[#1c2220] dark:text-white">
                          {formatVnd(u.pointsBalance)}
                        </div>
                        {u.ordersCount > 0 && (
                          <div className="text-[11px] text-[#64706c]">
                            {u.ordersCount} đơn · {formatVnd(u.totalSpentVnd)}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            u.isBlocked
                              ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                              : 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                          }`}
                        >
                          {u.isBlocked ? 'Đã chặn' : 'Hoạt động'}
                        </span>
                      </td>
                      <td
                        className="px-3 py-2.5 text-xs text-[#64706c] whitespace-nowrap"
                        title={new Date(u.firstSeenAt).toLocaleString('vi-VN')}
                      >
                        {new Date(u.firstSeenAt).toLocaleDateString('vi-VN')}
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button size="toolbar" variant="ghost"
                            type="button"
                            disabled={isPlaceholderData}
                            onClick={() => setSelectedUserId(u.id)}
                            className="bg-primary-50 px-2 font-semibold text-primary-700 transition hover:bg-primary-100 dark:bg-primary-500/15 dark:text-primary-300 cursor-pointer"
                          >
                            Chi tiết
                          </Button>
                          <Button size="icon-sm" variant="ghost"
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
                            className="rounded-lg text-red-500 transition hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                            disabled={isPlaceholderData || deleteMutation.isPending || bulkDeleteMutation.isPending}
                            title="Xoá thành viên"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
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
          <div className="flex items-center justify-between border-t border-neutral-100 px-4 py-2.5 text-xs text-[#64706c] dark:border-white/[0.07]">
            <span>
              Trang {data?.pagination.page} / {data?.pagination.totalPages} ({items.length} /{' '}
              {data?.pagination.total})
            </span>
            <div className="space-x-1.5">
              <Button size="toolbar" variant="toolbarSecondary"
                disabled={page <= 1}
                onClick={() => {
                  setPage((p) => p - 1);
                  setSelectedIds([]);
                }}
              >
                Trước
              </Button>
              <Button size="toolbar" variant="toolbarSecondary"
                disabled={page >= (data?.pagination.totalPages ?? 1)}
                onClick={() => {
                  setPage((p) => p + 1);
                  setSelectedIds([]);
                }}
              >
                Sau
              </Button>
            </div>
          </div>
        )}
      </SurfaceCard>

      {/* User Detail Slide-Over Drawer */}
      {selectedUserId && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="animate-modal-backdrop-in fixed inset-0 bg-[#111715]/40 backdrop-blur-[2px]"
            onClick={() => setSelectedUserId(null)}
          />
          <div className="animate-drawer-in relative z-10 flex h-full w-full max-w-lg flex-col bg-white shadow-2xl dark:bg-[#121816]">
            <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4 dark:border-white/[0.08]">
              <div>
                <h2 className="text-sm font-semibold text-[#1c2220] dark:text-white">
                  Chi tiết thành viên #{selectedUserId}
                </h2>
                <p className="text-xs text-[#64706c] dark:text-slate-400">
                  {detail?.username ? `@${detail.username}` : 'Chưa có username'} · ID{' '}
                  {detail?.telegramUserId}
                </p>
              </div>
              <Button size="icon-sm" variant="ghost"
                type="button"
                onClick={() => setSelectedUserId(null)}
                aria-label="Đóng chi tiết thành viên"
                className="text-muted-foreground"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="thin-scroll flex-1 space-y-5 overflow-y-auto p-5">
              {detailError ? <QueryFailure error={detailError} retry={() => retryDetail()} busy={fetchingDetail} /> : detailLoading || !detail ? (
                <div className="text-sm text-[#64706c]">Đang tải chi tiết...</div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-xs dark:border-white/[0.07] dark:bg-white/[0.03]">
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
                    <div className="col-span-2 flex items-center justify-between border-t border-neutral-200 pt-3 dark:border-white/[0.07]">
                      <span className="font-medium text-[#1c2220] dark:text-slate-200">
                        Cho phép thành viên sử dụng bot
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
                    {detail.telegramBlocked && <div className="col-span-2 text-muted-foreground">Telegram đang chặn tin nhắn từ bot.</div>}
                  </div>

                  {detail.priceGroups && <PriceGroupEditor key={detail.id + '-' + detail.groupId} user={detail}
                    pending={updateUserMutation.isPending}
                    save={groupName => updateUserMutation.mutate({ id: detail.id, body: { groupName } })} />}
                  {updateUserMutation.isError && updateUserMutation.variables.id === detail.id && (
                    <p role="alert" className="text-sm text-destructive">{updateUserMutation.error.message}</p>
                  )}
                  <div className="space-y-2 rounded-xl border border-neutral-200 p-4 dark:border-white/[0.08]">
                    <div className="text-xs font-semibold text-[#1c2220] dark:text-white">
                      Số dư tài khoản (VND / Điểm thưởng)
                    </div>
                    <BalanceEditor key={`${detail.id}:${detail.pointsBalance}`}
                      balance={detail.pointsBalance} pending={updateUserMutation.isPending}
                      save={body => updateUserMutation.mutate({
                        id: detail.id, body,
                      })} />
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#64706c]">
                      Đơn hàng gần đây ({detail.orders.length})
                    </div>
                    {detail.orders.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-neutral-200 p-4 text-center text-xs text-[#64706c]">
                        Chưa phát sinh đơn hàng nào.
                      </div>
                    ) : (
                      <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 dark:divide-white/[0.06] dark:border-white/[0.08]">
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
