import { duplicateConfigError, type DuplicateOptions } from '@bot/shared';
import { Check, ChevronDown } from 'lucide-react';
import { Checkbox } from 'radix-ui';
import { botInput } from './bot-control-styles';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

function OptionSelect<T extends string>({ id, label, value, choices, onChange, disabledValues }: {
  id: string;
  label: string;
  value: T;
  choices: Partial<Record<T, string>>;
  onChange: (value: T) => void;
  disabledValues?: T[];
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-xs font-medium">{label}</label>
      <Select value={value} onValueChange={next => onChange(next as T)}>
        <SelectTrigger id={id} className="min-h-9 whitespace-normal disabled:opacity-100 data-[size=default]:h-auto">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(choices) as T[]).map(key => (
            <SelectItem key={key} value={key} disabled={disabledValues?.includes(key)}>
              {choices[key]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function ImportDuplicateOptions({ enabled, value, onChange, restrictHistory, canViewSold, privateStock }: {
  enabled: boolean;
  value: DuplicateOptions;
  onChange: (value: DuplicateOptions) => void;
  restrictHistory: boolean;
  canViewSold: boolean;
  privateStock: boolean;
}) {
  const criterion = value.duplicateCriterion;
  const error = enabled && duplicateConfigError(value);
  const inputStyle = `${botInput} bg-background font-mono disabled:opacity-100`;
  return (
    <fieldset
      id="duplicate-options"
      aria-labelledby="duplicate-options-label"
      disabled={!enabled}
      inert={!enabled}
      className="mb-4 grid min-w-0 gap-3 rounded-xl border border-primary-500/20 bg-primary-50/50 p-3.5 motion-safe:transition-[background-color,border-color,opacity] disabled:border-border disabled:bg-muted/50 disabled:opacity-70 disabled:grayscale dark:enabled:bg-primary-500/5"
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <OptionSelect<DuplicateOptions['duplicateCriterion']>
          id="duplicate-criterion" label="Tiêu chí kiểm tra" value={value.duplicateCriterion}
          choices={{
            FULL: 'Toàn bộ nội dung tài khoản',
            EMAIL: 'Email trong tài khoản',
            FIELD: 'Một trường theo dấu phân cách',
            JSON: 'Key trong JSON',
            REGEX: 'Biểu thức chính quy (nâng cao)',
          }}
          onChange={duplicateCriterion => onChange({
            ...value, duplicateCriterion,
            ...(duplicateCriterion === 'FIELD' && {
              duplicateDelimiter: value.duplicateDelimiter ?? '|',
              duplicateFieldIndex: value.duplicateFieldIndex ?? 1,
            }),
          })}
        />
        <OptionSelect<DuplicateOptions['duplicateScope']>
          id="duplicate-scope" label="Phạm vi đối chiếu" value={value.duplicateScope}
          choices={{ ALL: 'Kho chưa bán và lịch sử đã bán', UNSOLD: 'Chỉ kho chưa bán', SOLD: 'Chỉ lịch sử đã bán' }}
          disabledValues={restrictHistory ? ['ALL', 'SOLD'] : !canViewSold ? ['SOLD'] : []}
          onChange={duplicateScope => onChange({ ...value, duplicateScope })}
        />
      </div>
      {criterion === 'FIELD' && (
        <div className="grid min-w-0 grid-cols-2 gap-3">
          <label className="grid min-w-0 gap-1.5 text-xs font-medium">
            Dấu phân cách
            <Input className={inputStyle} maxLength={32} value={value.duplicateDelimiter ?? ''}
              onChange={event => onChange({ ...value, duplicateDelimiter: event.target.value })} />
          </label>
          <label className="grid min-w-0 gap-1.5 text-xs font-medium">
            Thứ tự trường
            <Input className={inputStyle} type="number" min={1} max={1000} step={1}
              value={value.duplicateFieldIndex ?? ''}
              onChange={event => onChange({ ...value, duplicateFieldIndex: event.target.valueAsNumber || undefined })} />
          </label>
        </div>
      )}
      {criterion === 'JSON' && (
        <label className="grid min-w-0 gap-1.5 text-xs font-medium">
          Key hoặc đường dẫn trong JSON
          <Input className={inputStyle} maxLength={128} placeholder="user.email" spellCheck={false}
            value={value.duplicateJsonKey ?? ''}
            onChange={event => onChange({ ...value, duplicateJsonKey: event.target.value })} />
        </label>
      )}
      {criterion === 'REGEX' && (
        <label className="grid min-w-0 gap-1.5 text-xs font-medium">
          Biểu thức chính quy (RE2)
          <Input className={inputStyle} maxLength={256} placeholder="id=([0-9]+)" spellCheck={false}
            value={value.duplicatePattern ?? ''}
            onChange={event => onChange({ ...value, duplicatePattern: event.target.value })} />
        </label>
      )}
      <div aria-live="polite" className="space-y-1 text-xs leading-5 text-muted-foreground [&_code]:leading-none">
        {error ? <p className="text-destructive">{error}</p> : (
          <p>
            {criterion === 'FULL' && 'Bỏ khoảng trắng ở đầu và cuối, sau đó so sánh toàn bộ nội dung.'}
            {criterion === 'EMAIL' && 'So sánh địa chỉ email đầu tiên tìm thấy trong mỗi tài khoản.'}
            {criterion === 'FIELD' && <>Đếm từ 1, kể cả trường rỗng. Nhập <code>{'\\t'}</code> để tách bằng tab.</>}
            {criterion === 'JSON' && <>Dùng dấu chấm cho key lồng nhau, ví dụ <code>user.email</code>. Giá trị phải là chuỗi, số hoặc boolean.</>}
            {criterion === 'REGEX' && 'Bỏ dấu / ở hai đầu. So sánh nhóm trong ngoặc đầu tiên, hoặc toàn bộ phần khớp nếu không có nhóm.'}
          </p>
        )}
        {restrictHistory ? <p>Cần quyền xem tài khoản đã bán để đối chiếu lịch sử theo cách này.</p> : (
          <>
            {value.duplicateScope === 'UNSOLD' && <p>Kho chưa bán gồm tài khoản còn lại và đang giữ.</p>}
            {value.duplicateScope === 'SOLD' && <p>Đối chiếu tài khoản đã bán, kể cả tài khoản đã đổi bảo hành.</p>}
          </>
        )}
        {privateStock && <p>Kho bán riêng luôn chặn tài khoản trùng dòng đầu, kể cả khi tắt kiểm tra.</p>}
      </div>
      <details open className="group min-w-0 rounded-lg border border-border bg-background">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-xs font-medium">
          Tùy chọn nâng cao
          <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" />
        </summary>
        <div className="grid min-w-0 gap-3 border-t border-border p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] md:items-end">
          <label className="flex cursor-pointer items-center gap-2 text-xs md:min-h-9">
            <Checkbox.Root
              checked={value.duplicateCaseSensitive}
              onCheckedChange={checked => onChange({ ...value, duplicateCaseSensitive: checked === true })}
              className="grid size-4 shrink-0 cursor-pointer place-items-center rounded border border-input outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 data-[state=checked]:border-primary-500 data-[state=checked]:bg-primary-500 data-[state=checked]:text-white"
            >
              <Checkbox.Indicator><Check className="size-3.5" strokeWidth={3} /></Checkbox.Indicator>
            </Checkbox.Root>
            Phân biệt chữ hoa và chữ thường
          </label>
          <OptionSelect<DuplicateOptions['duplicateAction']>
            id="duplicate-action" label="Khi phát hiện trùng" value={value.duplicateAction}
            choices={{ SKIP: 'Bỏ qua dòng trùng, tiếp tục thêm phần hợp lệ', ABORT: 'Không thêm gì nếu có ít nhất một dòng trùng' }}
            onChange={duplicateAction => onChange({ ...value, duplicateAction })}
          />
        </div>
      </details>
    </fieldset>
  );
}
