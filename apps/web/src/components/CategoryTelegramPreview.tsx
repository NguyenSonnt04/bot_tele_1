import { useQuery } from '@tanstack/react-query';
import { mergeBotUiConfig, type BotUiConfig } from '@bot/shared';
import { apiFetch } from '../lib/api';

interface PreviewProps {
  botId: string;
  name: string;
  image: string;
  icon: string;
  customIcon: boolean;
  description: string;
  visible: boolean;
  empty: boolean;
}

export function CategoryTelegramPreview({ botId, name, image, icon, customIcon, description, visible, empty }: PreviewProps) {
  const { data: bots = [] } = useQuery({
    queryKey: ['bots'],
    queryFn: () => apiFetch<{ id: number; name: string; uiConfigJson?: Partial<BotUiConfig> }[]>('/admin/bots'),
  });
  const bot = bots.find(item => String(item.id) === botId);
  const ui = mergeBotUiConfig(bot?.uiConfigJson);
  const title = name || 'Tên danh mục';
  const menuLabel = customIcon ? '📁 ' + title.slice(0, 32) : (icon ? icon + ' ' + title : title).slice(0, 32);
  const header = ui.categoryHeaderTemplate
    .replace(/\{\{icon\}\}/g, () => icon ? (customIcon ? '📁' : icon) + ' ' : '')
    .replace(/\{\{name\}\}/g, () => title);
  const message = [header, description, empty && ui.emptyCategoryText].filter(Boolean).join('\n\n')
    .replace(/\{\{\d{1,20}\}\}/g, '📁');

  return (
    <section aria-label="Xem trước trên Telegram" className="overflow-hidden rounded-xl border border-border bg-background font-normal">
      <div className="border-b border-border px-3 py-2 font-semibold">{bot?.name || 'Telegram'}</div>
      <div className="telegram-preview-canvas grid gap-3 p-3">
        {visible ? (
          <div>
            <div className="mb-1 text-[11px] font-medium">Nút trên menu</div>
            <span className="inline-block max-w-full break-words rounded-md bg-black/50 px-3 py-1.5 font-medium text-white">{menuLabel}</span>
          </div>
        ) : <p>Danh mục đang ẩn trên menu bot.</p>}
        <div className="overflow-hidden rounded-xl rounded-bl-sm bg-background shadow-sm">
          {image && <img src={image} alt="Ảnh bìa danh mục" className="max-h-48 w-full object-contain" />}
          <p className="whitespace-pre-wrap break-words px-3 py-2 leading-relaxed">{message}</p>
        </div>
      </div>
      {(customIcon || /\{\{\d{1,20}\}\}/.test(description)) && (
        <p className="px-3 py-2 text-[11px] text-muted-foreground">Bản xem trước dùng 📁 thay cho emoji Telegram tùy chỉnh.</p>
      )}
    </section>
  );
}
