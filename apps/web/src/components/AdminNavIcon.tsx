import { cn } from '../lib/utils';

const glyphs = {
  overview: (
    <>
      <rect x="2" y="10" width="4" height="8" rx="1.3" opacity=".55" />
      <rect x="8" y="2" width="4" height="16" rx="1.3" />
      <rect x="14" y="6" width="4" height="12" rx="1.3" opacity=".75" />
    </>
  ),
  telegram: (
    <>
      <path d="m6.2 11.7 1.5 5c.2.6.7.7 1.1.3l2.6-2.5-3-2 6.4-6.2Z" opacity=".55" />
      <path d="M2 9.2 17.2 3c1.1-.5 1.8.1 1.5 1.5l-2.6 12c-.2 1.1-.9 1.3-1.8.7l-6-4.4 6.2-6c.3-.3 0-.5-.3-.3l-8 5.2-4.1-1.3c-.9-.3-.9-.9-.1-1.2Z" />
    </>
  ),
  sales: (
    <>
      <path d="M6.5 7V5.8a3.5 3.5 0 0 1 7 0V7" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path fillRule="evenodd" d="M4.8 6h10.4c1.1 0 1.8.7 1.9 1.8l.8 8a2.1 2.1 0 0 1-2.1 2.3H4.2a2.1 2.1 0 0 1-2.1-2.3l.8-8C3 6.7 3.7 6 4.8 6Zm1.7 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" />
    </>
  ),
  customers: (
    <>
      <path opacity=".55" d="M11.4 4.2a3 3 0 1 1 0 4.6 4.7 4.7 0 0 0 0-4.6Zm.4 6.7c3.6-.8 7.1 1.4 7.1 4.4 0 .9-.6 1.4-1.5 1.4h-2.7c.4-2.4-.8-4.4-2.9-5.8Z" />
      <circle cx="7.3" cy="6.5" r="3.3" />
      <path d="M1.1 16c0-2.9 2.8-5 6.2-5s6.2 2.1 6.2 5c0 .8-.6 1.3-1.4 1.3H2.5c-.8 0-1.4-.5-1.4-1.3Z" />
    </>
  ),
  wallet: (
    <>
      <path d="M2 7V6c0-1.3.7-2 2-2.3l9-2c1.4-.3 2.2.5 2.2 1.7V7Z" opacity=".55" />
      <path d="M4.2 5.4h11.6c1.3 0 2.2.9 2.2 2.2v1.2h-4a2.7 2.7 0 1 0 0 5.4h4v1.2c0 1.3-.9 2.2-2.2 2.2H4.2c-1.3 0-2.2-.9-2.2-2.2V7.6c0-1.3.9-2.2 2.2-2.2Z" />
      <rect x="12.6" y="10.1" width="6.1" height="2.8" rx="1.4" opacity=".7" />
    </>
  ),
  system: (
    <path fillRule="evenodd" d="M9.3 1.7a1.9 1.9 0 0 1 1.4 0l6 2.3c.6.2.9.7.9 1.3v3.1c0 4.5-2.5 7.7-6.9 10a1.6 1.6 0 0 1-1.4 0c-4.4-2.3-6.9-5.5-6.9-10V5.3c0-.6.3-1.1.9-1.3ZM10 6a2.2 2.2 0 0 0-1 4.2l-.5 2.7c-.1.5.1.7.6.7h1.8c.5 0 .7-.2.6-.7l-.5-2.7A2.2 2.2 0 0 0 10 6Z" />
  ),
  account: (
    <>
      <circle cx="10" cy="5.9" r="4" />
      <path d="M2.8 16.6c0-3.3 3.3-5.3 7.2-5.3s7.2 2 7.2 5.3c0 1.1-.8 1.5-1.8 1.5H4.6c-1 0-1.8-.4-1.8-1.5Z" />
    </>
  ),
};

export type AdminNavIconName = keyof typeof glyphs;

export function AdminNavIcon({ name, current }: { name: AdminNavIconName; current: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={cn('size-[18px]', !current && 'text-muted-ink dark:text-muted-foreground')}
    >
      {glyphs[name]}
    </svg>
  );
}
