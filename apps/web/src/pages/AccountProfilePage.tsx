import { Button } from '../components/ui/button';
import { FormEvent, KeyboardEvent, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Check, Eye, EyeOff } from 'lucide-react';
import {
  AdminRole,
  BILLING_CYCLE_LABELS,
  BillingCycle,
  formatVnd,
  PLAN_LABELS,
  PlanCode,
} from '@bot/shared';
import { apiFetch } from '../lib/api';
import { Toast, ToastState, ToggleSwitch } from '../components/ui';

type LeftInfoTab = 'profile' | 'subscription';
type EditableField = 'fullName' | 'email' | 'phone' | 'telegramHandle' | 'bio';

interface ProfileResponse {
  id: number;
  username: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  telegramHandle: string | null;
  bio: string | null;
  planCode: string;
  planBillingCycle: string;
  planExpiresAt: string | null;
  isSuperAdmin: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  permissions: {
    botId: number;
    role: AdminRole;
    bot: { id: number; name: string; username: string | null; isActive: boolean };
  }[];
  stats: {
    totalActions: number;
    botsManaged: number;
    lastLoginAt: string | null;
    lastLoginIp: string | null;
  };
}

interface UpdateProfilePayload {
  fullName?: string;
  email?: string;
  phone?: string;
  telegramHandle?: string;
  bio?: string;
}

interface SubscriptionResponse {
  current: {
    planCode: PlanCode;
    planName: string;
    billingCycle: BillingCycle;
    durationDays: number;
    priceVnd: number;
    status: 'ACTIVE' | 'EXPIRED';
    startedAt: string;
    expiresAt: string | null;
    autoRenew: boolean;
    limits: {
      maxBots: number;
      maxProducts: number;
      maxStaff: number;
      maxOrdersPerMonth: number;
    };
  };
  usage: {
    botsCount: number;
    productsCount: number;
    staffCount: number;
    ordersThisMonth: number;
  };
}

interface RecentActivityResponse {
  items: {
    id: number;
    action: string;
    ipAddress: string | null;
    createdAt: string;
  }[];
}

const ACTION_LABELS: Record<string, string> = {
  ADMIN_LOGIN: 'Đăng nhập hệ thống',
  ACCOUNT_PROFILE_UPDATE: 'Cập nhật hồ sơ tài khoản',
  ACCOUNT_PASSWORD_CHANGE: 'Đổi mật khẩu',
  ACCOUNT_PLAN_CHANGE: 'Thay đổi gói đăng ký',
  ACCOUNT_SUBSCRIPTION_UPDATE: 'Cập nhật gia hạn gói',
  BOT_CREATE: 'Thêm mới Bot Telegram',
  BOT_UPDATE: 'Cập nhật cấu hình Bot',
  BOT_UI_UPDATE: 'Cập nhật giao diện Bot',
  ORDER_CONFIRM: 'Xác nhận đơn hàng',
  BROADCAST_SEND: 'Gửi tin Broadcast',
  STAFF_CREATE: 'Tạo tài khoản nhân sự',
  STAFF_UPDATE: 'Cập nhật phân quyền',
};

const SHEET_CLS =
  'overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-white/[0.08] dark:bg-[#121816]';

const INLINE_INPUT_CLS =
  'h-9 w-full rounded-lg border border-neutral-300 bg-white px-3 text-[13.5px] text-[#181d1b] placeholder:text-[#a2aaa6] transition focus:border-[#181d1b] focus:outline-none focus:ring-2 focus:ring-[#181d1b]/[0.07] dark:border-white/15 dark:bg-[#0e1412] dark:text-white dark:placeholder:text-slate-500 dark:focus:border-primary-400 dark:focus:ring-primary-400/15';

function getInitials(fullName: string | null, username: string): string {
  const source = (fullName?.trim() || username).trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function stripAtPrefix(handle: string | null | undefined): string {
  return (handle ?? '').trim().replace(/^@+/, '');
}

function formatLimit(used: number, limit: number): string {
  const usedStr = used.toLocaleString('vi-VN');
  return limit >= 999
    ? `${usedStr} / Không giới hạn`
    : `${usedStr} / ${limit.toLocaleString('vi-VN')}`;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AccountProfilePage({ showSubscription }: { showSubscription: boolean }) {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const botId = searchParams.get('bot_id');
  const botQuery = botId ? `?bot_id=${botId}` : '';

  const [leftTab, setLeftTab] = useState<LeftInfoTab>('profile');

  // Inline single-field edit state
  const [editingField, setEditingField] = useState<EditableField | null>(null);
  const [draftValue, setDraftValue] = useState('');

  // Bulk edit state
  const [bulkEditing, setBulkEditing] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [telegramHandle, setTelegramHandle] = useState('');
  const [bio, setBio] = useState('');

  // Password section state
  const [pwdOpen, setPwdOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);

  const [copiedUser, setCopiedUser] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (msg: string, tone: ToastState['tone'] = 'success') => {
    setToast({ id: Date.now(), msg, tone });
  };

  const { data: profile, isLoading } = useQuery({
    queryKey: ['account-profile'],
    queryFn: () => apiFetch<ProfileResponse>('/admin/account/profile'),
  });

  const { data: subscription, isLoading: subLoading } = useQuery({
    queryKey: ['account-subscription'],
    queryFn: () => apiFetch<SubscriptionResponse>('/admin/account/subscription'),
    enabled: showSubscription && leftTab === 'subscription',
  });

  const { data: recentActivity } = useQuery({
    queryKey: ['account-activity', 'recent-3'],
    queryFn: () =>
      apiFetch<RecentActivityResponse>('/admin/account/activity?page=1&pageSize=3'),
  });

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.fullName ?? '');
    setEmail(profile.email ?? '');
    setPhone(profile.phone ?? '');
    setTelegramHandle(stripAtPrefix(profile.telegramHandle));
    setBio(profile.bio ?? '');
  }, [profile]);

  const isBulkDirty = useMemo(() => {
    if (!profile) return false;
    return (
      fullName !== (profile.fullName ?? '') ||
      email !== (profile.email ?? '') ||
      phone !== (profile.phone ?? '') ||
      stripAtPrefix(telegramHandle) !== stripAtPrefix(profile.telegramHandle) ||
      bio !== (profile.bio ?? '')
    );
  }, [profile, fullName, email, phone, telegramHandle, bio]);

  const pwdMismatch =
    confirmPassword.length > 0 && newPassword !== confirmPassword;

  const handleCopyUsername = async () => {
    if (!profile) return;
    try {
      await navigator.clipboard.writeText(profile.username);
      setCopiedUser(true);
      setTimeout(() => setCopiedUser(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const updateProfileMutation = useMutation({
    mutationFn: (payload: UpdateProfilePayload) =>
      apiFetch<ProfileResponse>('/admin/account/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['account-profile'], updated);
      qc.invalidateQueries({ queryKey: ['auth-me'] });
      qc.invalidateQueries({ queryKey: ['account-activity'] });
      setEditingField(null);
      setBulkEditing(false);
      showToast('Đã cập nhật hồ sơ tài khoản.', 'success');
    },
    onError: (err) => {
      showToast(
        err instanceof Error ? err.message : 'Không thể cập nhật hồ sơ',
        'error',
      );
    },
  });

  const changePasswordMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ updated: boolean; message: string }>('/admin/account/password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      }),
    onSuccess: (res) => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdOpen(false);
      qc.invalidateQueries({ queryKey: ['account-activity'] });
      showToast(res.message || 'Đã cập nhật mật khẩu.', 'success');
    },
    onError: (err) => {
      showToast(
        err instanceof Error ? err.message : 'Không thể đổi mật khẩu',
        'error',
      );
    },
  });

  const toggleAutoRenewMutation = useMutation({
    mutationFn: (autoRenew: boolean) =>
      apiFetch<SubscriptionResponse>('/admin/account/subscription', {
        method: 'PATCH',
        body: JSON.stringify({ autoRenew }),
      }),
    onSuccess: (updated, autoRenew) => {
      qc.setQueryData(['account-subscription'], updated);
      qc.invalidateQueries({ queryKey: ['account-activity'] });
      showToast(
        autoRenew
          ? 'Đã bật tự động gia hạn gói đăng ký.'
          : 'Đã tắt tự động gia hạn gói đăng ký.',
        'info',
      );
    },
    onError: (err) => {
      showToast(
        err instanceof Error ? err.message : 'Không thể cập nhật gia hạn',
        'error',
      );
    },
  });

  const openInlineField = (field: EditableField) => {
    if (!profile || bulkEditing) return;
    setEditingField(field);
    if (field === 'telegramHandle') {
      setDraftValue(stripAtPrefix(profile.telegramHandle));
    } else {
      setDraftValue(profile[field] ?? '');
    }
  };

  const saveInlineField = (field: EditableField) => {
    if (field === 'telegramHandle') {
      const cleaned = stripAtPrefix(draftValue);
      updateProfileMutation.mutate({
        telegramHandle: cleaned ? `@${cleaned}` : '',
      });
      return;
    }
    updateProfileMutation.mutate({ [field]: draftValue });
  };

  const handleInlineKeyDown = (
    e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    field: EditableField,
  ) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setEditingField(null);
      return;
    }
    if (field === 'bio') {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        saveInlineField(field);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      saveInlineField(field);
    }
  };

  const startBulkEdit = () => {
    if (!profile) return;
    setEditingField(null);
    setFullName(profile.fullName ?? '');
    setEmail(profile.email ?? '');
    setPhone(profile.phone ?? '');
    setTelegramHandle(stripAtPrefix(profile.telegramHandle));
    setBio(profile.bio ?? '');
    setBulkEditing(true);
  };

  const cancelBulkEdit = () => {
    if (profile) {
      setFullName(profile.fullName ?? '');
      setEmail(profile.email ?? '');
      setPhone(profile.phone ?? '');
      setTelegramHandle(stripAtPrefix(profile.telegramHandle));
      setBio(profile.bio ?? '');
    }
    setBulkEditing(false);
  };

  const handleSaveBulk = (e: FormEvent) => {
    e.preventDefault();
    const cleanedHandle = stripAtPrefix(telegramHandle);
    updateProfileMutation.mutate({
      fullName,
      email,
      phone,
      telegramHandle: cleanedHandle ? `@${cleanedHandle}` : '',
      bio,
    });
  };

  const handleChangePassword = (e: FormEvent) => {
    e.preventDefault();
    if (newPassword.trim().length < 6) {
      showToast('Mật khẩu mới tối thiểu 6 ký tự.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('Mật khẩu xác nhận không khớp.', 'error');
      return;
    }
    changePasswordMutation.mutate();
  };

  const displayName =
    (bulkEditing ? fullName.trim() : profile?.fullName?.trim()) ||
    profile?.username ||
    '';

  const profileRows: {
    key: EditableField;
    label: string;
    value: string | null;
    placeholder: string;
    emptyText: string;
    type?: 'text' | 'email' | 'textarea' | 'telegram';
    maxLength: number;
  }[] = profile
    ? [
        {
          key: 'fullName',
          label: 'Họ và tên',
          value: profile.fullName,
          placeholder: 'Nguyễn Minh Anh',
          emptyText: 'Chưa thiết lập',
          type: 'text',
          maxLength: 120,
        },
        {
          key: 'email',
          label: 'Email',
          value: profile.email,
          placeholder: 'admin@botdesk.vn',
          emptyText: 'Chưa thiết lập',
          type: 'email',
          maxLength: 160,
        },
        {
          key: 'phone',
          label: 'Số điện thoại',
          value: profile.phone,
          placeholder: '0901 234 567',
          emptyText: 'Chưa thiết lập',
          type: 'text',
          maxLength: 32,
        },
        {
          key: 'telegramHandle',
          label: 'Telegram',
          value: profile.telegramHandle,
          placeholder: 'username',
          emptyText: 'Chưa liên kết',
          type: 'telegram',
          maxLength: 63,
        },
        {
          key: 'bio',
          label: 'Ghi chú vận hành',
          value: profile.bio,
          placeholder: 'Ca trực, bộ phận phụ trách hoặc kênh hỗ trợ khẩn...',
          emptyText: 'Chưa có ghi chú',
          type: 'textarea',
          maxLength: 400,
        },
      ]
    : [];

  return (
    <div className="w-full space-y-6">
      {/* Header + 2 Tabs */}
      <div className="border-b border-neutral-200 dark:border-white/[0.08]">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#181d1b] sm:text-2xl dark:text-white">
              Hồ sơ tài khoản
            </h1>
            <p className="mt-1 text-[13px] text-[#66706c] dark:text-slate-400">
              {showSubscription
                ? 'Thiết lập thông tin cá nhân, bảo mật đăng nhập và theo dõi gói dịch vụ đang sử dụng.'
                : 'Thiết lập thông tin cá nhân và bảo mật đăng nhập.'}
            </p>
          </div>
          {profile && (
            <div className="font-mono text-[11.5px] text-[#8b9490]">
              ID #{profile.id} · Tham gia{' '}
              {new Date(profile.createdAt).toLocaleDateString('vi-VN')}
            </div>
          )}
        </div>

        <nav className="-mb-px flex items-center gap-6 text-[13px]">
          {(
            [
              { id: 'profile', label: 'Hồ sơ tài khoản' },
              { id: 'subscription', label: 'Gói đăng ký' },
            ] as const
          ).filter((tab) => showSubscription || tab.id === 'profile').map((tab) => {
            const active = leftTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLeftTab(tab.id)}
                className={`border-b-2 pb-2.5 transition cursor-pointer ${
                  active
                    ? 'border-[#181d1b] font-semibold text-[#181d1b] dark:border-primary-400 dark:text-white'
                    : 'border-transparent font-medium text-[#66706c] hover:text-[#181d1b] dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {isLoading || !profile ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-10">
          <div className="space-y-3 lg:col-span-4">
            <div className="skeleton-shimmer h-5 w-32 rounded" />
            <div className="skeleton-shimmer h-12 w-full rounded" />
          </div>
          <div className="lg:col-span-8">
            <div className={SHEET_CLS}>
              <div className="flex items-center gap-4 px-6 py-6">
                <div className="skeleton-shimmer h-12 w-12 rounded-full" />
                <div className="space-y-2">
                  <div className="skeleton-shimmer h-4 w-32 rounded" />
                  <div className="skeleton-shimmer h-3 w-48 rounded" />
                </div>
              </div>
              <div className="divide-y divide-neutral-100 border-t border-neutral-100 dark:divide-white/[0.06] dark:border-white/[0.06]">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="flex items-center gap-6 px-6 py-4">
                    <div className="skeleton-shimmer h-3.5 w-28 rounded" />
                    <div className="skeleton-shimmer h-3.5 w-40 rounded" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-neutral-200 dark:divide-white/[0.08]">
          {/* Section 1: Left Info / Subscription Rail + Right Clean Editorial Profile */}
          <section className="grid grid-cols-1 gap-6 pb-8 lg:grid-cols-12 lg:gap-10">
            <div className="space-y-4 lg:col-span-4">
              {!showSubscription || leftTab === 'profile' ? (
                <>
                  <div>
                    <h2 className="text-[14px] font-semibold text-[#181d1b] dark:text-white">
                      Thông tin cá nhân
                    </h2>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#66706c] dark:text-slate-400">
                      Tên hiển thị và thông tin liên hệ dùng để nhận diện quản trị viên trên thanh điều hướng và liên lạc nội bộ khi có sự cố đơn hàng.
                    </p>
                  </div>

                  <dl className="space-y-2.5 border-t border-neutral-200 pt-3.5 text-xs dark:border-white/[0.07]">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[#8b9490]">Vai trò</dt>
                      <dd className="font-medium text-[#181d1b] dark:text-slate-200">
                        {profile.isSuperAdmin ? 'SuperAdmin' : 'Nhân sự vận hành'}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[#8b9490]">Bot quản lý</dt>
                      <dd className="tabular-nums font-medium text-[#181d1b] dark:text-slate-200">
                        {profile.stats.botsManaged} Bot
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[#8b9490]">Tổng thao tác</dt>
                      <dd className="tabular-nums font-medium text-[#181d1b] dark:text-slate-200">
                        {profile.stats.totalActions.toLocaleString('vi-VN')}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[#8b9490]">Cập nhật lần cuối</dt>
                      <dd className="tabular-nums text-[#525e5a] dark:text-slate-300">
                        {formatDateTime(profile.updatedAt)}
                      </dd>
                    </div>
                  </dl>
                </>
              ) : (
                <>
                  <div>
                    <h2 className="text-[14px] font-semibold text-[#181d1b] dark:text-white">
                      Gói đăng ký đang sử dụng
                    </h2>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#66706c] dark:text-slate-400">
                      Thông tin gói dịch vụ hiện tại, chu kỳ thanh toán và mức sử dụng tài nguyên của tài khoản này.
                    </p>
                  </div>

                  {subLoading || !subscription ? (
                    <div className="border-t border-neutral-200 pt-3 text-xs text-[#8b9490] dark:border-white/[0.07]">
                      Đang tải thông tin gói...
                    </div>
                  ) : (
                    <>
                      <dl className="space-y-2.5 border-t border-neutral-200 pt-3.5 text-xs dark:border-white/[0.07]">
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Gói hiện tại</dt>
                          <dd className="font-semibold text-[#181d1b] dark:text-white">
                            {subscription.current.planName}{' '}
                            <span className="font-mono text-[11px] font-normal text-[#8b9490]">
                              ({subscription.current.planCode})
                            </span>
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Chi phí</dt>
                          <dd className="tabular-nums font-medium text-[#181d1b] dark:text-slate-200">
                            {`${formatVnd(subscription.current.priceVnd)} / ${subscription.current.durationDays} ngày`}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Trạng thái</dt>
                          <dd className="font-medium text-[#181d1b] dark:text-slate-200">
                            {subscription.current.status === 'ACTIVE'
                              ? 'Đang hoạt động'
                              : 'Đã hết hạn'}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Ngày bắt đầu</dt>
                          <dd className="tabular-nums text-[#525e5a] dark:text-slate-300">
                            {new Date(subscription.current.startedAt).toLocaleDateString('vi-VN')}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Hạn gia hạn</dt>
                          <dd className="tabular-nums text-[#525e5a] dark:text-slate-300">
                            {subscription.current.expiresAt
                              ? new Date(subscription.current.expiresAt).toLocaleDateString('vi-VN')
                              : 'Không giới hạn'}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <dt className="text-[#8b9490]">Tự động gia hạn</dt>
                          <dd>
                            <ToggleSwitch
                              checked={subscription.current.autoRenew}
                              disabled={toggleAutoRenewMutation.isPending}
                              label="Tự động gia hạn gói"
                              onChange={() =>
                                toggleAutoRenewMutation.mutate(
                                  !subscription.current.autoRenew,
                                )
                              }
                            />
                          </dd>
                        </div>
                      </dl>

                      <dl className="space-y-2 border-t border-neutral-200 pt-3.5 text-xs dark:border-white/[0.07]">
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Bot Telegram</dt>
                          <dd className="tabular-nums font-medium text-[#181d1b] dark:text-slate-200">
                            {formatLimit(
                              subscription.usage.botsCount,
                              subscription.current.limits.maxBots,
                            )}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Sản phẩm</dt>
                          <dd className="tabular-nums font-medium text-[#181d1b] dark:text-slate-200">
                            {formatLimit(
                              subscription.usage.productsCount,
                              subscription.current.limits.maxProducts,
                            )}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Nhân sự</dt>
                          <dd className="tabular-nums font-medium text-[#181d1b] dark:text-slate-200">
                            {formatLimit(
                              subscription.usage.staffCount,
                              subscription.current.limits.maxStaff,
                            )}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[#8b9490]">Đơn tháng này</dt>
                          <dd className="tabular-nums font-medium text-[#181d1b] dark:text-slate-200">
                            {formatLimit(
                              subscription.usage.ordersThisMonth,
                              subscription.current.limits.maxOrdersPerMonth,
                            )}
                          </dd>
                        </div>
                      </dl>

                      <div className="pt-1">
                        <Link
                          to={`/admin/account/subscription${botQuery}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline dark:text-primary-300"
                        >
                          So sánh &amp; đổi gói khác
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>

            {/* Right Column: Clean View-First Profile Sheet */}
            <div className="lg:col-span-8">
              <div className={SHEET_CLS}>
                {/* Minimal Editorial Header */}
                <div className="flex items-center justify-between gap-4 px-6 py-6 sm:px-7">
                  <div className="flex min-w-0 items-center gap-4">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#eae8e1] text-[14px] font-semibold tracking-[0.02em] text-[#181d1b] dark:bg-white/[0.08] dark:text-white">
                      {getInitials(displayName, profile.username)}
                    </div>

                    <div className="min-w-0">
                      <div className="truncate text-[17px] font-semibold tracking-[-0.02em] text-[#181d1b] dark:text-white">
                        {displayName}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-[#78827e] dark:text-slate-400">
                        <span className="font-mono text-[12px]">
                          @{profile.username}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {profile.isSuperAdmin
                            ? 'Quản trị viên'
                            : 'Nhân sự vận hành'}
                        </span>
                        {showSubscription && (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() =>
                                setLeftTab((t) =>
                                  t === 'subscription' ? 'profile' : 'subscription',
                                )
                              }
                              className="font-medium text-[#4e5955] underline-offset-4 transition hover:text-[#181d1b] hover:underline dark:text-slate-300 dark:hover:text-white cursor-pointer"
                            >
                              Gói {PLAN_LABELS[profile.planCode] ?? profile.planCode}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {!bulkEditing ? (
                    <Button size="toolbar" variant="toolbarSecondary"
                      type="button"
                      onClick={startBulkEdit}
                    >
                      Chỉnh sửa
                    </Button>
                  ) : (
                    <Button size="toolbar" variant="toolbarSecondary"
                      type="button"
                      onClick={cancelBulkEdit}
                    >
                      Đóng
                    </Button>
                  )}
                </div>

                {/* Body: View-First Interactive Rows OR Clean Full-Edit Form */}
                {!bulkEditing ? (
                  <div className="divide-y divide-neutral-100 border-t border-neutral-100 dark:divide-white/[0.06] dark:border-white/[0.06]">
                    {/* Immutable Username Row */}
                    <div className="flex items-center justify-between gap-4 px-6 py-4 sm:px-7">
                      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-6">
                        <span className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400">
                          Tên đăng nhập
                        </span>
                        <span className="truncate font-mono text-[13px] text-[#181d1b] dark:text-slate-100">
                          {profile.username}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={handleCopyUsername}
                        className="shrink-0 text-xs font-medium text-[#78827e] transition hover:text-[#181d1b] dark:text-slate-400 dark:hover:text-white cursor-pointer"
                      >
                        {copiedUser ? (
                          <span className="inline-flex items-center gap-1 text-primary-600 dark:text-primary-400">
                            <Check className="h-3.5 w-3.5" />
                            Đã chép
                          </span>
                        ) : (
                          'Sao chép'
                        )}
                      </button>
                    </div>

                    {/* Editable Profile Rows */}
                    {profileRows.map((row) => {
                      const isEditing = editingField === row.key;
                      const hasValue = Boolean(row.value?.trim());

                      if (isEditing) {
                        return (
                          <div
                            key={row.key}
                            className="bg-neutral-50/80 px-6 py-4.5 sm:px-7 dark:bg-white/[0.02]"
                          >
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-6">
                              <label
                                htmlFor={`inline-${row.key}`}
                                className="w-40 shrink-0 pt-2 text-[13px] font-medium text-[#181d1b] dark:text-white"
                              >
                                {row.label}
                              </label>

                              <div className="min-w-0 flex-1 space-y-3">
                                {row.type === 'textarea' ? (
                                  <textarea
                                    id={`inline-${row.key}`}
                                    autoFocus
                                    rows={3}
                                    maxLength={row.maxLength}
                                    value={draftValue}
                                    onChange={(e) =>
                                      setDraftValue(e.target.value)
                                    }
                                    onKeyDown={(e) =>
                                      handleInlineKeyDown(e, row.key)
                                    }
                                    placeholder={row.placeholder}
                                    className="w-full resize-none rounded-lg border border-neutral-300 bg-white px-3 py-2 text-[13.5px] leading-relaxed text-[#181d1b] placeholder:text-[#a2aaa6] transition focus:border-[#181d1b] focus:outline-none focus:ring-2 focus:ring-[#181d1b]/[0.07] dark:border-white/15 dark:bg-[#0e1412] dark:text-white dark:placeholder:text-slate-500 dark:focus:border-primary-400"
                                  />
                                ) : row.type === 'telegram' ? (
                                  <div className="flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3 transition focus-within:border-[#181d1b] focus-within:ring-2 focus-within:ring-[#181d1b]/[0.07] dark:border-white/15 dark:bg-[#0e1412] dark:focus-within:border-primary-400">
                                    <span className="select-none font-mono text-[13px] text-[#8b9490]">
                                      @
                                    </span>
                                    <input
                                      id={`inline-${row.key}`}
                                      autoFocus
                                      maxLength={row.maxLength}
                                      value={draftValue}
                                      onChange={(e) =>
                                        setDraftValue(
                                          e.target.value.replace(/^@+/, ''),
                                        )
                                      }
                                      onKeyDown={(e) =>
                                        handleInlineKeyDown(e, row.key)
                                      }
                                      placeholder={row.placeholder}
                                      className="w-full bg-transparent pl-1 text-[13.5px] text-[#181d1b] placeholder:text-[#a2aaa6] focus:outline-none dark:text-white dark:placeholder:text-slate-500"
                                    />
                                  </div>
                                ) : (
                                  <input
                                    id={`inline-${row.key}`}
                                    autoFocus
                                    type={row.type === 'email' ? 'email' : 'text'}
                                    maxLength={row.maxLength}
                                    value={draftValue}
                                    onChange={(e) =>
                                      setDraftValue(e.target.value)
                                    }
                                    onKeyDown={(e) =>
                                      handleInlineKeyDown(e, row.key)
                                    }
                                    placeholder={row.placeholder}
                                    className={INLINE_INPUT_CLS}
                                  />
                                )}

                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11.5px] text-[#8b9490]">
                                    {row.type === 'textarea'
                                      ? `${draftValue.length} / ${row.maxLength}`
                                      : 'Nhấn Enter để lưu'}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <Button size="toolbar" variant="toolbarSecondary"
                                      type="button"
                                      onClick={() => setEditingField(null)}
                                    >
                                      Huỷ
                                    </Button>
                                    <Button size="toolbar" variant="toolbarPrimary"
                                      type="button"
                                      disabled={updateProfileMutation.isPending}
                                      onClick={() => saveInlineField(row.key)}
                                    >
                                      {updateProfileMutation.isPending
                                        ? 'Đang lưu...'
                                        : 'Lưu'}
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <button
                          key={row.key}
                          type="button"
                          onClick={() => openInlineField(row.key)}
                          className="group flex w-full items-start justify-between gap-4 px-6 py-4 text-left transition hover:bg-neutral-50 sm:items-center sm:px-7 dark:hover:bg-white/[0.025] cursor-pointer"
                        >
                          <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-6">
                            <span className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400">
                              {row.label}
                            </span>
                            {hasValue ? (
                              <span
                                className={`min-w-0 flex-1 text-[13.5px] text-[#181d1b] dark:text-slate-100 ${
                                  row.type === 'telegram'
                                    ? 'font-mono text-[13px]'
                                    : row.type === 'textarea'
                                      ? 'whitespace-pre-line leading-relaxed'
                                      : 'truncate'
                                }`}
                              >
                                {row.value}
                              </span>
                            ) : (
                              <span className="text-[13px] text-[#9ea6a2] dark:text-slate-500">
                                {row.emptyText}
                              </span>
                            )}
                          </div>

                          <span className="shrink-0 text-xs font-medium text-[#8b9490] transition group-hover:text-[#181d1b] dark:text-slate-500 dark:group-hover:text-white">
                            {hasValue ? 'Sửa' : 'Thêm'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <form
                    onSubmit={handleSaveBulk}
                    className="border-t border-neutral-100 dark:border-white/[0.06]"
                  >
                    <div className="divide-y divide-neutral-100 dark:divide-white/[0.06]">
                      <div className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-7">
                        <label
                          htmlFor="bulk-fullName"
                          className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400"
                        >
                          Họ và tên
                        </label>
                        <input
                          id="bulk-fullName"
                          autoFocus
                          maxLength={120}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Nguyễn Minh Anh"
                          className={INLINE_INPUT_CLS}
                        />
                      </div>

                      <div className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-7">
                        <label
                          htmlFor="bulk-email"
                          className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400"
                        >
                          Email
                        </label>
                        <input
                          id="bulk-email"
                          type="email"
                          maxLength={160}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="admin@botdesk.vn"
                          className={INLINE_INPUT_CLS}
                        />
                      </div>

                      <div className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-7">
                        <label
                          htmlFor="bulk-phone"
                          className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400"
                        >
                          Số điện thoại
                        </label>
                        <input
                          id="bulk-phone"
                          maxLength={32}
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="0901 234 567"
                          className={INLINE_INPUT_CLS}
                        />
                      </div>

                      <div className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:gap-6 sm:px-7">
                        <label
                          htmlFor="bulk-telegram"
                          className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400"
                        >
                          Telegram
                        </label>
                        <div className="flex h-9 w-full items-center rounded-lg border border-neutral-300 bg-white px-3 transition focus-within:border-[#181d1b] focus-within:ring-2 focus-within:ring-[#181d1b]/[0.07] dark:border-white/15 dark:bg-[#0e1412] dark:focus-within:border-primary-400">
                          <span className="select-none font-mono text-[13px] text-[#8b9490]">
                            @
                          </span>
                          <input
                            id="bulk-telegram"
                            maxLength={63}
                            value={telegramHandle}
                            onChange={(e) =>
                              setTelegramHandle(
                                e.target.value.replace(/^@+/, ''),
                              )
                            }
                            placeholder="username"
                            className="w-full bg-transparent pl-1 text-[13.5px] text-[#181d1b] placeholder:text-[#a2aaa6] focus:outline-none dark:text-white dark:placeholder:text-slate-500"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-start sm:gap-6 sm:px-7">
                        <label
                          htmlFor="bulk-bio"
                          className="w-40 shrink-0 pt-2 text-[13px] text-[#66706c] dark:text-slate-400"
                        >
                          Ghi chú vận hành
                        </label>
                        <div className="w-full space-y-1.5">
                          <textarea
                            id="bulk-bio"
                            rows={3}
                            maxLength={400}
                            value={bio}
                            onChange={(e) => setBio(e.target.value)}
                            placeholder="Ca trực, bộ phận phụ trách hoặc kênh hỗ trợ khẩn..."
                            className="w-full resize-none rounded-lg border border-neutral-300 bg-white px-3 py-2 text-[13.5px] leading-relaxed text-[#181d1b] placeholder:text-[#a2aaa6] transition focus:border-[#181d1b] focus:outline-none focus:ring-2 focus:ring-[#181d1b]/[0.07] dark:border-white/15 dark:bg-[#0e1412] dark:text-white dark:placeholder:text-slate-500 dark:focus:border-primary-400"
                          />
                          <div className="text-right font-mono text-[11px] text-[#9aa39f]">
                            {bio.length} / 400
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 border-t border-neutral-100 px-6 py-3.5 sm:px-7 dark:border-white/[0.06]">
                      <Button size="toolbar" variant="toolbarSecondary"
                        type="button"
                        onClick={cancelBulkEdit}
                      >
                        Huỷ
                      </Button>
                      <Button size="toolbar" variant="toolbarPrimary"
                        type="submit"
                        disabled={updateProfileMutation.isPending || !isBulkDirty}
                      >
                        {updateProfileMutation.isPending
                          ? 'Đang lưu...'
                          : 'Lưu thay đổi'}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Password & Sign-in Security */}
          <section className="grid grid-cols-1 gap-6 py-8 lg:grid-cols-12 lg:gap-10">
            <div className="space-y-3 lg:col-span-4">
              <div>
                <h2 className="text-[14px] font-semibold text-[#181d1b] dark:text-white">
                  Mật khẩu &amp; Đăng nhập
                </h2>
                <p className="mt-1 text-[13px] leading-relaxed text-[#66706c] dark:text-slate-400">
                  Mật khẩu được mã hoá bằng bcrypt. Nên dùng mật khẩu riêng tối thiểu 8–10 ký tự và không dùng chung với tài khoản Telegram cá nhân.
                </p>
              </div>
            </div>

            <div className="lg:col-span-8">
              <div className={SHEET_CLS}>
                <div className="divide-y divide-neutral-100 dark:divide-white/[0.06]">
                  {/* Password Row */}
                  {!pwdOpen ? (
                    <div className="flex items-center justify-between gap-4 px-6 py-4.5 sm:px-7">
                      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-6">
                        <span className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400">
                          Mật khẩu
                        </span>
                        <span className="font-mono text-sm tracking-[0.2em] text-[#181d1b] dark:text-slate-200">
                          ••••••••••
                        </span>
                      </div>
                      <Button size="toolbar" variant="toolbarSecondary"
                        type="button"
                        onClick={() => setPwdOpen(true)}
                      >
                        Đổi mật khẩu
                      </Button>
                    </div>
                  ) : (
                    <form
                      onSubmit={handleChangePassword}
                      autoComplete="off"
                      className="bg-neutral-50/60 px-6 py-5 sm:px-7 dark:bg-white/[0.02]"
                    >
                      <div className="space-y-4">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-6">
                          <label
                            htmlFor="pwd-current"
                            className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400"
                          >
                            Mật khẩu hiện tại
                          </label>
                          <div className="relative flex-1">
                            <input
                              id="pwd-current"
                              autoFocus
                              required
                              type={showCurrentPwd ? 'text' : 'password'}
                              value={currentPassword}
                              onChange={(e) => setCurrentPassword(e.target.value)}
                              placeholder="Nhập mật khẩu đang dùng"
                              className={`${INLINE_INPUT_CLS} pr-9`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowCurrentPwd((v) => !v)}
                              aria-label="Hiện/ẩn mật khẩu hiện tại"
                              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#8b9490] hover:text-[#181d1b] dark:hover:text-white cursor-pointer"
                            >
                              {showCurrentPwd ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-6">
                          <label
                            htmlFor="pwd-new"
                            className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400"
                          >
                            Mật khẩu mới
                          </label>
                          <div className="relative flex-1">
                            <input
                              id="pwd-new"
                              required
                              type={showNewPwd ? 'text' : 'password'}
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="Tối thiểu 6 ký tự"
                              className={`${INLINE_INPUT_CLS} pr-9`}
                            />
                            <button
                              type="button"
                              onClick={() => setShowNewPwd((v) => !v)}
                              aria-label="Hiện/ẩn mật khẩu mới"
                              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#8b9490] hover:text-[#181d1b] dark:hover:text-white cursor-pointer"
                            >
                              {showNewPwd ? (
                                <EyeOff className="h-3.5 w-3.5" />
                              ) : (
                                <Eye className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-6">
                          <label
                            htmlFor="pwd-confirm"
                            className="w-40 shrink-0 sm:pt-2 text-[13px] text-[#66706c] dark:text-slate-400"
                          >
                            Xác nhận mật khẩu
                          </label>
                          <div className="flex-1">
                            <input
                              id="pwd-confirm"
                              required
                              type={showNewPwd ? 'text' : 'password'}
                              value={confirmPassword}
                              onChange={(e) => setConfirmPassword(e.target.value)}
                              placeholder="Nhập lại mật khẩu mới"
                              className={`${INLINE_INPUT_CLS} ${
                                pwdMismatch
                                  ? 'border-red-400 focus:border-red-500 focus:ring-red-500/15'
                                  : ''
                              }`}
                            />
                            {pwdMismatch && (
                              <p className="mt-1.5 text-[11.5px] text-red-600 dark:text-red-400">
                                Mật khẩu xác nhận chưa khớp.
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1">
                          <Button size="toolbar" variant="toolbarSecondary"
                            type="button"
                            onClick={() => {
                              setPwdOpen(false);
                              setCurrentPassword('');
                              setNewPassword('');
                              setConfirmPassword('');
                            }}
                          >
                            Huỷ
                          </Button>
                          <Button size="toolbar" variant="toolbarPrimary"
                            type="submit"
                            disabled={
                              changePasswordMutation.isPending ||
                              !currentPassword ||
                              !newPassword ||
                              !confirmPassword ||
                              pwdMismatch
                            }
                          >
                            {changePasswordMutation.isPending
                              ? 'Đang cập nhật...'
                              : 'Cập nhật mật khẩu'}
                          </Button>
                        </div>
                      </div>
                    </form>
                  )}

                  {/* Last Sign-in Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 sm:px-7">
                    <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-6">
                      <span className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400">
                        Đăng nhập gần nhất
                      </span>
                      <span className="tabular-nums text-[13px] text-[#181d1b] dark:text-slate-200">
                        {profile.stats.lastLoginAt
                          ? formatDateTime(profile.stats.lastLoginAt)
                          : '—'}
                      </span>
                    </div>
                    <span className="font-mono text-xs text-[#8b9490]">
                      {profile.stats.lastLoginIp || 'Local'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Section 3: Permissions, Subscription & Recent Activity */}
          <section className="grid grid-cols-1 gap-6 pt-8 lg:grid-cols-12 lg:gap-10">
            <div className="space-y-2 lg:col-span-4">
              <h2 className="text-[14px] font-semibold text-[#181d1b] dark:text-white">
                Quyền hạn &amp; Lịch sử gần đây
              </h2>
              <p className="text-[13px] leading-relaxed text-[#66706c] dark:text-slate-400">
                Tổng hợp phạm vi truy cập Bot, gói dịch vụ đang áp dụng và các thao tác mới nhất gắn với tài khoản này.
              </p>
            </div>

            <div className="lg:col-span-8">
              <div className={`${SHEET_CLS} divide-y divide-neutral-100 dark:divide-white/[0.06]`}>
                <div className="flex flex-col justify-between gap-3 px-6 py-4 sm:flex-row sm:items-center sm:px-7">
                  <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-6">
                    <span className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400">
                      Phạm vi quyền
                    </span>
                    <div className="min-w-0 flex-1">
                      {profile.isSuperAdmin ? (
                        <p className="text-[13px] text-[#181d1b] dark:text-slate-200">
                          Toàn quyền SuperAdmin trên {profile.stats.botsManaged} Bot, kho tài khoản{showSubscription ? ' và nhân sự.' : '.'}
                        </p>
                      ) : profile.permissions.length === 0 ? (
                        <p className="text-[13px] text-[#9ea6a2]">
                          Chưa được phân quyền trên Bot nào.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-[#181d1b] dark:text-slate-200">
                          {profile.permissions.map((perm) => (
                            <span key={perm.botId}>
                              {perm.bot.name}{' '}
                              <span className="font-mono text-[11px] text-[#78827e]">
                                ({perm.role})
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {profile.isSuperAdmin && showSubscription && (
                    <Link
                      to={`/admin/staff${botQuery}`}
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#525e5a] transition hover:text-[#181d1b] dark:text-slate-400 dark:hover:text-white"
                    >
                      Nhân sự
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  )}
                </div>

                {showSubscription && <div className="flex flex-col justify-between gap-3 px-6 py-4 sm:flex-row sm:items-center sm:px-7">
                  <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-6">
                    <span className="w-40 shrink-0 text-[13px] text-[#66706c] dark:text-slate-400">
                      Gói dịch vụ
                    </span>
                    <p className="text-[13px] text-[#181d1b] dark:text-slate-200">
                      <span className="font-medium">
                        {PLAN_LABELS[profile.planCode] ?? profile.planCode}
                      </span>{' '}
                      <span className="text-[#78827e] dark:text-slate-400">
                        · {BILLING_CYCLE_LABELS[profile.planBillingCycle] ?? '1 tháng (30 ngày)'}
                        {profile.planExpiresAt
                          ? ` · Gia hạn ${new Date(profile.planExpiresAt).toLocaleDateString('vi-VN')}`
                          : ''}
                      </span>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setLeftTab('subscription')}
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#525e5a] transition hover:text-[#181d1b] dark:text-slate-400 dark:hover:text-white cursor-pointer"
                  >
                    Chi tiết
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>}

                <div className="px-6 py-4 sm:px-7">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] text-[#66706c] dark:text-slate-400">
                      Hoạt động gần nhất
                    </span>
                    <Link
                      to={`/admin/account/activity${botQuery}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#525e5a] transition hover:text-[#181d1b] dark:text-slate-400 dark:hover:text-white"
                    >
                      Xem toàn bộ
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>

                  <div className="mt-3 divide-y divide-[#f3f1ec] dark:divide-white/[0.05]">
                    {(recentActivity?.items ?? []).length === 0 ? (
                      <div className="py-2 text-xs text-[#9ea6a2]">
                        Chưa có thao tác nào được ghi nhận.
                      </div>
                    ) : (
                      recentActivity?.items.map((act) => (
                        <div
                          key={act.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]"
                        >
                          <span className="text-[#181d1b] dark:text-slate-200">
                            {ACTION_LABELS[act.action] ?? act.action}
                          </span>
                          <span className="flex items-center gap-3 text-xs tabular-nums text-[#8b9490]">
                            {act.ipAddress && (
                              <span className="font-mono text-[11.5px]">
                                {act.ipAddress}
                              </span>
                            )}
                            <span>{formatDateTime(act.createdAt)}</span>
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
