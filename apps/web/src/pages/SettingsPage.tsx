import { useEffect, useId, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  ClipboardList,
  LockKeyhole,
  Monitor,
  Settings2,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/ui';
import { SecuritySettings } from '../components/SecuritySettings';
import { Button } from '../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Switch } from '../components/ui/switch';
import { apiFetch } from '../lib/api';
import { useTheme } from '../lib/theme';

interface SystemSettings {
  language: string;
  timezone: string;
  currency: string;
  defaultLandingPage: string;
}

const categories = [
  { id: 'general', group: 'Hệ thống', label: 'Chung', icon: Settings2 },
  { id: 'appearance', group: 'Hệ thống', label: 'Giao diện', icon: Monitor },
  { id: 'notifications', group: 'Hệ thống', label: 'Thông báo', icon: Bell },
  { id: 'security', group: 'Tài khoản', label: 'Bảo mật', icon: ShieldCheck },
  { id: 'members', group: 'Quản trị', label: 'Thành viên & quyền', icon: Users },
  { id: 'activity', group: 'Quản trị', label: 'Nhật ký hoạt động', icon: ClipboardList },
];

function SettingRow({ label, description, children }: { label: string; description: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border py-5 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold">{label}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function GeneralSettings() {
  const qc = useQueryClient();
  const { data: me } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ isSuperAdmin: boolean }>('/auth/me'),
  });
  const settings = useQuery({
    queryKey: ['system-settings'],
    queryFn: () => apiFetch<SystemSettings>('/admin/system-settings'),
  });
  const save = useMutation({
    mutationFn: (patch: Partial<SystemSettings>) => apiFetch<SystemSettings>('/admin/system-settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
    onSuccess: data => qc.setQueryData(['system-settings'], data),
  });

  const canEdit = Boolean(me?.isSuperAdmin) && !save.isPending;
  const update = (patch: Partial<SystemSettings>) => save.mutate(patch);

  return (
    <div>
      <div className="mb-4 rounded-xl border border-primary-500/20 bg-primary-500/5 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        Các lựa chọn bên dưới được dùng làm mặc định cho toàn bộ hệ thống. Chỉ quản trị viên mới có thể thay đổi.
      </div>
      <div className="border-y border-border">
        <SettingRow label="Ngôn ngữ hệ thống" description="Ngôn ngữ mặc định cho màn quản trị.">
          <Select value={settings.data?.language ?? ''} disabled={!settings.data || !canEdit} onValueChange={value => update({ language: value })}>
            <SelectTrigger className="w-36" aria-label="Ngôn ngữ hệ thống"><SelectValue placeholder="Chọn ngôn ngữ" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="vi">Tiếng Việt</SelectItem>
              <SelectItem value="en">English</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow label="Múi giờ" description="Dùng khi hiển thị thời gian đơn hàng, nhật ký và báo cáo.">
          <Select value={settings.data?.timezone ?? ''} disabled={!settings.data || !canEdit} onValueChange={value => update({ timezone: value })}>
            <SelectTrigger className="w-48" aria-label="Múi giờ hệ thống"><SelectValue placeholder="Chọn múi giờ" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="Asia/Ho_Chi_Minh">GMT+07:00 · Việt Nam</SelectItem>
              <SelectItem value="Asia/Bangkok">GMT+07:00 · Bangkok</SelectItem>
              <SelectItem value="Asia/Singapore">GMT+08:00 · Singapore</SelectItem>
              <SelectItem value="UTC">UTC</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow label="Tiền tệ mặc định" description="Đơn vị tiền tệ dùng trong doanh thu và báo cáo.">
          <Select value={settings.data?.currency ?? ''} disabled={!settings.data || !canEdit} onValueChange={value => update({ currency: value })}>
            <SelectTrigger className="w-44" aria-label="Tiền tệ mặc định"><SelectValue placeholder="Chọn tiền tệ" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="VND">VND · Việt Nam đồng</SelectItem>
              <SelectItem value="USD">USD · US Dollar</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow label="Trang mở đầu" description="Trang được mở sau khi quản trị viên đăng nhập.">
          <Select value={settings.data?.defaultLandingPage ?? ''} disabled={!settings.data || !canEdit} onValueChange={value => update({ defaultLandingPage: value })}>
            <SelectTrigger className="w-44" aria-label="Trang mở đầu"><SelectValue placeholder="Chọn trang" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="/admin/dashboard">Tổng quan</SelectItem>
              <SelectItem value="/admin/orders">Đơn hàng</SelectItem>
              <SelectItem value="/admin/products">Sản phẩm & kho</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
      </div>
      {settings.isError && <Button size="toolbar" variant="link" onClick={() => settings.refetch()}>Tải lại cài đặt</Button>}
      {save.isError && <p role="alert" className="mt-3 text-sm text-destructive">{save.error.message}</p>}
      {save.isSuccess && <p role="status" className="mt-3 text-xs text-muted-foreground">Đã lưu cài đặt hệ thống.</p>}
    </div>
  );
}

function AppearanceSettings() {
  const themeId = useId();
  const { theme, toggleTheme } = useTheme();
  return (
    <div className="border-y border-border">
      <SettingRow label="Chế độ tối" description="Áp dụng cho mọi trang quản trị trên trình duyệt này.">
        <Switch id={themeId} checked={theme === 'dark'} onCheckedChange={toggleTheme} aria-label="Bật chế độ tối" />
      </SettingRow>
    </div>
  );
}

type NotificationKey = 'browser' | 'security' | 'service' | 'orders';
const defaultNotifications: Record<NotificationKey, boolean> = { browser: true, security: true, service: true, orders: true };

function NotificationSettings() {
  const [preferences, setPreferences] = useState(defaultNotifications);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('botdesk_notification_preferences');
      if (raw) setPreferences({ ...defaultNotifications, ...JSON.parse(raw) });
    } catch {
      // Keep safe defaults when browser storage is unavailable.
    }
  }, []);

  const update = (key: NotificationKey, value: boolean) => {
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    setSaved(true);
    localStorage.setItem('botdesk_notification_preferences', JSON.stringify(next));
    window.setTimeout(() => setSaved(false), 1800);
  };

  return (
    <div>
      <div className="mb-4 rounded-xl border border-border bg-muted/25 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        Tùy chọn này áp dụng cho thông báo của tài khoản đang đăng nhập trên trình duyệt hiện tại.
      </div>
      <div className="border-y border-border">
        <SettingRow label="Thông báo trên trình duyệt" description="Hiển thị thông báo khi có sự kiện cần xử lý.">
          <Switch checked={preferences.browser} onCheckedChange={value => update('browser', value)} aria-label="Thông báo trên trình duyệt" />
        </SettingRow>
        <SettingRow label="Cảnh báo bảo mật" description="Đăng nhập mới, đổi mật khẩu hoặc phiên đăng nhập bất thường.">
          <Switch checked={preferences.security} onCheckedChange={value => update('security', value)} aria-label="Cảnh báo bảo mật" />
        </SettingRow>
        <SettingRow label="Lỗi dịch vụ và bot" description="Cảnh báo khi bot mất kết nối hoặc hệ thống gặp lỗi.">
          <Switch checked={preferences.service} onCheckedChange={value => update('service', value)} aria-label="Lỗi dịch vụ và bot" />
        </SettingRow>
        <SettingRow label="Đơn hàng mới" description="Thông báo khi phát sinh đơn hàng cần xử lý.">
          <Switch checked={preferences.orders} onCheckedChange={value => update('orders', value)} aria-label="Đơn hàng mới" />
        </SettingRow>
      </div>
      {saved && <p role="status" className="mt-3 text-xs text-muted-foreground">Đã lưu tùy chọn thông báo.</p>}
    </div>
  );
}

function ManagementLink({ icon: Icon, title, description, to, label, onNavigate }: {
  icon: typeof Users;
  title: string;
  description: string;
  to: string;
  label: string;
  onNavigate?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-4">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-500/10 text-primary-600 dark:text-primary-300">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{title}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <Button asChild size="toolbar" variant="outline"><Link to={to} onClick={onNavigate}>{label}</Link></Button>
    </div>
  );
}

function MembersSettings({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-muted/25 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        Quản lý tài khoản quản trị, vai trò và quyền truy cập vào từng khu vực của hệ thống.
      </div>
      <ManagementLink icon={Users} title="Thành viên và phân quyền" description="Thêm nhân sự, khóa tài khoản và gán vai trò Chủ bot, Kho hàng, CSKH hoặc Kế toán." to="/admin/staff" label="Mở quản lý thành viên" onNavigate={onNavigate} />
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ['Quản trị viên', 'Toàn quyền cấu hình hệ thống'],
          ['Chủ bot', 'Quản lý bot được phân công'],
          ['Nhân viên', 'Truy cập theo vai trò'],
        ].map(([title, description]) => (
          <div key={title} className="rounded-xl border border-border p-4">
            <p className="text-xs font-semibold">{title}</p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function ActivitySettings({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-muted/25 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        Nhật ký bất biến ghi lại đăng nhập, thay đổi dữ liệu, phân quyền và các thao tác nhạy cảm trong toàn hệ thống.
      </div>
      <ManagementLink icon={ClipboardList} title="Nhật ký hệ thống" description="Lọc theo người thực hiện, hành động, bot và đối tượng để truy vết thay đổi." to="/admin/audit" label="Mở nhật ký hệ thống" onNavigate={onNavigate} />
      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-200">
        <LockKeyhole className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>Thông tin bí mật như mật khẩu, token và khóa thanh toán luôn được ẩn khỏi nhật ký.</p>
      </div>
    </div>
  );
}

export function SettingsPage() {
  return (
    <div className="w-full max-w-[96rem] space-y-6">
      <PageHeader title="Cài đặt hệ thống" />
      <div className="flex min-h-[60vh] flex-col overflow-hidden rounded-xl border border-border bg-card"><SettingsContent /></div>
    </div>
  );
}

export function SettingsContent({ onNavigate }: { onNavigate?: () => void }) {
  const [selected, setSelected] = useState('general');
  const active = categories.find(item => item.id === selected) ?? categories[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
      <nav aria-label="Danh mục cài đặt" className="thin-scroll hidden w-52 shrink-0 overflow-y-auto border-r border-border bg-muted/25 px-3 py-5 sm:block lg:w-56">
        {categories.map(({ id, label, group, icon: Icon }, index) => (
          <div key={id}>
            {categories[index - 1]?.group !== group && <p className={`mb-2 px-3 text-xs font-semibold text-muted-foreground ${index ? 'mt-6' : ''}`}>{group}</p>}
            <Button size="toolbar" variant="ghost" aria-current={active.id === id ? 'true' : undefined} onClick={() => setSelected(id)} className="mb-0.5 w-full justify-start gap-2.5 px-3 font-normal aria-[current=true]:bg-muted aria-[current=true]:font-semibold"><Icon aria-hidden="true" />{label}</Button>
          </div>
        ))}
      </nav>
      <div className="border-b border-border px-4 py-3 sm:hidden">
        <Select value={active.id} onValueChange={setSelected}>
          <SelectTrigger aria-label="Danh mục cài đặt"><SelectValue /></SelectTrigger>
          <SelectContent>{categories.map(item => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <section key={active.id} aria-label={active.label} className="thin-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-6 md:px-9 md:py-9">
        <div className="mx-auto max-w-5xl">
          <h2 className="mb-5 text-sm font-semibold">{active.label}</h2>
          {active.id === 'general' && <GeneralSettings />}
          {active.id === 'appearance' && <AppearanceSettings />}
          {active.id === 'notifications' && <NotificationSettings />}
          {active.id === 'security' && <SecuritySettings onNavigate={onNavigate} />}
          {active.id === 'members' && <MembersSettings onNavigate={onNavigate} />}
          {active.id === 'activity' && <ActivitySettings onNavigate={onNavigate} />}
        </div>
      </section>
    </div>
  );
}
