const inputBase =
  'w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-[#1c2220] placeholder:text-[#96a09c] transition focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-slate-500 dark:focus:bg-[#17201d]';

const fieldFocus = 'focus:ring-0 focus:border-primary-500/65 focus-visible:ring-0 focus-visible:border-primary-500/65 dark:focus-visible:border-primary-400/70';
export const botField = `${inputBase} ${fieldFocus} font-normal shadow-none md:text-xs`;
export const botInput = `${botField} h-8.5`;
export const botSelect = `w-full min-w-0 cursor-pointer rounded-lg border border-neutral-200 bg-white px-3 text-left text-xs font-normal text-foreground shadow-none transition outline-none dark:border-white/10 dark:bg-[#17201d] dark:text-slate-100 ${fieldFocus}`;
export const botMenu = 'rounded-lg border border-border bg-popover text-popover-foreground shadow-md';
export const botOption = 'cursor-pointer rounded-md text-xs data-[state=checked]:font-semibold data-[highlighted]:bg-primary-50 dark:data-[highlighted]:bg-primary-500/20';
