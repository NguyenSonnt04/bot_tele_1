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
import { apiFetch, currentSessionId } from '../lib/api';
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
        Chỉ quản trị viên hệ thống có thể thay đổi các giá trị mặc định. Trang mở đầu áp dụng sau lần đăng nhập tiếp theo.
      </div>
      <div className="border-y border-border">
        <SettingRow label="Ngôn ngữ hệ thống" description="Lưu ngôn ngữ mặc định. Giao diện quản trị hiện vẫn dùng tiếng Việt.">
          <Select value={settings.data?.language ?? ''} disabled={!settings.data || !canEdit} onValueChange={value => update({ language: value })}>
            <SelectTrigger className="w-36" aria-label="Ngôn ngữ hệ thống"><SelectValue placeholder="Chọn ngôn ngữ" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="vi">Tiếng Việt</SelectItem>
              <SelectItem value="en">English</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow label="Múi giờ" description="Lưu múi giờ mặc định. Đối soát và chốt sổ vẫn theo giờ Việt Nam (UTC+7).">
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
        <SettingRow label="Tiền tệ mặc định" description="Giao dịch và báo cáo nội địa vẫn dùng VND. Lựa chọn này không quy đổi số tiền.">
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
  const identity = useQuery({
    queryKey: ['auth-me'], queryFn: () => apiFetch<{ id: string | number }>('/auth/me'), retry: false,
  });
  const account = String(identity.data?.id ?? '');
  if (identity.isPending) return <p role="status">Đang xác minh tài khoản…</p>;
  if (identity.isError || !/^[1-9]\d*$/.test(account)) return <div role="alert" className="text-sm text-destructive">
    Không xác minh được tài khoản.
    <Button variant="link" size="toolbar" disabled={identity.isFetching} onClick={() => identity.refetch()}>Thử lại</Button>
  </div>;
  return <AccountNotifications key={account} storageKey={'botdesk_notification_preferences:' + account} />;
}

function loadPreferences(key: string) {
  try {
    // The legacy unscoped value has no reliable owner. Never import it.
    const raw = localStorage.getItem(key);
    if (raw === null) return { preferences: defaultNotifications, error: '' };
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).length === Object.keys(defaultNotifications).length &&
        Object.keys(defaultNotifications).every(k => typeof (value as Record<string, unknown>)[k] === 'boolean')) {
      return { preferences: value as typeof defaultNotifications, error: '' };
    }
  } catch { /* Report malformed JSON and inaccessible storage below. */ }
  return { preferences: defaultNotifications, error: 'Không đọc được tùy chọn đã lưu. Đang hiển thị giá trị mặc định.' };
}

function AccountNotifications({ storageKey }: { storageKey: string }) {
  const [session] = useState(currentSessionId);
  const [{ preferences, error }, setState] = useState(() => loadPreferences(storageKey));
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key !== storageKey && event.key !== null) return;
      setSaved(false);
      setState(loadPreferences(storageKey));
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [storageKey]);

  const update = (key: NotificationKey, value: boolean) => {
    const next = { ...preferences, [key]: value };
    setSaved(false);
    try {
      if (!session || session !== currentSessionId()) {
        setState({ preferences, error: 'Phiên đăng nhập đã thay đổi. Hãy tải lại trang.' });
        return;
      }
      const raw = JSON.stringify(next);
      localStorage.setItem(storageKey, raw);
      if (localStorage.getItem(storageKey) !== raw) throw new Error();
      setState({ preferences: next, error: '' });
      setSaved(true);
    } catch {
      setState({ preferences, error: 'Không lưu được tùy chọn. Hãy kiểm tra quyền lưu trữ của trình duyệt.' });
    }
  };

  return (
    <div>
      <div className="mb-4 rounded-xl border border-border bg-muted/25 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        Các lựa chọn này chỉ được lưu cho tài khoản của bạn trên trình duyệt này. Chúng không bật gửi cảnh báo
        và không đồng bộ sang thiết bị khác. Thông báo hỗ trợ khách hàng được cài riêng theo từng bot.
      </div>
      <div className="border-y border-border">
        <SettingRow label="Thông báo trên trình duyệt" description="Tùy chọn hiển thị sự kiện cần xử lý.">
          <Switch checked={preferences.browser} onCheckedChange={value => update('browser', value)} aria-label="Thông báo trên trình duyệt" />
        </SettingRow>
        <SettingRow label="Cảnh báo bảo mật" description="Đăng nhập mới, đổi mật khẩu hoặc phiên đăng nhập bất thường.">
          <Switch checked={preferences.security} onCheckedChange={value => update('security', value)} aria-label="Cảnh báo bảo mật" />
        </SettingRow>
        <SettingRow label="Lỗi dịch vụ và bot" description="Sự cố mất kết nối bot hoặc lỗi hệ thống.">
          <Switch checked={preferences.service} onCheckedChange={value => update('service', value)} aria-label="Lỗi dịch vụ và bot" />
        </SettingRow>
        <SettingRow label="Đơn hàng mới" description="Đơn hàng mới cần xử lý.">
          <Switch checked={preferences.orders} onCheckedChange={value => update('orders', value)} aria-label="Đơn hàng mới" />
        </SettingRow>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      {saved && <p role="status" className="mt-3 text-xs text-muted-foreground">Đã lưu tùy chọn trên trình duyệt này.</p>}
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
