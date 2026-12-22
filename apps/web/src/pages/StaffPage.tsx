import { Input } from '../components/ui/input';
import { botInput } from '../components/bot-control-styles';
import { Button } from '../components/ui/button';
import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Shield,
  Trash2,
  UserCog,
} from 'lucide-react';
import { AdminRole, normalizePlanCode, PlanCode } from '@bot/shared';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { apiFetch } from '../lib/api';
import {
  Modal,
  NoticeBanner,
  PageHeader,
  SurfaceCard,
  ToggleSwitch,
} from '../components/ui';

interface BotOption {
  id: number;
  name: string;
  username: string | null;
}

interface StaffItem {
  id: number;
  username: string;
  isSuperAdmin: boolean;
  isActive: boolean;
  canOwnBots?: boolean;
  planCode?: string;
  createdAt: string;
  permissions: {
    botId: number;
    role: AdminRole;
    bot: { id: number; name: string; username: string | null };
  }[];
}

const ROLE_META: Record<AdminRole, { label: string; cls: string }> = {
  OWNER: {
    label: 'Chủ shop (OWNER)',
    cls: 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300',
  },
  INVENTORY: {
    label: 'Kho hàng (INVENTORY)',
    cls: 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  },
  SUPPORT: {
    label: 'CSKH / BH (SUPPORT)',
    cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  },
  ACCOUNTANT: {
    label: 'Kế toán (ACCOUNTANT)',
    cls: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
  },
};

export function StaffPage() {
  const [params] = useSearchParams();
  const { data: me, isLoading } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ isSuperAdmin: boolean; permissions: { botId: number; role: AdminRole }[] }>('/auth/me'),
  });
  if (isLoading) return null;
  if (me?.isSuperAdmin) return <StaffDirectory />;

  const botId = params.get('bot_id') ?? '';
  const canManage = me?.permissions.some(permission => String(permission.botId) === botId && permission.role === 'OWNER');
  return canManage ? <StaffDirectory key={botId} botId={botId} /> : (
    <SurfaceCard className="p-8 text-sm">Chọn bot bạn sở hữu để quản lý nhân viên.</SurfaceCard>
  );
}

function StaffDirectory({ botId }: { botId?: string }) {
  const botScope = botId ? `?bot_id=${botId}` : '';
  const listPath = `/admin/staff${botScope}`;
  const staffPath = (id: number) => `/admin/staff/${id}${botScope}`;
  const qc = useQueryClient();
  const [notice, setNotice] = useState<{
    msg: string;
    tone: 'success' | 'error';
  } | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StaffItem | null>(null);
  const [grantExisting, setGrantExisting] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [canOwnBots, setCanOwnBots] = useState(false);
  const [planCode, setPlanCode] = useState<PlanCode>('BASIC');
  const [permMap, setPermMap] = useState<Record<number, AdminRole | ''>>({});

  const { data: bots = [] } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<BotOption[]>('/admin/bots'),
  });

  const {
    data: staff = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['staff', botId],
    queryFn: () => apiFetch<StaffItem[]>(listPath),
  });
  const availableBots = botId ? bots.filter(bot => String(bot.id) === botId) : bots;

  const openCreate = (existing = false) => {
    setEditing(null);
    setGrantExisting(existing);
    setUsername('');
    setPassword('');
    setShowPwd(false);
    setIsSuperAdmin(false);
    setIsActive(true);
    setCanOwnBots(false);
    setPlanCode('BASIC');
    setPermMap(botId ? { [Number(botId)]: 'SUPPORT' } : {});
    setModalOpen(true);
  };

  const openEdit = (item: StaffItem) => {
    setEditing(item);
    setGrantExisting(false);
    setUsername(item.username);
    setPassword('');
    setShowPwd(false);
    setIsSuperAdmin(item.isSuperAdmin);
    setIsActive(item.isActive);
    setCanOwnBots(item.canOwnBots ?? false);
    setPlanCode(normalizePlanCode(item.planCode));
    const map: Record<number, AdminRole | ''> = {};
    for (const p of item.permissions) {
      map[p.botId] = p.role;
    }
    setPermMap(map);
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const permissions = Object.entries(permMap)
        .filter(([, role]) => Boolean(role))
        .map(([botId, role]) => ({
          botId: Number(botId),
          role: role as AdminRole,
        }));
      const managedFields = botId ? {} : { isSuperAdmin, isActive, canOwnBots, planCode };

      if (grantExisting && botId) {
        return apiFetch(`/admin/staff/grants${botScope}`, {
          method: 'POST',
          body: JSON.stringify({ username: username.trim(), role: permMap[Number(botId)] }),
        });
      }
      if (editing) {
        return apiFetch(staffPath(editing.id), {
          method: 'PATCH',
          body: JSON.stringify({
            ...managedFields,
            permissions,
            ...(!botId && password.trim() ? { password: password.trim() } : {}),
          }),
        });
      }
      return apiFetch(listPath, {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password: password.trim(),
          ...managedFields,
          permissions,
        }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['staff'] });
      setModalOpen(false);
      setNotice({
        msg: editing
          ? `Đã cập nhật phân quyền cho "${editing.username}".`
          : grantExisting ? `Đã cấp quyền cho "${username.trim()}".` : `Đã tạo tài khoản "${username.trim()}".`,
        tone: 'success',
      });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Lỗi lưu tài khoản',
        tone: 'error',
      }),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: (item: StaffItem) =>
      apiFetch(staffPath(item.id), {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !item.isActive }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['staff'] }),
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Không thể thay đổi trạng thái',
        tone: 'error',
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiFetch(staffPath(id), { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['staff'] });
      setNotice({ msg: botId ? 'Đã thu hồi quyền trên bot.' : 'Đã xoá tài khoản nhân sự.', tone: 'success' });
    },
    onError: (err) =>
      setNotice({
        msg: err instanceof Error ? err.message : 'Không thể xoá',
        tone: 'error',
      }),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMutation.mutate();
  };

  if (error) {
    return (
      <SurfaceCard className="p-8 text-center space-y-2">
        <div className="text-sm font-semibold text-[#1c2220] dark:text-white">
          Không có quyền truy cập
        </div>
        <p className="text-xs text-[#64706c]">
          {error instanceof Error
            ? error.message
            : 'Không thể tải danh sách nhân sự.'}
        </p>
      </SurfaceCard>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Nhân sự & Phân quyền"
        subtitle={botId ? 'Tạo tài khoản và cấp quyền nhân viên trên bot đang xem.' : 'Quản lý chủ bot, gói dịch vụ và tài khoản nhân sự.'}
        actions={
          <>
            {botId && <Button size="toolbar" variant="toolbarSecondary" onClick={() => openCreate(true)}>
              Cấp quyền tài khoản có sẵn
            </Button>}
            <Button size="toolbar" variant="toolbarPrimary" type="button" onClick={() => openCreate()}>
              <Plus className="h-3.5 w-3.5" />
              Thêm tài khoản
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

      {/* Role Legend Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            role: 'OWNER' as AdminRole,
            desc: 'Toàn quyền cấu hình Bot, kho, đơn hàng và bảo hành của bot được gán.',
          },
          {
            role: 'INVENTORY' as AdminRole,
            desc: 'Chuyên nạp kho tài khoản, quản lý danh mục & sản phẩm.',
          },
          {
            role: 'SUPPORT' as AdminRole,
            desc: 'Xử lý ticket báo lỗi, trả lời khách và đổi bảo hành 1-1.',
          },
          {
            role: 'ACCOUNTANT' as AdminRole,
            desc: 'Xem doanh thu, đối soát đơn hàng và xuất báo cáo CSV.',
          },
        ].map((item) => (
          <SurfaceCard key={item.role} className="p-3.5">
            <span
              className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold ${ROLE_META[item.role].cls}`}
            >
              {ROLE_META[item.role].label}
            </span>
            <p className="mt-2 text-[11.5px] leading-relaxed text-[#64706c] dark:text-slate-400">
              {item.desc}
            </p>
          </SurfaceCard>
        ))}
      </div>

      {/* Staff Table */}
      <SurfaceCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wider text-[#64706c] dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Tài khoản</th>
                <th className="px-4 py-3">Vai trò hệ thống</th>
                <th className="px-4 py-3">Quyền theo Bot</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Ngày tạo</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Đang tải danh sách nhân sự...
                  </td>
                </tr>
              ) : staff.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#8b9490]">
                    Chưa có tài khoản nhân sự nào.
                  </td>
                </tr>
              ) : (
                staff.map((item) => (
                  <tr
                    key={item.id}
                    className="border-t border-neutral-100 transition hover:bg-neutral-50 dark:border-white/[0.06] dark:hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-lg bg-[#1c2220] text-xs font-bold uppercase text-white dark:bg-primary-500">
                          {item.username.slice(0, 1)}
                        </div>
                        <div>
                          <div className="text-[13px] font-semibold text-[#1c2220] dark:text-white">
                            {item.username}
                          </div>
                          <div className="font-mono text-[10.5px] text-[#8b9490]">
                            ID #{item.id}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {item.isSuperAdmin ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#1c2220] px-2.5 py-0.5 text-[11px] font-semibold text-white dark:bg-primary-500">
                          <Shield className="h-3 w-3" />
                          SuperAdmin
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full bg-neutral-100 px-2.5 py-0.5 text-[11px] font-medium text-[#64706c] dark:bg-white/[0.07] dark:text-slate-300">
                          {item.canOwnBots || item.permissions.some(p => p.role === 'OWNER') ? 'Chủ bot' : 'Theo từng bot'}
                        </span>
                      )}
                      {!botId && item.planCode && <span className="ml-2 text-xs">{item.planCode}</span>}
                    </td>
                    <td className="px-4 py-3">
                      {item.isSuperAdmin ? (
                        <span className="text-xs text-[#64706c]">
                          Toàn bộ Bot trong hệ thống
                        </span>
                      ) : item.permissions.length === 0 ? (
                        <span className="text-xs text-[#9aa39f]">
                          Chưa gán Bot nào
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {item.permissions.map((p) => (
                            <span
                              key={p.botId}
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${ROLE_META[p.role].cls}`}
                            >
                              #{p.bot.id} {p.bot.name} · {p.role}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {botId ? <span className="text-xs">{item.isActive ? 'Hoạt động' : 'Đã khoá'}</span> : <ToggleSwitch
                        checked={item.isActive}
                        label={`Bật/tắt ${item.username}`}
                        onChange={() => toggleActiveMutation.mutate(item)}
                      />}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#64706c] whitespace-nowrap">
                      {new Date(item.createdAt).toLocaleDateString('vi-VN')}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button size="toolbar" variant="toolbarSecondary"
                          type="button"
                          onClick={() => openEdit(item)}
                        >
                          <Pencil className="h-3 w-3" />
                          Phân quyền
                        </Button>
                        <Button size="icon-sm" variant="ghost"
                          type="button"
                          onClick={() => {
                            if (
                              window.confirm(
                                botId ? `Thu hồi quyền của "${item.username}" trên bot này?` : `Xoá tài khoản "${item.username}" khỏi hệ thống?`,
                              )
                            ) {
                              deleteMutation.mutate(item.id);
                            }
                          }}
                          className="text-[#8b9490] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400 cursor-pointer"
                          title={botId ? 'Thu hồi quyền' : 'Xoá tài khoản'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SurfaceCard>

      {/* Create / Edit Staff Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing
            ? `Chỉnh sửa tài khoản · ${editing.username}`
            : grantExisting ? 'Cấp quyền tài khoản có sẵn' : 'Thêm tài khoản'
        }
        subtitle="Thiết lập thông tin đăng nhập và quyền quản trị chi tiết trên từng Bot."
        icon={<UserCog className="h-4.5 w-4.5" />}
        maxWidthClass="max-w-2xl"
        footer={
          <>
            {(!botId || (!editing && !grantExisting)) && <span className="text-[11px] text-[#8b9490]">
              Mật khẩu được băm an toàn bằng bcrypt
            </span>}
            <div className="flex items-center gap-2">
              <Button size="toolbar" variant="toolbarSecondary"
                type="button"
                onClick={() => setModalOpen(false)}
              >
                Huỷ
              </Button>
              <Button size="toolbar" variant="toolbarPrimary"
                type="submit"
                form="staff-modal-form"
                disabled={saveMutation.isPending}
              >
                {saveMutation.isPending
                  ? 'Đang lưu...'
                  : editing
                    ? 'Lưu thay đổi'
                    : grantExisting ? 'Cấp quyền' : 'Tạo tài khoản'}
              </Button>
            </div>
          </>
        }
      >
        <form
          id="staff-modal-form"
          autoComplete="off"
          onSubmit={handleSubmit}
          className="space-y-4"
        >
          {(!botId || !editing) && <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Tên đăng nhập <span className="text-red-500">*</span>
              </label>
              <Input
                required
                disabled={Boolean(editing)}
                name="staff_login_name"
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="VD: cskh_shop1"
                className={`${botInput} disabled:opacity-60`}
              />
            </div>

            {!grantExisting && <div>
              <label className="mb-1 block text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                {editing ? 'Đổi mật khẩu (để trống nếu giữ)' : 'Mật khẩu *'}
              </label>
              <div className="relative">
                <Input
                  required={!editing}
                  type={showPwd ? 'text' : 'password'}
                  name="staff_new_password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Tối thiểu 6 ký tự"
                  className={`${botInput} pr-9`}
                />
                <Button size="icon-sm" variant="ghost"
                  type="button"
                  aria-label={showPwd ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  onClick={() => setShowPwd((v) => !v)}
                  className="absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground"
                >
                  {showPwd ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
            </div>}
          </div>}

          {!botId && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
              <div>
                <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                  Quyền SuperAdmin
                </div>
                <div className="text-[11px] text-[#8b9490]">
                  Quản lý mọi Bot & tạo nhân sự
                </div>
              </div>
              <ToggleSwitch
                checked={isSuperAdmin}
                onChange={() => setIsSuperAdmin((v) => !v)}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
              <div>
                <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                  Trạng thái hoạt động
                </div>
                <div className="text-[11px] text-[#8b9490]">
                  Tắt để tạm khoá đăng nhập
                </div>
              </div>
              <ToggleSwitch
                checked={isActive}
                onChange={() => setIsActive((v) => !v)}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold">Cho phép tạo bot</span>
              <ToggleSwitch checked={canOwnBots} onChange={() => setCanOwnBots(value => !value)} />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold">Gói dịch vụ</span>
              <Select value={planCode} onValueChange={value => setPlanCode(value as PlanCode)}>
                <SelectTrigger className="w-32" aria-label="Gói dịch vụ"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="LITE">LITE</SelectItem>
                  <SelectItem value="BASIC">BASIC</SelectItem>
                  <SelectItem value="PREMIUM">PREMIUM</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>}

          {!isSuperAdmin && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#1c2220] dark:text-slate-200">
                Phân quyền theo từng Bot
              </div>
              <div className="max-h-56 divide-y divide-neutral-100 overflow-y-auto rounded-xl border border-neutral-200 dark:divide-white/[0.06] dark:border-white/10">
                {availableBots.length === 0 ? (
                  <div className="p-4 text-center text-xs text-[#8b9490]">
                    Chưa có Bot nào để gán quyền.
                  </div>
                ) : (
                  availableBots.map((b) => (
                    <div
                      key={b.id}
                      className="flex flex-col gap-3 bg-white px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:bg-[#121816]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[#1c2220] dark:text-white">
                          #{b.id} · {b.name}
                        </div>
                        <div className="text-[11px] text-[#8b9490]">
                          {b.username ? `@${b.username}` : 'Chưa đồng bộ'}
                        </div>
                      </div>
                      <Select
                        value={permMap[b.id] || 'none'}
                        onValueChange={value => setPermMap(prev => ({
                          ...prev,
                          [b.id]: value === 'none' ? '' : value as AdminRole,
                        }))}
                      >
                        <SelectTrigger size="sm" aria-label={`Quyền trên bot ${b.name}`} className="sm:w-60 sm:shrink-0"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {!botId && <SelectItem value="none">— Không cấp quyền —</SelectItem>}
                          {!botId && <SelectItem value="OWNER">Chủ shop (OWNER)</SelectItem>}
                          <SelectItem value="INVENTORY">Kho hàng (INVENTORY)</SelectItem>
                          <SelectItem value="SUPPORT">CSKH / Bảo hành (SUPPORT)</SelectItem>
                          <SelectItem value="ACCOUNTANT">Kế toán (ACCOUNTANT)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
