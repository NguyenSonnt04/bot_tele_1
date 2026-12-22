import { useEffect, useRef } from 'react';
import { Check, Landmark, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { Button } from '../components/ui/button';

const templates = [
  { id: 'qronly', title: 'Chỉ mã QR', detail: 'Tối giản, tập trung vào việc quét mã.' },
  { id: 'compact', title: 'Thu gọn', detail: 'Có logo ngân hàng để dễ nhận biết.' },
  { id: 'standard', title: 'Tiêu chuẩn', detail: 'Thêm thông tin tài khoản bên dưới mã.' },
] as const;
export type Template = typeof templates[number]['id'];

export function QrTemplatePicker({ value, onChange }: { value: Template; onChange: (value: Template) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const selectedTemplate = templates.find(item => item.id === value) ?? templates[0];
  useEffect(() => {
    if (canvas.current) {
      // Local illustration only. Never encode a live account or a payable invoice.
      void QRCode.toCanvas(canvas.current, 'BOTDESK - MA MINH HOA - KHONG THANH TOAN', { width: 352, margin: 3 });
    }
  }, []);
  return <div className="grid min-w-0 @2xl:grid-cols-2">
    <section className="min-w-0 space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="text-sm font-semibold">Chọn mẫu hiển thị</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Chọn cách khách nhìn thấy mã QR trong hóa đơn.</p>
      </div>
      <div className="grid gap-2" role="group" aria-label="Bố cục mã VietQR">
        {templates.map(({ id, title, detail }) => {
          const selected = value === id;
          return <Button key={id} variant="ghost" size="sm" type="button" aria-pressed={selected} onClick={() => onChange(id)}
            className={`h-auto w-full justify-start gap-3 rounded-xl border px-3.5 py-2.5 text-left text-xs whitespace-normal shadow-none ${selected
              ? 'border-primary-500 bg-primary-50/70 dark:border-primary-400 dark:bg-primary-500/10'
              : 'border-border bg-background hover:bg-muted/40'}`}>
            <span className={`grid w-8 shrink-0 justify-items-center gap-0.5 ${selected ? 'text-primary-600 dark:text-primary-300' : 'text-muted-foreground'}`} aria-hidden="true">
              {id !== 'qronly' && <span className="h-0.5 w-3.5 bg-current" />}
              <QrCode className={id === 'qronly' ? 'size-6' : 'size-[18px]'} />
              {id === 'standard' && <span className="h-0.5 w-4.5 bg-current" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
                {title}
                {selected && <span className="rounded-md bg-primary-100 px-1.5 py-0.5 text-[10px] font-medium text-primary-700 dark:bg-primary-500/25 dark:text-primary-200">Đang dùng</span>}
              </span>
              <span className="mt-0.5 block text-xs font-normal leading-5 text-muted-foreground">{detail}</span>
            </span>
            <span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded-full border ${selected
              ? 'border-primary-500 bg-primary-500 text-white' : 'border-input'}`}>
              {selected && <Check className="size-3.5" />}
            </span>
          </Button>;
        })}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">Tài khoản nhận, số tiền và nội dung chuyển khoản sẽ được điền sẵn khi khách quét mã.</p>
    </section>
    <figure className="flex flex-col items-center justify-center gap-4 border-t border-border bg-muted/30 p-5 @2xl:border-t-0 @2xl:border-l">
      <div className="flex w-full max-w-56 items-center justify-between gap-3">
        <figcaption className="text-sm font-semibold" aria-live="polite">Bản xem trước</figcaption>
        <span className="text-xs text-muted-foreground">{selectedTemplate.title}</span>
      </div>
      <div className="grid w-full max-w-56 grid-cols-1 justify-items-center rounded-xl border border-neutral-200 bg-white p-4 text-ink shadow-sm" aria-hidden="true">
        {value !== 'qronly' && <div className="flex w-full items-center justify-between gap-4 px-2">
          <img src="/logos/vietqr.svg" alt="" className="w-16" />
          <Landmark className="size-5 text-primary-600" />
        </div>}
        <canvas ref={canvas} className="aspect-square h-auto! w-full!" />
        {value === 'standard' && <div className="text-center text-xs">
          <div className="font-semibold">NGUYEN VAN A</div>
          <div className="mt-1 text-muted-ink">Ngân hàng · 0123456789</div>
        </div>}
      </div>
      <p className="text-center text-xs text-muted-foreground">Mã minh họa, không dùng để thanh toán.</p>
    </figure>
  </div>;
}
