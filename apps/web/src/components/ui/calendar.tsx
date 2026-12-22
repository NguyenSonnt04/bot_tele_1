import { DayPicker } from 'react-day-picker';
import { vi } from 'react-day-picker/locale';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { buttonVariants } from './button';
import { cn } from '@/lib/utils';

const navButton = cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'cursor-pointer');

export function Calendar(props: React.ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      locale={vi}
      weekStartsOn={1}
      labels={{
        labelNext: () => 'Tháng sau',
        labelPrevious: () => 'Tháng trước',
        labelNav: () => 'Chuyển tháng',
      }}
      classNames={{
        root: 'relative text-xs',
        nav: 'absolute inset-x-0 top-0 flex justify-between',
        button_previous: navButton,
        button_next: navButton,
        month_caption: 'flex h-8 items-center justify-center font-semibold',
        month_grid: 'mt-1 w-full table-fixed border-separate border-spacing-x-0 border-spacing-y-0.5',
        weekday: 'h-7 font-normal text-muted-foreground',
        day: 'p-0 text-center',
        day_button: 'h-9 w-full cursor-pointer rounded-lg hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary-500',
        today: 'font-bold text-primary-600 dark:text-primary-300',
        selected: '[&>button]:bg-primary-500 [&>button]:text-white [&>button:hover]:bg-primary-600',
        range_start: 'rounded-l-lg bg-primary-500/10',
        range_end: 'rounded-r-lg bg-primary-500/10',
        range_middle: 'bg-primary-500/10 [&>button]:bg-transparent! [&>button]:text-foreground!',
        outside: 'opacity-50',
      }}
      components={{
        Chevron: ({ orientation }) => orientation === 'left' ? <ChevronLeft /> : <ChevronRight />,
      }}
      {...props}
    />
  );
}
