import { useState, useSyncExternalStore } from 'react';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { TZDate } from 'react-day-picker';
import { Button } from './ui/button';
import { Calendar } from './ui/calendar';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { botSelect } from './bot-control-styles';

type Range = { from: string; to: string };
const zone = 'Asia/Ho_Chi_Minh';
const isoDay = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
const asDate = (day: string) => day ? new TZDate(day + 'T00:00:00+07:00', zone) : undefined;
const display = (day: string) => day.split('-').reverse().join('/');
const compactScreen = window.matchMedia('(max-width: 639px), (max-height: 620px)');
function watchScreen(onChange: () => void) {
  compactScreen.addEventListener('change', onChange);
  return () => compactScreen.removeEventListener('change', onChange);
}

function rangeLabel({ from, to }: Range) {
  if (from && to) return from === to ? display(from) : display(from) + ' – ' + display(to);
  if (from) return 'Từ ' + display(from);
  if (to) return 'Đến ' + display(to);
  return 'Khoảng ngày';
}

export function DateRangeFilter({ value, onChange }: { value: Range; onChange: (range: Range) => void }) {
  const compact = useSyncExternalStore(watchScreen, () => compactScreen.matches);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [endpoint, setEndpoint] = useState<keyof Range>('from');
  const [month, setMonth] = useState<Date>();

  function changeOpen(next: boolean) {
    if (next) {
      setDraft(value);
      setEndpoint('from');
      setMonth(asDate(value.from || value.to) ?? TZDate.tz(zone));
    }
    setOpen(next);
  }

  function selectDay(date: Date) {
    const day = isoDay.format(date);
    if (endpoint === 'from') {
      setDraft({ from: day, to: '' });
      setEndpoint('to');
    } else {
      setDraft(draft.from > day ? { from: day, to: draft.from } : { ...draft, to: day });
      setEndpoint('from');
    }
  }

  function apply(range: Range) {
    onChange(range);
    setOpen(false);
  }

  const trigger = (
    <Button variant="toolbarSecondary" size="toolbar" aria-label={'Lọc theo ngày tạo đơn, ' + rangeLabel(value)}
      className={`${botSelect} h-8.5 min-w-0 justify-between font-normal tabular-nums @5xl:w-56 data-[state=open]:border-primary-500`}>
      <CalendarDays className="text-muted-foreground" />
      <span className="flex-1 truncate text-left">{rangeLabel(value)}</span>
      <ChevronDown className="text-muted-foreground opacity-60 transition-transform in-[[data-state=open]]:rotate-180" />
    </Button>
  );
  const controls = (
    <div className="space-y-3">
      <div className="flex gap-1.5">
        {[1, 7, 30].map(days => (
          <Button key={days} variant="toolbarSecondary" size="toolbar" className="flex-1 px-1" onClick={() => {
            const today = TZDate.tz(zone);
            const to = isoDay.format(today);
            today.setDate(today.getDate() - days + 1);
            apply({ from: isoDay.format(today), to });
          }}>
            {days === 1 ? 'Hôm nay' : days + ' ngày qua'}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2" aria-live="polite">
        {(['from', 'to'] as const).map(key => (
          <Button key={key} size="toolbar" variant="toolbarSecondary" aria-pressed={endpoint === key}
            className="justify-start tabular-nums aria-pressed:border-primary-500 aria-pressed:bg-primary-500/5"
            onClick={() => { setEndpoint(key); if (draft[key]) setMonth(asDate(draft[key])); }}>
            <span className="text-muted-foreground">{key === 'from' ? 'Từ' : 'Đến'}</span>
            {draft[key] ? display(draft[key]) : 'Chọn ngày'}
          </Button>
        ))}
      </div>
      <Calendar mode="range" timeZone={zone} month={month} onMonthChange={setMonth}
        selected={{ from: asDate(draft.from || draft.to), to: asDate(draft.to) }}
        onSelect={(_, date) => selectDay(date)} />
      <div className="flex justify-between border-t border-border pt-3">
        <Button size="toolbar" variant="ghost" className="cursor-pointer px-2" onClick={() => apply({ from: '', to: '' })}>
          Xoá ngày
        </Button>
        <Button size="toolbar" variant="toolbarPrimary" disabled={!draft.from && !draft.to} onClick={() => apply(draft)}>
          Áp dụng
        </Button>
      </div>
    </div>
  );

  return compact ? (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent aria-describedby={undefined} className="max-h-[95dvh] w-80 max-w-[calc(100vw-20px)] gap-3 overflow-y-auto rounded-xl border-border p-3">
        <DialogTitle className="text-sm">Ngày tạo đơn</DialogTitle>
        {controls}
      </DialogContent>
    </Dialog>
  ) : (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" collisionPadding={10} aria-label="Ngày tạo đơn" className="w-80">
        {controls}
      </PopoverContent>
    </Popover>
  );
}
