import { useId, useRef, useState, type ReactNode } from 'react';
import { Braces, ChevronDown, HelpCircle, type LucideIcon } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Switch } from './ui/switch';
import { botField } from './bot-control-styles';

const iconTones = {
  content: 'bg-primary-50 text-primary-500 dark:bg-primary-500/15 dark:text-primary-300',
  settings: 'bg-slate-100 text-slate-600 dark:bg-slate-400/10 dark:text-slate-300',
  fulfillment: 'bg-stone-100 text-stone-600 dark:bg-stone-400/10 dark:text-stone-300',
  preview: 'bg-sky-50 text-sky-800 dark:bg-sky-400/10 dark:text-sky-200',
};

interface HeadingProps {
  icon: LucideIcon;
  title: string;
  tone?: keyof typeof iconTones;
}

export function EditorHeading({ icon: Icon, title, tone = 'content' }: HeadingProps) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
      <span className={'grid size-7 shrink-0 place-items-center rounded-lg ' + iconTones[tone]}>
        <Icon aria-hidden className="size-4" />
      </span>
      {title}
    </h2>
  );
}

export function EditorSection({
  action,
  children,
  ...heading
}: HeadingProps & {
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <EditorHeading {...heading} />
        {action}
      </div>
      {children}
    </section>
  );
}

export const editorInput =
  botField +
  ' border-input bg-background text-foreground placeholder:text-muted-foreground dark:text-foreground';

const variables = {
  channelUrl: 'Kênh thông báo',
  icon: 'Biểu tượng danh mục',
  name: 'Tên',
  price: 'Giá bán',
  stock: 'Tình trạng kho',
  count: 'Số lượng còn lại',
  remaining: 'Số lượng còn lại',
  sold: 'Đã bán',
  emoji: 'Biểu tượng sản phẩm',
  warranty: 'Bảo hành',
  description: 'Mô tả',
  orderCode: 'Mã đơn',
  productName: 'Tên sản phẩm',
  warrantyInfo: 'Hạn bảo hành',
  credentials: 'Thông tin tài khoản',
};

export interface FieldOptions {
  multiline?: boolean;
  tags?: (keyof typeof variables)[];
  hint?: string;
  placeholder?: string;
}

export function TextField({
  label,
  value,
  onChange,
  multiline,
  tags,
  hint,
  placeholder,
}: FieldOptions & {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [open, setOpen] = useState(false);
  const caret = useRef<number | null>(null);
  function insert(tag: string) {
    const el = input.current;
    if (!el) return;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? start;
    onChange(value.slice(0, start) + tag + value.slice(end));
    caret.current = start + tag.length;
    setOpen(false);
  }
  const props = {
    id,
    value,
    placeholder,
    'aria-describedby': hint ? id + '-hint' : undefined,
    ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => {
      input.current = node;
    },
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.target.value),
  };
  return (
    <div className="min-w-0">
      <div className="mb-2 flex min-h-5 flex-wrap items-center justify-between gap-x-2">
        <label htmlFor={id} className="text-xs font-semibold">
          {label}
        </label>
        {tags && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="toolbar"
                aria-label={'Chèn biến vào ' + label}
                className="-my-1.5 -mr-2 cursor-pointer px-2 text-muted-foreground hover:text-foreground"
              >
                <Braces />
                Chèn biến
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="max-w-[calc(100vw-2rem)] p-1.5"
              onCloseAutoFocus={(event) => {
                if (caret.current === null) return;
                event.preventDefault();
                input.current?.focus();
                input.current?.setSelectionRange(caret.current, caret.current);
                caret.current = null;
              }}
            >
              {tags.map((key) => {
                const tag = '{{' + key + '}}';
                return (
                  <Button
                    key={key}
                    type="button"
                    variant="ghost"
                    size="toolbar"
                    onClick={() => insert(tag)}
                    className="flex w-full cursor-pointer justify-between gap-4 px-2"
                  >
                    {variables[key]}
                    <code className="font-sans text-muted-foreground">{tag}</code>
                  </Button>
                );
              })}
            </PopoverContent>
          </Popover>
        )}
      </div>
      {multiline ? (
        <Textarea
          {...props}
          rows={3}
          className={editorInput + ' min-h-20 max-h-80 resize-y px-3.5 py-3 leading-relaxed'}
        />
      ) : (
        <Input {...props} className={editorInput} />
      )}
      {hint && (
        <p id={id + '-hint'} className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export const settingRow =
  'flex min-h-12 items-center justify-between gap-3 border-b border-border/80 py-2 text-xs font-medium';

export function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className={settingRow}>
      <label htmlFor={id} className="cursor-pointer font-semibold">
        {label}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

export function ColumnChoice({
  label,
  value,
  onChange,
}: {
  label: string;
  value: 1 | 2 | 3;
  onChange: (value: 1 | 2 | 3) => void;
}) {
  return (
    <div className={settingRow + ' flex-wrap font-semibold'}>
      {label}
      <div role="group" aria-label={label} className="flex gap-1 rounded-lg bg-muted p-1">
        {([1, 2, 3] as const).map((cols) => (
          <Button
            key={cols}
            type="button"
            size="toolbar"
            variant="ghost"
            aria-pressed={value === cols}
            onClick={() => onChange(cols)}
            className="cursor-pointer px-2.5 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            {cols} cột
          </Button>
        ))}
      </div>
    </div>
  );
}

export function EditorGuide() {
  return (
    <details className="group text-xs leading-relaxed text-muted-foreground">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-2 font-medium hover:text-foreground [&::-webkit-details-marker]:hidden">
        <HelpCircle className="size-4" />
        Hướng dẫn và biến tự động
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="mt-3 list-disc space-y-1.5 pl-5">
        <li>
          Đặt con trỏ trong ô nhập và chọn <b>Chèn biến</b>. Bot sẽ thay biến bằng dữ liệu thật khi gửi
          tin nhắn.
        </li>
        <li>
          Nên dùng 2 cột trên điện thoại. Tên danh mục hiển thị tối đa 32 ký tự, nút sản phẩm tối đa 62
          ký tự.
        </li>
        <li>
          Liên kết ngoài cần bắt đầu bằng <code className="font-sans">https://</code>.
        </li>
        <li>
          Sau khi lưu, gửi <code className="font-sans">/start</code> hoặc bấm Làm mới trên Telegram để
          kiểm tra.
        </li>
        <li>Để dùng lại mẫu ban đầu, chọn dấu ba chấm ở đầu trang rồi chọn Khôi phục mặc định.</li>
      </ul>
    </details>
  );
}
