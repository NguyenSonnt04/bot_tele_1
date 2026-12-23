import type { ComponentProps } from 'react';
import { RadioGroup as RadioPrimitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export function RadioGroup({ className, ...props }: ComponentProps<typeof RadioPrimitive.Root>) {
  return <RadioPrimitive.Root data-slot="radio-group" className={cn('grid gap-2', className)} {...props} />;
}

export function RadioGroupItem({ className, ...props }: ComponentProps<typeof RadioPrimitive.Item>) {
  return <RadioPrimitive.Item data-slot="radio-group-item" className={cn(
    'grid size-3.5 shrink-0 place-items-center rounded-full border border-input text-primary outline-none transition-colors data-[state=checked]:border-primary focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
    className,
  )} {...props}>
    <RadioPrimitive.Indicator className="size-2 rounded-full bg-current" />
  </RadioPrimitive.Item>;
}
