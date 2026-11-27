import { ReactNode } from 'react';
import { X } from 'lucide-react';

export function ToggleSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-primary-500/30 cursor-pointer disabled:opacity-50 ${
        checked
          ? 'bg-[#24945f]'
          : 'bg-[#d4d8dc] dark:bg-slate-700'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform duration-200 ${
          checked ? 'translate-x-[20px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

export function SurfaceCard({
  children,
  className = '',
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl border border-[#e6e6e6] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:border-white/[0.08] dark:bg-[#12161f] ${className}`}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-[-0.025em] text-[#252b31] dark:text-white">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-sm text-[#6d7878] dark:text-slate-400">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function NoticeBanner({
  message,
  tone = 'info',
  onClose,
}: {
  message: string;
  tone?: 'info' | 'success' | 'error';
  onClose: () => void;
}) {
  const styles =
    tone === 'error'
      ? 'border-red-200 bg-red-50/90 text-red-700 dark:border-red-400/20 dark:bg-red-500/10 dark:text-red-300'
      : tone === 'success'
        ? 'border-emerald-200 bg-[#e8f7ef] text-[#1c7c4e] dark:border-emerald-400/20 dark:bg-emerald-500/10 dark:text-emerald-300'
        : 'border-primary-200 bg-primary-50 text-primary-700 dark:border-primary-400/20 dark:bg-primary-500/10 dark:text-primary-300';

  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-sm font-medium ${styles}`}
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onClose}
        className="rounded-full p-1 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
        aria-label="Đóng thông báo"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export const INPUT_CLS =
  'w-full rounded-xl border border-[#e6e6e6] bg-[#fafafa] px-3.5 py-2.5 text-sm text-[#252b31] placeholder:text-[#9aa3a3] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-primary-500/10 dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-slate-500 dark:focus:border-primary-400 dark:focus:bg-[#171c28]';

export const SELECT_CLS =
  'rounded-xl border border-[#e6e6e6] bg-white px-3.5 py-2.5 text-sm text-[#252b31] transition focus:border-primary-500 focus:outline-none focus:ring-4 focus:ring-primary-500/10 dark:border-white/10 dark:bg-[#171c28] dark:text-slate-100';

/* Signature Roboticvn charcoal pill primary button */
export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-full bg-[#252b31] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#171c20] active:scale-[0.99] disabled:opacity-50 dark:bg-primary-500 dark:hover:bg-primary-600 cursor-pointer';

export const BTN_ACCENT =
  'inline-flex items-center justify-center gap-2 rounded-full bg-primary-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-600 active:scale-[0.99] disabled:opacity-50 cursor-pointer';

export const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-full border border-[#e6e6e6] bg-white px-4 py-2 text-sm font-medium text-[#252b31] transition hover:bg-[#f5f5f5] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer';
