import { ReactNode, useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';

export function TelegramLogo({
  className = 'h-9 w-9',
}: {
  className?: string;
}) {
  const gradId = useId();
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle cx="20" cy="20" r="20" fill={`url(#${gradId})`} />
      <path
        d="M28.6 12.6L25.4 27.6C25.16 28.66 24.53 28.92 23.64 28.42L18.78 24.84L16.43 27.1C16.17 27.36 15.95 27.58 15.45 27.58L15.8 22.63L24.81 14.49C25.2 14.14 24.72 13.95 24.2 14.3L13.06 21.31L8.27 19.81C7.23 19.48 7.21 18.77 8.49 18.27L27.22 11.05C28.09 10.73 28.85 11.25 28.6 12.6Z"
        fill="white"
      />
      <defs>
        <linearGradient
          id={gradId}
          x1="20"
          y1="0"
          x2="20"
          y2="40"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#37AEE2" />
          <stop offset="1" stopColor="#1E96C8" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  rawIcon = false,
  footer,
  maxWidthClass = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  rawIcon?: boolean;
  footer?: ReactNode;
  maxWidthClass?: string;
  children: ReactNode;
}) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
    } else if (rendered) {
      setClosing(true);
      const timer = setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 170);
      return () => clearTimeout(timer);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!rendered) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
      <div
        onClick={onClose}
        className={`fixed inset-0 bg-[#111715]/45 backdrop-blur-[3px] ${
          closing ? 'animate-modal-backdrop-out' : 'animate-modal-backdrop-in'
        }`}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 flex max-h-[90vh] w-full flex-col ${maxWidthClass} overflow-hidden rounded-2xl border border-[#e5e3dd] bg-white shadow-[0_28px_80px_-16px_rgba(16,24,20,0.32)] dark:border-white/10 dark:bg-[#121816] ${
          closing ? 'animate-modal-panel-out' : 'animate-modal-panel-in'
        }`}
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#efede8] bg-[#faf9f6] px-6 py-4 dark:border-white/[0.08] dark:bg-[#161d1a]">
          <div className="flex items-center gap-3.5 min-w-0">
            {icon &&
              (rawIcon ? (
                <div className="shrink-0">{icon}</div>
              ) : (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-500/12 text-primary-600 dark:bg-primary-500/20 dark:text-primary-300">
                  {icon}
                </div>
              ))}
            <div className="min-w-0">
              <h2 className="text-[16px] font-bold tracking-[-0.015em] text-[#1c2220] dark:text-white">
                {title}
              </h2>
              {subtitle && (
                <p className="mt-0.5 text-xs leading-relaxed text-[#64706c] dark:text-slate-400">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#64706c] transition hover:bg-black/[0.06] hover:text-[#1c2220] dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="overflow-y-auto px-6 py-5">{children}</div>

        {/* Modal Footer */}
        {footer && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#efede8] bg-[#faf9f6]/80 px-6 py-3.5 dark:border-white/[0.07] dark:bg-[#151c19]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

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
        checked ? 'bg-primary-500' : 'bg-[#d5d4ce] dark:bg-slate-700'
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
      className={`rounded-2xl border border-[#e7e5e0] bg-white shadow-[0_1px_3px_rgba(28,34,32,0.03)] dark:border-white/[0.08] dark:bg-[#121816] ${className}`}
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
        <h1 className="text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-[#1c2220] dark:text-white">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-sm text-[#64706c] dark:text-slate-400">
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
        ? 'border-primary-200 bg-primary-50 text-primary-700 dark:border-primary-400/25 dark:bg-primary-500/15 dark:text-primary-300'
        : 'border-amber-200 bg-amber-50/80 text-amber-800 dark:border-amber-400/20 dark:bg-amber-500/10 dark:text-amber-300';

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
  'w-full rounded-lg border border-[#e3e1db] bg-[#faf9f6] px-3 py-2 text-xs text-[#1c2220] placeholder:text-[#96a09c] transition focus:border-primary-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-slate-500 dark:focus:border-primary-400 dark:focus:bg-[#17201d]';

export const SELECT_CLS =
  'h-8.5 rounded-lg border border-[#e3e1db] bg-white px-3 text-xs text-[#1c2220] transition focus:border-primary-500 focus:outline-none focus:ring-3 focus:ring-primary-500/12 dark:border-white/10 dark:bg-[#17201d] dark:text-slate-100';

export const BTN_PRIMARY =
  'inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg bg-[#1c2220] px-3.5 text-xs font-semibold text-white transition hover:bg-[#101413] active:scale-[0.99] disabled:opacity-50 dark:bg-primary-500 dark:hover:bg-primary-600 cursor-pointer';

export const BTN_ACCENT =
  'inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg bg-primary-500 px-3.5 text-xs font-semibold text-white transition hover:bg-primary-600 active:scale-[0.99] disabled:opacity-50 cursor-pointer';

export const BTN_SECONDARY =
  'inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg border border-[#e3e1db] bg-white px-3 text-xs font-medium text-[#1c2220] transition hover:bg-[#f4f3ee] dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:bg-white/[0.08] cursor-pointer';
