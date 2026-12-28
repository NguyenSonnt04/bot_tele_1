import type { ComponentProps } from 'react';
import { Checkbox as Primitive } from 'radix-ui';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Checkbox({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="checkbox"
    className={cn('grid size-4 shrink-0 place-items-center rounded border border-input bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary-500 data-[state=checked]:bg-primary-500 data-[state=checked]:text-white', className)}
    {...props}>
    <Primitive.Indicator data-slot="checkbox-indicator"><Check className="size-3.5" /></Primitive.Indicator>
  </Primitive.Root>;
}
