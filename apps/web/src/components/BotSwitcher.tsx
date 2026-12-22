import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bot,
  Check,
  ChevronDown,
  Plus,
  Search,
  Settings2,
} from 'lucide-react';
import { botMenu, botOption, botSelect } from './bot-control-styles';
import { cn } from '../lib/utils';
import { TelegramLogo } from './ui';

export interface BotSwitcherItem {
  id: number;
  name: string;
  username: string | null;
  isActive: boolean;
  pollingRunning?: boolean;
}

interface BotSwitcherProps {
  bots: BotSwitcherItem[];
  currentBotId: string;
  onSelect: (botId: string) => void;
  manageHref: string;
  onNavigate?: () => void;
}

export function BotSwitcher({
  bots,
  currentBotId,
  onSelect,
  manageHref,
  onNavigate,
}: BotSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeBot = useMemo(
    () => bots.find((b) => String(b.id) === currentBotId) ?? null,
    [bots, currentBotId],
  );

  const showSearch = bots.length >= 5;

  const filteredBots = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return bots;
    return bots.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        String(b.id).includes(q) ||
        (b.username ?? '').toLowerCase().includes(q),
    );
  }, [bots, query]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  // Sync highlighted option & focus search when opening
  useEffect(() => {
    if (!open) {
      setQuery('');
      setHighlightedIndex(-1);
      return;
    }
    const idx = filteredBots.findIndex((b) => String(b.id) === currentBotId);
    setHighlightedIndex(idx >= 0 ? idx : filteredBots.length > 0 ? 0 : -1);
    if (showSearch) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [open, showSearch]);

  useEffect(() => {
    if (!open) return;
    setHighlightedIndex((prev) => {
      if (filteredBots.length === 0) return -1;
      if (prev >= 0 && prev < filteredBots.length) return prev;
      return 0;
    });
  }, [filteredBots.length, open]);

  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex, open]);

  const handleSelect = (botId: number) => {
    onSelect(String(botId));
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    const isInputTarget = e.target instanceof HTMLInputElement;
    const isLinkTarget = e.target instanceof HTMLAnchorElement;

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredBots.length === 0) return;
      setHighlightedIndex((prev) => (prev + 1) % filteredBots.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredBots.length === 0) return;
      setHighlightedIndex((prev) =>
        prev <= 0 ? filteredBots.length - 1 : prev - 1,
      );
    } else if (e.key === 'Home' && !isInputTarget) {
      e.preventDefault();
      if (filteredBots.length > 0) setHighlightedIndex(0);
    } else if (e.key === 'End' && !isInputTarget) {
      e.preventDefault();
      if (filteredBots.length > 0) setHighlightedIndex(filteredBots.length - 1);
    } else if (e.key === 'Enter' && !isLinkTarget) {
      if (highlightedIndex >= 0 && filteredBots[highlightedIndex]) {
        e.preventDefault();
        handleSelect(filteredBots[highlightedIndex].id);
      }
    }
  };

  const isOnline = Boolean(activeBot?.isActive);

  return (
    <div ref={containerRef} className="relative w-10 sm:w-60" onKeyDown={handleKeyDown}>
      {/* Custom Switcher Trigger */}
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={activeBot ? `Chọn bot, đang xem ${activeBot.name}, ${isOnline ? 'hoạt động' : 'đang tắt'}` : 'Chọn bot đang xem'}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(botSelect, 'flex h-10 items-center justify-center gap-2.5 px-0 sm:justify-start sm:pl-2 sm:pr-3')}
      >
        {/* Bot Avatar + Live Dot */}
        <div className="relative shrink-0">
          {activeBot ? (
            <>
              <TelegramLogo className="size-5" />
              <span
                aria-hidden="true"
                className={`absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full ring-1 ring-white dark:ring-[#151c19] ${
                  isOnline
                    ? 'bg-emerald-500'
                    : 'bg-[#b5bcb8] dark:bg-slate-600'
                }`}
              />
            </>
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-100 text-[#8b9490] dark:bg-white/[0.06] dark:text-slate-500">
              <Bot className="h-4 w-4" />
            </div>
          )}
        </div>

        {/* Bot Name & Meta */}
        <div className="hidden min-w-0 flex-1 sm:block">
          <div className="truncate text-xs leading-tight">
            {activeBot ? activeBot.name : 'Chưa có Bot'}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-tight text-[#64706c] dark:text-slate-400">
            {activeBot ? (
              <>
                <span className="shrink-0 font-mono text-[10.5px] font-medium text-[#7b8682] dark:text-slate-400">
                  #{activeBot.id}
                </span>
                {activeBot.username && (
                  <>
                    <span className="text-[#c5c3bc] dark:text-slate-600">·</span>
                    <span className="truncate">@{activeBot.username}</span>
                  </>
                )}
              </>
            ) : (
              <span className="truncate">Kết nối bot Telegram</span>
            )}
          </div>
        </div>

        {/* Switcher Indicator Icon */}
        <ChevronDown
          aria-hidden="true"
          className="hidden size-4 shrink-0 text-muted-foreground opacity-50 sm:block"
        />
      </button>

      {/* Custom Dropdown Popover */}
      {open && (
        <div className={cn(botMenu, 'animate-dropdown-in absolute -right-20 top-full z-40 mt-1 w-64 max-w-[calc(100vw-2rem)] overflow-hidden sm:right-0 sm:w-full')}>
          {/* Popover Header */}
          <div className="flex items-center justify-between border-b border-neutral-100 bg-neutral-50 px-3 py-2 dark:border-white/[0.07] dark:bg-[#17201d]">
            <span className="text-[11px] font-semibold text-[#525e5a] dark:text-slate-300">
              Chọn Bot làm việc
            </span>
            <span className="rounded-md bg-neutral-200 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#64706c] dark:bg-white/[0.08] dark:text-slate-300">
              {bots.length}
            </span>
          </div>

          {/* Search Filter (when 5+ bots) */}
          {showSearch && (
            <div className="border-b border-neutral-100 p-2 dark:border-white/[0.07]">
              <div className="flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 focus-within:border-primary-500 focus-within:bg-white dark:border-white/10 dark:bg-white/[0.04] dark:focus-within:border-primary-400">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#8b9490]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm tên, @username, #ID..."
                  className="w-full bg-transparent text-xs text-[#1c2220] placeholder:text-[#96a09c] focus:outline-none dark:text-white dark:placeholder:text-slate-500"
                />
              </div>
            </div>
          )}

          {/* Options List */}
          <div
            role="listbox"
            aria-label="Danh sách Bot"
            className="thin-scroll max-h-60 overflow-y-auto p-1"
          >
            {bots.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-[#7c8783] dark:text-slate-400">
                Chưa có Bot nào được thêm.
              </div>
            ) : filteredBots.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#7c8783] dark:text-slate-400">
                Không tìm thấy Bot phù hợp.
              </div>
            ) : (
              filteredBots.map((bot, idx) => {
                const isSelected = String(bot.id) === currentBotId;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={bot.id}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelect(bot.id)}
                    data-state={isSelected ? 'checked' : 'unchecked'}
                    data-highlighted={isHighlighted ? '' : undefined}
                    className={cn(botOption, 'flex w-full items-center gap-2 px-2 py-1.5 text-left')}
                  >
                    <div className="relative shrink-0">
                      <TelegramLogo className="size-5" />
                      <span
                        aria-hidden="true"
                        className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-2 ${
                          isSelected
                            ? 'ring-[#e6f2ef] dark:ring-[#162724]'
                            : 'ring-white dark:ring-[#141b18]'
                        } ${
                          bot.isActive
                            ? 'bg-emerald-500'
                            : 'bg-[#b5bcb8] dark:bg-slate-600'
                        }`}
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate leading-tight">
                        {bot.name}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-tight text-[#64706c] dark:text-slate-400">
                        <span className="shrink-0 font-mono text-[10.5px]">
                          #{bot.id}
                        </span>
                        <span className="text-[#c5c3bc] dark:text-slate-600">·</span>
                        <span className="truncate">
                          {bot.username
                            ? `@${bot.username}`
                            : bot.isActive
                              ? 'Hoạt động'
                              : 'Đang tắt'}
                        </span>
                      </div>
                    </div>

                    {isSelected && <Check aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                  </button>
                );
              })
            )}
          </div>

          {/* Footer Action */}
          <div className="border-t border-neutral-100 bg-neutral-50/75 p-1.5 dark:border-white/[0.07] dark:bg-[#17201d]/60">
            <Link
              to={manageHref}
              onClick={() => {
                setOpen(false);
                onNavigate?.();
              }}
              className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-[12px] font-medium text-[#525e5a] transition hover:bg-black/[0.04] hover:text-primary-700 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-primary-300"
            >
              <span className="flex items-center gap-2">
                <Settings2 className="h-3.5 w-3.5 text-[#8b9490]" />
                Quản lý & thêm Bot
              </span>
              <Plus className="h-3.5 w-3.5 text-[#8b9490]" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
