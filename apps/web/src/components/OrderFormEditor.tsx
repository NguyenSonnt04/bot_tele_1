import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { maxOrderFields, orderFormLimit, type OrderForm } from '@bot/shared';
import { botInput } from './bot-control-styles';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { RadioGroup, RadioGroupItem } from './ui/radio-group';

const templates = [
  ['Email', 'Email nhận hàng'], ['SĐT', 'Số điện thoại'], ['Họ tên', 'Họ tên người nhận'],
  ['Địa chỉ', 'Địa chỉ nhận hàng'], ['Ghi chú', 'Ghi chú cho shop'], ['Tuỳ chỉnh', ''],
];
const choices = [
  ['order', 'Nhập một lần cho cả đơn', 'Mua 3 sản phẩm, khách nhập một bộ thông tin dùng chung.'],
  ['item', 'Nhập riêng cho từng sản phẩm', 'Mua 3 sản phẩm, khách lần lượt nhập 3 bộ thông tin.'],
];
const hint = 'text-xs font-normal leading-relaxed text-muted-foreground';

export function OrderFormEditor({ initial, limit, active }: {
  initial?: OrderForm | null; limit?: number; active: boolean;
}) {
  const [fields, setFields] = useState(() => (initial?.fields ?? []).map((label, id) => ({ id, label })));
  const nextId = useRef(fields.length);
  const full = fields.length >= maxOrderFields;
  function add(label: string) {
    if (!full) setFields([...fields, { id: nextId.current++, label }]);
  }
  function move(index: number, offset: number) {
    const sorted = [...fields];
    sorted.splice(index + offset, 0, ...sorted.splice(index, 1));
    setFields(sorted);
  }

  return <fieldset disabled={!active} hidden={!active} className="min-w-0 rounded-lg border border-border bg-muted/40 p-3.5 text-xs">
    <div className="grid min-w-0 gap-4">
      <div className="flex items-start justify-between gap-2">
        <div><h4 className="font-semibold">Cấu hình trường thông tin</h4>
          <p className={hint}>Bot sẽ hỏi khách lần lượt từ trên xuống.</p></div>
        <Button type="button" variant="toolbarSecondary" size="toolbar" disabled={full} onClick={() => add('')}>Thêm trường</Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {templates.map(([name, label]) => <Button key={name} type="button" variant="toolbarSecondary" size="toolbar"
          disabled={full} onClick={() => add(label)}>Mẫu {name}</Button>)}
      </div>
      {fields.length > 0 && <div className="grid gap-2">
        {fields.map(({ id, label }, index) => <div key={id} className="flex min-w-0 items-center gap-1">
          <span className="w-4 shrink-0 text-muted-foreground">{index + 1}.</span>
          <Input className={botInput + ' min-w-0 flex-1 bg-background'} aria-label={'Trường ' + (index + 1)} name="orderField"
            placeholder="Tên trường cần hỏi" defaultValue={label} required maxLength={120} autoFocus={!label} />
          <Button type="button" size="icon-xs" variant="ghost" aria-label={'Đưa trường ' + (index + 1) + ' lên'} disabled={!index} onClick={() => move(index, -1)}><ArrowUp /></Button>
          <Button type="button" size="icon-xs" variant="ghost" aria-label={'Đưa trường ' + (index + 1) + ' xuống'} disabled={index === fields.length - 1} onClick={() => move(index, 1)}><ArrowDown /></Button>
          <Button type="button" size="icon-xs" variant="ghost" aria-label={'Xoá trường ' + (index + 1)} onClick={() => setFields(fields.filter(f => f.id !== id))}><Trash2 /></Button>
        </div>)}
        {full && <p className={hint}>Đã đủ {maxOrderFields} trường.</p>}
      </div>}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 content-start gap-1.5 font-semibold">Giới hạn số lượng mỗi đơn
          <Input className={botInput + ' bg-background'} type="number" min={0} max={orderFormLimit} name="formLimit"
            defaultValue={initial && limit !== orderFormLimit ? limit : ''} placeholder="0 = không giới hạn" />
          <span className={hint}>Để trống hoặc nhập 0 để nhận tối đa 10.000 sản phẩm mỗi đơn.</span>
        </label>
        <label className="grid min-w-0 content-start gap-1.5 font-semibold">Số lượng hiện tại có thể nhận
          <Input className={botInput + ' bg-background'} type="number" min={0} name="formRemaining" defaultValue={initial?.remaining ?? ''} placeholder="Để trống = không giới hạn" />
          <span className={hint}>Tự giảm khi khách thanh toán. Khi còn 0, shop ngừng nhận đơn.</span>
        </label>
      </div>
      <div className="grid gap-2.5">
        <h4 id="collection-mode" className="font-semibold">Cách thu thập thông tin khách hàng</h4>
        <RadioGroup name="collection" aria-labelledby="collection-mode" defaultValue={initial?.perItem ? 'item' : 'order'}>
          {choices.map(([value, name, description]) => <label key={value} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-background p-3 transition-colors hover:border-primary/50 has-[[data-state=checked]]:border-primary/50">
            <RadioGroupItem value={value} className="mt-0.5" />
            <span className="font-medium">{name}<span className={'block ' + hint}>{description}</span></span>
          </label>)}
        </RadioGroup>
      </div>
    </div>
  </fieldset>;
}
