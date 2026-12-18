import { useEffect, useRef } from 'react';
import { Check, Landmark, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { Button } from '../components/ui/button';

const templates = [
  { id: 'qronly', title: 'Chỉ mã QR', detail: 'Dành toàn bộ khung hình cho mã quét.' },
  { id: 'compact', title: 'Thu gọn', detail: 'Kèm logo để khách nhận biết ngân hàng.' },
  { id: 'standard', title: 'Tiêu chuẩn', detail: 'Hiển thị thêm thông tin nhận tiền bên dưới mã.' },
] as const;
export type Template = typeof templates[number]['id'];

export function QrTemplatePicker({ value, onChange }: { value: Template; onChange: (value: Template) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) {
      // Local illustration only. Never encode a live account or a payable invoice.
      void QRCode.toCanvas(canvas.current, 'BOTDESK - MA MINH HOA - KHONG THANH TOAN', { width: 352, margin: 3 });
    }
  }, []);
  return <div className="grid min-w-0 @2xl:grid-cols-2">
    <section className="min-w-0 space-y-4 p-4 sm:p-6">
      <h2 className="font-semibold">Bố cục mã VietQR</h2>
      <div className="grid gap-2.5" role="group" aria-label="Bố cục mã VietQR">
        {templates.map(({ id, title, detail }) => {
          const selected = value === id;
          return <Button key={id} variant="outline" type="button" aria-pressed={selected} onClick={() => onChange(id)}
            className="h-auto w-full justify-start gap-3 rounded-xl border-border px-4 py-3.5 text-left whitespace-normal shadow-none aria-pressed:border-primary-500 aria-pressed:bg-primary-50/70 dark:aria-pressed:border-primary-400 dark:aria-pressed:bg-primary-500/10">
            <span className="grid w-8 shrink-0 justify-items-center gap-0.5 text-muted-foreground" aria-hidden="true">
              {id !== 'qronly' && <span className="h-0.5 w-4 bg-current" />}
              <QrCode className={id === 'qronly' ? 'size-7' : 'size-5'} />
              {id === 'standard' && <span className="h-0.5 w-5 bg-current" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{title}</span>
              <span className="mt-0.5 block text-sm font-normal text-muted-foreground">{detail}</span>
            </span>
            <span aria-hidden="true" className={`grid size-5 shrink-0 place-items-center rounded-full border ${selected
              ? 'border-primary-500 bg-primary-500 text-white' : 'border-input'}`}>
              {selected && <Check className="size-3.5" />}
            </span>
          </Button>;
        })}
      </div>
      <p className="text-sm text-muted-foreground">Mọi mẫu đều điền sẵn tài khoản nhận, số tiền và nội dung chuyển khoản khi khách quét mã.</p>
    </section>
    <figure className="subtle-dots flex flex-col items-center justify-center gap-4 border-t border-border bg-muted/50 p-5 @2xl:border-t-0 @2xl:border-l">
      <figcaption className="text-sm font-medium" aria-live="polite">Xem trước · {templates.find(item => item.id === value)?.title}</figcaption>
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
