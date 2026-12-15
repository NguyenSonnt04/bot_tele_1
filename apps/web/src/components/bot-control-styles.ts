import { INPUT_CLS, SELECT_CLS } from './ui';

const fieldFocus = 'focus:ring-0 focus:border-primary-500/65 focus-visible:ring-0 focus-visible:border-primary-500/65 dark:focus-visible:border-primary-400/70';
export const botField = `${INPUT_CLS} ${fieldFocus} font-normal shadow-none md:text-xs`;
export const botInput = `${botField} h-8.5`;
export const botSelect = `${SELECT_CLS} ${fieldFocus} w-full cursor-pointer shadow-none data-[size=sm]:h-8.5`;
export const botMenu = 'w-[var(--radix-select-trigger-width)] rounded-lg border-border';
export const botOption = 'cursor-pointer rounded-md text-xs data-[state=checked]:font-semibold focus:bg-primary-50 dark:focus:bg-primary-500/20';
export const botSwitch = 'cursor-pointer data-[size=default]:h-5.5 data-[size=default]:w-10 data-[state=checked]:bg-primary-500 data-[state=unchecked]:bg-[#d5d4ce] dark:data-[state=unchecked]:bg-slate-700 focus-visible:ring-primary-500/30 [&_[data-slot=switch-thumb]]:bg-white [&_[data-slot=switch-thumb]]:shadow-xs [&_[data-state=checked]]:translate-x-[20px] [&_[data-state=unchecked]]:translate-x-[2px]';
