import { Button } from './ui/button';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Activity, ShoppingBag, UserRoundPlus } from 'lucide-react';
import { formatVnd, type DashboardPeriod, type DashboardPoint } from '@bot/shared';
import { SurfaceCard } from './ui';
import './dashboard-analytics.css';

const PERIODS = [
  { value: 'today', label: 'Hôm nay' },
  { value: 'week', label: 'Tuần' },
  { value: 'month', label: 'Tháng' },
  { value: 'year', label: 'Năm' },
] as const;

const METRICS = [
  { value: 'totalVnd', label: 'Doanh thu', icon: Activity },
  { value: 'newUsers', label: 'Khách mới', icon: UserRoundPlus },
  { value: 'ordersCount', label: 'Đơn đã thu tiền', icon: ShoppingBag },
] as const;

type Metric = (typeof METRICS)[number]['value'];

const vietnamTime = { timeZone: 'Asia/Ho_Chi_Minh' };
const dayFormatter = new Intl.DateTimeFormat('vi-VN', {
  ...vietnamTime, day: '2-digit', month: '2-digit',
});
const hourFormatter = new Intl.DateTimeFormat('vi-VN', {
  ...vietnamTime, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const monthFormatter = new Intl.DateTimeFormat('vi-VN', {
  ...vietnamTime, month: 'short',
});
const longDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  ...vietnamTime, day: '2-digit', month: '2-digit', year: 'numeric',
});
const numbers = new Intl.NumberFormat('vi-VN');
const compactNumbers = new Intl.NumberFormat('vi-VN', {
  notation: 'compact', maximumFractionDigits: 1,
});
const selectedControl = 'bg-primary-50 text-primary-700 dark:bg-primary-500/20 dark:text-primary-200';
const idleControl = 'text-[#55635d] hover:bg-neutral-100 dark:text-slate-300 dark:hover:bg-white/[0.07]';

function formatValue(value: number, metric: Metric) {
  return metric === 'totalVnd' ? formatVnd(value) : numbers.format(value);
}

function formatPoint(startsAt: string, period: DashboardPeriod) {
  const date = new Date(startsAt);
  if (period === 'today') return hourFormatter.format(date);
  if (period === 'year') return monthFormatter.format(date);
  return dayFormatter.format(date);
}

function formatRange(first: string, last: string, period: DashboardPeriod) {
  const from = longDateFormatter.format(new Date(first));
  const to = longDateFormatter.format(new Date(last));
  return period === 'today' || from === to ? to : `${from} – ${to}`;
}

function tickStep(peak: number) {
  if (peak === 0) return 1;
  const target = Math.max(1, peak / 4);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= target) ?? 10;
  return Math.ceil(step * magnitude);
}

function MetricChart({
  points,
  period,
  metric,
}: {
  points: DashboardPoint[];
  period: DashboardPeriod;
  metric: Metric;
}) {
  const gradientId = useId();
  const keyboardHintId = useId();
  const pointButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const [hovered, setHovered] = useState<number>();
  const [focused, setFocused] = useState<number>();
  const [tabStop, setTabStop] = useState(0);
  const lastIndex = points.length - 1;
  const activeIndex = hovered ?? focused;
  const activePoint = activeIndex === undefined ? undefined : points[activeIndex];

  const label = METRICS.find((item) => item.value === metric)?.label;
  const peak = Math.max(0, ...points.map((point) => point[metric]));
  const step = tickStep(peak);
  const maximum = step * 4;
  const ticks = [maximum, step * 3, step * 2, step, 0];
  const width = 1000;
  const height = 240;
  const positions = points.map((point, index) => ({
    x: ((index + 0.5) / points.length) * width,
    y: (1 - point[metric] / maximum) * height,
  }));
  const activePosition = activeIndex === undefined ? undefined : positions[activeIndex];
  const line = positions.map(({ x, y }, index) => `${index ? 'L' : 'M'} ${x} ${y}`).join(' ');
  const area = `${line} L ${positions[lastIndex].x} ${height} H ${positions[0].x} Z`;
  const labelCount = Math.min(points.length, 5);
  const xTicks = Array.from({ length: labelCount }, (_, index) => (
    labelCount === 1 ? 0 : Math.round(index * lastIndex / (labelCount - 1))
  ));

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = Math.max(0, index - 1); break;
      case 'ArrowRight': next = Math.min(lastIndex, index + 1); break;
      case 'Home': next = 0; break;
      case 'End': next = lastIndex; break;
      default: return;
    }
    event.preventDefault();
    setHovered(undefined);
    pointButtons.current[next]?.focus();
  }

  return (
    <figure className="mt-4" aria-label={`Biểu đồ ${label?.toLowerCase()}`}>
      <p id={keyboardHintId} className="sr-only">Dùng phím mũi tên trái và phải để xem từng mốc.</p>
      <div className="grid grid-cols-[2.9rem_minmax(0,1fr)] gap-x-2 sm:grid-cols-[3.6rem_minmax(0,1fr)]">
        <div aria-hidden="true" className="relative text-right text-[10px] text-[#64706c] dark:text-slate-400">
          {ticks.map((tick, index) => (
            <span key={tick} className="absolute inset-x-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${index * 25}%` }}>
              {compactNumbers.format(tick)}{metric === 'totalVnd' ? 'đ' : ''}
            </span>
          ))}
        </div>
        <div
          className="relative h-49 sm:h-59"
          onPointerLeave={() => setHovered(undefined)}
        >
          <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible text-primary-500 dark:text-primary-400">
            <defs>
              <linearGradient id={gradientId} x1="0%" x2="0%" y1="0%" y2="100%">
                <stop offset="0%" stopColor="currentColor" stopOpacity="0.20" />
                <stop offset="100%" stopColor="currentColor" stopOpacity="0.025" />
              </linearGradient>
            </defs>
            {ticks.map((tick, index) => (
              <line key={tick} x1="0" x2={width} y1={index * height / 4} y2={index * height / 4}
                className="stroke-[#e5e9e3] dark:stroke-white/10" vectorEffect="non-scaling-stroke" />
            ))}
            {peak > 0 && positions.length > 1 && (
              <g>
                <path d={area} fill={`url(#${gradientId})`} className="dashboard-chart-area" />
                <path d={line} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round"
                  strokeLinecap="round" vectorEffect="non-scaling-stroke" pathLength="1" className="dashboard-chart-line" />
              </g>
            )}
          </svg>
          {positions.length === 1 && peak > 0 && (
            <span aria-hidden="true" className="pointer-events-none absolute left-1/2 size-2.5 -translate-1/2 rounded-full bg-primary-500 dark:bg-primary-400"
              style={{ top: `${positions[0].y / height * 100}%` }} />
          )}
          {peak === 0 && !activePoint && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <p className="max-w-[90%] rounded-lg bg-white px-3 py-2 text-center text-xs font-medium text-[#64706c] dark:bg-[#121816] dark:text-slate-300">
                Chưa phát sinh số liệu trong kỳ này
              </p>
            </div>
          )}
          <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
            {points.map((point, index) => (
              <button
                key={point.startsAt}
                ref={(element) => { pointButtons.current[index] = element; }}
                type="button"
                tabIndex={index === tabStop ? 0 : -1}
                className="cursor-crosshair touch-pan-y rounded-sm outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500"
                aria-label={`${formatPoint(point.startsAt, period)}, ${label} ${formatValue(point[metric], metric)}`}
                aria-describedby={index === 0 ? keyboardHintId : undefined}
                onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHovered(index); }}
                onClick={(event) => event.currentTarget.focus()}
                onFocus={() => { setFocused(index); setTabStop(index); }}
                onBlur={() => setFocused(undefined)}
                onKeyDown={(event) => moveFocus(event, index)}
              />
            ))}
          </div>
          {activePoint && activePosition && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div className="absolute inset-y-0 border-l border-dashed border-primary-500/55 dark:border-primary-400/60"
                style={{ left: `${activePosition.x / width * 100}%` }} />
              <div className="absolute size-3 -translate-1/2 rounded-full border-2 border-primary-500 bg-white dark:border-primary-400 dark:bg-[#121816]"
                style={{ left: `${activePosition.x / width * 100}%`, top: `${activePosition.y / height * 100}%` }} />
              <div className="absolute w-40 max-w-full -translate-x-1/2 rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-xs shadow-lg dark:border-white/10 dark:bg-[#1a2420]"
                style={{
                  left: `clamp(5rem, ${activePosition.x / width * 100}%, 100% - 5rem)`,
                  top: activePosition.y < height / 2 ? 'auto' : '0.65rem',
                  bottom: activePosition.y < height / 2 ? '0.65rem' : 'auto',
                }}
              >
                <div className="font-semibold text-[#64706c] dark:text-slate-400">{formatPoint(activePoint.startsAt, period)}</div>
                <div className="mt-1 break-words font-bold text-ink dark:text-white">{formatValue(activePoint[metric], metric)}</div>
              </div>
            </div>
          )}
        </div>
        <div aria-hidden="true" className="relative col-start-2 mt-3 h-4 text-[10px] text-[#64706c] dark:text-slate-400 sm:text-[11px]">
          {xTicks.map((index) => (
            <span key={index} className="absolute -translate-x-1/2 whitespace-nowrap"
              style={{ left: `clamp(1.15rem, ${positions[index].x / width * 100}%, 100% - 1.15rem)` }}>
              {formatPoint(points[index].startsAt, period)}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}

export function DashboardAnalytics({
  series,
  generatedAt,
  isFetching,
  operations,
}: {
  series?: Partial<Record<DashboardPeriod, DashboardPoint[]>>;
  generatedAt?: string;
  isFetching: boolean;
  operations: ReactNode;
}) {
  const [period, setPeriod] = useState<DashboardPeriod>('month');
  const [metric, setMetric] = useState<Metric>('totalVnd');
  const points = series?.[period] ?? [];
  const firstPoint = points[0];
  const currentPeriod = PERIODS.find((item) => item.value === period)?.label;
  const range = firstPoint
    ? formatRange(firstPoint.startsAt, generatedAt ?? points[points.length - 1].startsAt, period)
    : null;
  const direct = points.reduce((total, point) => total + point.directVnd, 0);
  const marketplace = points.reduce((total, point) => total + point.marketplaceVnd, 0);
  const total = direct + marketplace;
  const directShare = total > 0 ? (direct / total) * 100 : 0;
  const totalMetric = points.reduce((sum, point) => sum + point[metric], 0);

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,2.25fr)_minmax(16rem,1fr)]">
      <SurfaceCard className="min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-4 pb-4 pt-5 sm:px-5">
          <div>
            <h2 className="text-sm font-semibold text-ink dark:text-white">Xu hướng theo thời gian</h2>
            {range && <p className="mt-1 text-xs text-[#64706c] dark:text-slate-400">{range}</p>}
          </div>
          <div role="group" aria-label="Khoảng thời gian" className="inline-flex gap-0.5 rounded-lg border border-hairline bg-neutral-50 p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
            {PERIODS.map((item) => (
              <Button size="toolbar" variant="ghost" key={item.value} type="button" aria-pressed={period === item.value} onClick={() => setPeriod(item.value)}
                className={`cursor-pointer px-2.5 font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary-500 sm:px-3 ${period === item.value ? selectedControl : idleControl}`}>
                {item.label}
              </Button>
            ))}
          </div>
        </div>
        <div role="group" aria-label="Chỉ số biểu đồ" className="grid grid-cols-[1fr_1fr_1.3fr] border-y border-hairline dark:border-white/[0.08]">
          {METRICS.map(({ value, label, icon: Icon }) => (
            <Button size="toolbar" variant="ghost" key={value} type="button" aria-pressed={metric === value} onClick={() => setMetric(value)}
              className={`min-w-0 cursor-pointer rounded-none border-r border-hairline px-1.5 font-semibold whitespace-normal transition-colors last:border-r-0 focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500 sm:px-3 dark:border-white/[0.08] ${metric === value ? selectedControl : idleControl}`}>
              <Icon className="hidden size-3.5 shrink-0 min-[380px]:block" aria-hidden="true" />
              {label}
            </Button>
          ))}
        </div>
        {firstPoint ? (
          <div className="px-3 pb-5 pt-4 sm:px-5">
            <p className="mb-4 text-xl font-bold tracking-tight text-ink dark:text-white">
              {formatValue(totalMetric, metric)}
              <span className="ml-2 text-xs font-medium text-[#64706c] dark:text-slate-400">
                {metric === 'newUsers' ? 'khách trong kỳ' : metric === 'ordersCount' ? 'đơn trong kỳ' : 'trong kỳ'}
              </span>
            </p>
            <MetricChart key={`${period}-${metric}`} points={points} period={period} metric={metric} />
          </div>
        ) : (
          <p role="status" className="grid min-h-64 place-items-center px-4 py-8 text-center text-sm text-[#64706c] dark:text-slate-400">
            {isFetching ? 'Đang tải biểu đồ…' : 'Biểu đồ chưa sẵn sàng. Bấm làm mới số liệu để thử lại.'}
          </p>
        )}
      </SurfaceCard>
      <SurfaceCard className="min-w-0 overflow-hidden">
        <section className="px-4 pb-4 pt-5 sm:px-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 className="text-sm font-semibold text-ink dark:text-white">Doanh thu theo kênh</h2>
            <span className="text-xs text-[#64706c] dark:text-slate-400">{currentPeriod}</span>
          </div>
          <div aria-hidden="true" className="mt-4 flex h-2 overflow-hidden rounded-full bg-[#ebece5] dark:bg-white/10">
            {total > 0 && (
              <>
                <span className="bg-primary-500 transition-[width] duration-200 motion-reduce:transition-none dark:bg-primary-400" style={{ width: `${directShare}%` }} />
                <span className="flex-1 bg-[#657e96] dark:bg-[#8aa8c0]" />
              </>
            )}
          </div>
          <dl className="mt-3 space-y-2 text-xs">
            {[
              { label: 'Trực tiếp', amount: direct, color: 'bg-primary-500 dark:bg-primary-400' },
              { label: 'Qua Chợ', amount: marketplace, color: 'bg-[#657e96] dark:bg-[#8aa8c0]' },
            ].map(({ label, amount, color }) => (
              <div key={label} className="flex flex-wrap items-center justify-between gap-x-2">
                <dt className="flex items-center gap-2 text-[#55635d] dark:text-slate-300">
                  <span className={`size-2 rounded-full ${color}`} aria-hidden="true" />{label}
                </dt>
                <dd className="font-semibold text-ink dark:text-white">{firstPoint ? formatVnd(amount) : '—'}</dd>
              </div>
            ))}
          </dl>
        </section>
        {operations}
      </SurfaceCard>
    </div>
  );
}
