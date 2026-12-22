import { useState } from 'react';
import {
  ChevronDown,
  Link2,
  Loader2,
  MousePointerClick,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { type BotUiConfig } from '@bot/shared';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Switch } from './ui/switch';
import { EditorSection, TextField, editorInput, settingRow } from './BotUiFields';

const actions = [
  {
    iconKey: 'orders',
    toggleKey: 'showOrdersBtn',
    labelKey: 'ordersBtnLabel',
    hint: 'Mở lịch sử đơn hàng của khách',
  },
  {
    iconKey: 'deposit',
    toggleKey: 'showDepositBtn',
    labelKey: 'depositBtnLabel',
    hint: 'Mở hướng dẫn nạp tiền vào số dư',
  },
  {
    iconKey: 'language',
    toggleKey: 'showLanguageBtn',
    labelKey: 'languageBtnLabel',
    hint: 'Đổi ngôn ngữ Tiếng Việt / English',
  },
  {
    iconKey: 'guide',
    toggleKey: 'showGuideBtn',
    labelKey: 'guideBtnLabel',
    hint: 'Xem hướng dẫn mua hàng',
  },
  {
    iconKey: 'support',
    toggleKey: 'showSupportBtn',
    labelKey: 'supportBtnLabel',
    hint: 'Xem thông tin liên hệ hỗ trợ',
  },
  {
    iconKey: 'warranty',
    toggleKey: 'showWarrantyBtn',
    labelKey: 'warrantyBtnLabel',
    hint: 'Mở báo lỗi & yêu cầu bảo hành',
  },
  {
    iconKey: 'api',
    toggleKey: 'showApiBtn',
    labelKey: 'apiBtnLabel',
    hint: 'Xem thông tin kết nối API',
  },
  {
    iconKey: 'referral',
    toggleKey: 'showReferralBtn',
    labelKey: 'referralBtnLabel',
    hint: 'Mở chương trình giới thiệu - đổi thưởng',
  },
  {
    iconKey: 'channel',
    toggleKey: 'showChannelBtn',
    labelKey: 'channelBtnLabel',
    hint: 'Mở kênh thông báo đã cấu hình',
  },
  {
    iconKey: 'refresh',
    toggleKey: 'showRefreshBtn',
    labelKey: 'refreshBtnLabel',
    hint: 'Cập nhật tồn kho mới nhất',
  },
  {
    iconKey: 'home',
    toggleKey: 'showHomeBtn',
    labelKey: 'homeBtnLabel',
    hint: 'Quay về Menu chính',
  },
] as const;

interface EditorProps {
  ui: BotUiConfig;
  update: (patch: Partial<BotUiConfig>) => void;
  emojis: { emoji: string; customEmojiId: string }[];
  loading: boolean;
}

type ButtonInfo = (typeof actions)[number] | { iconKey: 'shop'; labelKey: 'shopBtnLabel'; hint: string };

export function ButtonRow({ ui, update, emojis, loading, item }: EditorProps & { item: ButtonInfo }) {
  const [editing, setEditing] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const { iconKey, labelKey, hint } = item;
  const toggle = 'toggleKey' in item ? item.toggleKey : null;
  const label = ui[labelKey] || hint;
  const currentId = ui.buttonIcons[iconKey] ?? '';
  const emoji = emojis.find((option) => option.customEmojiId === currentId)?.emoji;
  function setIcon(value: string) {
    const id = value.replace(/\D/g, '').slice(0, 20);
    const next = { ...ui.buttonIcons };
    if (id) next[iconKey] = id;
    else delete next[iconKey];
    update({ buttonIcons: next });
  }
  return (
    <div className="border-b border-border/80">
      <div className={settingRow + ' border-b-0 py-1.5'}>
        {!toggle && <span className="shrink-0 font-semibold">Nút mua hàng</span>}
        <span
          title={hint}
          className={
            'min-w-0 truncate ' +
            (!toggle
              ? 'ml-auto text-muted-foreground'
              : !ui[toggle]
                ? 'mr-auto text-muted-foreground'
                : 'mr-auto')
          }
        >
          {emoji && !label.startsWith(emoji) && <span className="mr-1.5">{emoji}</span>}
          {label}
        </span>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={(editing ? 'Đóng trình sửa ' : 'Sửa ') + label}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
          className="cursor-pointer text-muted-foreground hover:text-foreground"
        >
          {editing ? <X /> : <Pencil />}
        </Button>
        {toggle && (
          <div className="flex w-14 justify-end sm:w-20">
            <Switch
              aria-label={'Hiển thị ' + label}
              checked={ui[toggle]}
              onCheckedChange={(checked) => update({ [toggle]: checked })}
            />
          </div>
        )}
      </div>
      {editing && (
        <div className="space-y-3 pb-4 pt-1">
          <TextField
            label="Tên nút"
            hint={hint}
            value={ui[labelKey]}
            onChange={(value) => update({ [labelKey]: value })}
          />
          <div className="flex items-center gap-2">
            <Input
              className={editorInput}
              inputMode="numeric"
              value={currentId}
              aria-label="ID biểu tượng Premium"
              placeholder="ID biểu tượng Premium (tuỳ chọn)"
              onChange={(e) => setIcon(e.target.value)}
            />
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button variant="toolbarSecondary" size="toolbar">
                  <Sparkles />
                  Chọn
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
                {loading ? (
                  <div className="flex gap-2 text-xs">
                    <Loader2 className="size-4 animate-spin" />
                    Đang tải biểu tượng…
                  </div>
                ) : !emojis.length ? (
                  <p className="text-xs text-muted-foreground">
                    Chưa có biểu tượng từ Telegram. Bạn có thể dán ID vào ô nhập.
                  </p>
                ) : (
                  <div className="thin-scroll grid max-h-48 grid-cols-7 gap-1 overflow-auto">
                    {emojis.map((option) => (
                      <Button
                        key={option.customEmojiId}
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        title={option.emoji + ' · ' + option.customEmojiId}
                        aria-pressed={option.customEmojiId === currentId}
                        className="w-full text-lg aria-pressed:bg-primary-100 dark:aria-pressed:bg-primary-500/25"
                        onClick={() => {
                          setIcon(option.customEmojiId);
                          setPickerOpen(false);
                        }}
                      >
                        {option.emoji}
                      </Button>
                    ))}
                  </div>
                )}
              </PopoverContent>
            </Popover>
            {currentId && (
              <Button
                aria-label="Gỡ biểu tượng"
                size="icon-sm"
                variant="ghost"
                onClick={() => setIcon('')}
              >
                <X />
              </Button>
            )}
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              variant="toolbarSecondary"
              size="toolbar"
              onClick={() => setEditing(false)}
            >
              Xong
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function QuickButtons({ applyIcons, ...props }: EditorProps & { applyIcons: () => void }) {
  const { ui, update, loading } = props;
  const [open, setOpen] = useState(false);
  const links = ui.customQuickButtons;
  const changeLink = (index: number, patch: Partial<(typeof links)[number]>) =>
    update({ customQuickButtons: links.map((link, i) => (i === index ? { ...link, ...patch } : link)) });
  return (
    <>
      <EditorSection
        icon={MousePointerClick}
        title="Nút thao tác nhanh"
        tone="settings"
        action={
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button variant="toolbarSecondary" size="toolbar">
                Biểu tượng Premium
                <ChevronDown />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="grid gap-1 p-1.5">
              <Button
                size="toolbar"
                variant="ghost"
                className="cursor-pointer justify-start px-2"
                disabled={loading}
                onClick={() => {
                  applyIcons();
                  setOpen(false);
                }}
              >
                <Sparkles />
                Gắn bộ mặc định
              </Button>
              <Button
                size="toolbar"
                variant="ghost"
                className="cursor-pointer justify-start px-2"
                disabled={!Object.keys(ui.buttonIcons).length}
                onClick={() => {
                  update({ buttonIcons: {} });
                  setOpen(false);
                }}
              >
                <X />
                Gỡ tất cả biểu tượng
              </Button>
            </PopoverContent>
          </Popover>
        }
      >
        <div className="flex items-center gap-3 border-b border-border pb-2 text-xs text-muted-foreground">
          <span className="mr-auto">Tên nút</span>
          <span className="w-9 text-center">Sửa</span>
          <span className="w-14 text-right sm:w-20">Hiển thị</span>
        </div>
        {actions.map((item) => (
          <ButtonRow key={item.iconKey} {...props} item={item} />
        ))}
      </EditorSection>
      <EditorSection
        title="Liên kết ngoài"
        icon={Link2}
        tone="settings"
        action={
          <Button
            size="toolbar"
            variant="ghost"
            className="cursor-pointer px-2 text-muted-foreground hover:text-foreground"
            disabled={links.length >= 6}
            onClick={() =>
              update({
                customQuickButtons: [...links, { label: 'Liên hệ Admin', url: 'https://t.me/' }],
              })
            }
          >
            <Plus />
            Thêm liên kết
          </Button>
        }
      >
        <div className="space-y-3">
          {links.map((link, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="grid flex-1 gap-2 sm:grid-cols-[2fr_3fr]">
                <Input
                  className={editorInput}
                  aria-label={'Tên liên kết ' + (i + 1)}
                  placeholder="Tên nút"
                  value={link.label}
                  onChange={(e) => changeLink(i, { label: e.target.value })}
                />
                <Input
                  className={editorInput}
                  type="url"
                  aria-label={'Địa chỉ liên kết ' + (i + 1)}
                  placeholder="https://t.me/..."
                  value={link.url}
                  onChange={(e) => changeLink(i, { url: e.target.value })}
                />
              </div>
              <Button
                size="icon-sm"
                variant="ghost"
                className="text-muted-foreground hover:text-destructive"
                aria-label={'Xoá liên kết ' + (i + 1)}
                onClick={() => update({ customQuickButtons: links.filter((_, j) => i !== j) })}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Tối đa 6 liên kết, bắt đầu bằng https://</p>
        </div>
      </EditorSection>
    </>
  );
}
