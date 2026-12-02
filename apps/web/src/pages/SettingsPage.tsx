import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Languages, Monitor, ShieldCheck } from 'lucide-react';
import { SecuritySettings } from '../components/SecuritySettings';
import { Button } from '../components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Switch } from '../components/ui/switch';
import { apiFetch } from '../lib/api';
import { useTheme } from '../lib/theme';

const categories = [
  { id: 'language', group: 'Hệ thống', label: 'Ngôn ngữ', icon: Languages },
  { id: 'appearance', group: 'Hệ thống', label: 'Giao diện', icon: Monitor },
  { id: 'security', group: 'Tài khoản', label: 'Bảo mật', icon: ShieldCheck },
];

function LanguageSettings() {
  const qc = useQueryClient();
  const { data: me } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ isSuperAdmin: boolean }>('/auth/me'),
  });
  const settings = useQuery({
    queryKey: ['system-settings'],
    queryFn: () => apiFetch<{ language: string }>('/admin/system-settings'),
  });
  const save = useMutation({
    mutationFn: (language: string) => apiFetch<{ language: string }>('/admin/system-settings', {
      method: 'PATCH', body: JSON.stringify({ language }),
    }),
    onSuccess: data => { qc.setQueryData(['system-settings'], data); },
  });

  return (
    <div className="border-y border-border py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Ngôn ngữ hệ thống</p>
          <p className="mt-1 text-xs text-muted-foreground">Lưu lựa chọn cho toàn hệ thống. Giao diện hiện dùng tiếng Việt.</p>
        </div>
        <Select value={settings.data?.language ?? ''} disabled={!settings.data || !me?.isSuperAdmin || save.isPending} onValueChange={value => save.mutate(value)}>
          <SelectTrigger aria-label="Ngôn ngữ hệ thống"><SelectValue placeholder="Chọn ngôn ngữ" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="vi">Tiếng Việt</SelectItem>
            <SelectItem value="en">English</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {settings.isError && <Button variant="link" onClick={() => settings.refetch()}>Tải lại cài đặt</Button>}
      {save.isError && <p role="alert" className="mt-2 text-sm text-destructive">{save.error.message}</p>}
      {save.isSuccess && <p role="status" className="mt-2 text-xs text-muted-foreground">Đã lưu ngôn ngữ hệ thống.</p>}
    </div>
  );
}

export function SettingsPage() {
  return (
    <div className="flex min-h-[60vh] flex-col overflow-hidden rounded-2xl border border-border">
      <h1 className="border-b border-border px-5 py-4 text-lg font-semibold">Cài đặt dự án</h1>
      <SettingsContent />
    </div>
  );
}

export function SettingsContent({ onNavigate }: { onNavigate?: () => void }) {
  const [selected, setSelected] = useState('language');
  const themeId = useId();
  const { theme, toggleTheme } = useTheme();
  const active = categories.find(item => item.id === selected) ?? categories[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
      <nav aria-label="Danh mục cài đặt" className="thin-scroll hidden w-52 shrink-0 overflow-y-auto border-r border-border bg-muted/25 px-3 py-5 sm:block lg:w-56">
        {categories.map(({ id, label, group, icon: Icon }, index) => (
          <div key={id}>
            {categories[index - 1]?.group !== group && (
              <p className={`mb-2 px-3 text-xs font-semibold text-muted-foreground ${index ? 'mt-6' : ''}`}>{group}</p>
            )}
            <Button variant="ghost" aria-current={active.id === id ? 'true' : undefined} onClick={() => setSelected(id)}
              className="mb-0.5 w-full justify-start gap-2.5 rounded-lg px-3 text-[13px] font-normal aria-[current=true]:bg-muted aria-[current=true]:font-semibold">
              <Icon aria-hidden="true" />{label}
            </Button>
          </div>
        ))}
      </nav>
      <div className="border-b border-border px-4 py-3 sm:hidden">
        <Select value={active.id} onValueChange={setSelected}>
          <SelectTrigger className="w-full" aria-label="Danh mục cài đặt"><SelectValue /></SelectTrigger>
          <SelectContent>{categories.map(item => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <section key={active.id} aria-label={active.label} className="thin-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-6 md:px-9 md:py-9">
        <div className="mx-auto max-w-5xl">
          <h2 className="mb-7 text-xl font-semibold tracking-tight">{active.label}</h2>
          {active.id === 'language' && <LanguageSettings />}
          {active.id === 'security' && <SecuritySettings onNavigate={onNavigate} />}
          {active.id === 'appearance' && (
            <div className="flex items-center gap-4 border-y border-border py-5">
              <div className="flex-1">
                <label htmlFor={themeId} className="cursor-pointer text-sm font-medium">Chế độ tối</label>
                <p id={`${themeId}-scope`} className="mt-1 text-xs leading-relaxed text-muted-foreground">Áp dụng cho mọi trang quản trị trên trình duyệt này.</p>
              </div>
              <Switch id={themeId} checked={theme === 'dark'} onCheckedChange={toggleTheme} aria-describedby={`${themeId}-scope`} />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
