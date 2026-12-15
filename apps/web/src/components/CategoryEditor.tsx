import { FormEvent, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, ImagePlus, ShoppingCart } from 'lucide-react';
import { CategoryTelegramPreview } from './CategoryTelegramPreview';
import { useMutation } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { apiFetch } from '../lib/api';

export interface CategoryItem {
  id: number;
  botId: number;
  name: string;
  description?: string | null;
  descriptionEn?: string | null;
  imageUrl: string | null;
  iconEmoji: string | null;
  sortOrder: number;
  isActive: boolean;
  _count?: { products: number; children: number };
}

const field = 'mt-1.5 h-8 w-full bg-background text-xs font-normal md:text-xs focus-visible:ring-0 focus-visible:border-ring';
const hint = 'mt-1.5 text-xs font-normal leading-relaxed text-neutral-500 dark:text-neutral-400';
const customId = /^\{\{(\d{1,20})\}\}$/;
function emojiMode(value: string) {
  if (!value || /^[📁📂🛒]\uFE0F?$/u.test(value)) return 'default';
  return customId.test(value) ? 'custom' : 'emoji';
}

function normalizeName(value: string) {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

export function CategoryEditor({ botId, category, categories, onOpenCategory, onClose, onSaved }: {
  botId: string;
  category?: CategoryItem;
  categories: CategoryItem[];
  onOpenCategory: (category: CategoryItem) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const nameInput = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [url, setUrl] = useState(category?.imageUrl ?? '');
  const [showUrl, setShowUrl] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const currentEmoji = category?.iconEmoji ?? '';
  const [mode, setMode] = useState(emojiMode(currentEmoji));
  const [visible, setVisible] = useState(category?.isActive ?? true);
  const [name, setName] = useState(category?.name ?? '');
  const [descriptions, setDescriptions] = useState({ vi: category?.description ?? '', en: category?.descriptionEn ?? '' });
  const [language, setLanguage] = useState('vi');
  const [emoji, setEmoji] = useState(customId.test(currentEmoji) ? '' : currentEmoji);
  const [emojiId, setEmojiId] = useState(currentEmoji.match(customId)?.[1] ?? '');
  const [previewOpen, setPreviewOpen] = useState(false);
  const icon = mode === 'default' ? '🛒' : mode === 'emoji' ? emoji.trim() : '{{' + emojiId.trim() + '}}';
  const normalized = normalizeName(name);
  const duplicate = normalized && categories.find(item =>
    String(item.botId) === botId && item.id !== category?.id && normalizeName(item.name) === normalized
  );

  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const objectUrl = URL.createObjectURL(file);
    setPreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  function selectFile(image: File) {
    if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(image.type) || image.size > 5 * 1024 * 1024) {
      setError('Chọn ảnh JPG, PNG, GIF hoặc WEBP có dung lượng tối đa 5 MB.');
      return;
    }
    setError('');
    setFile(image);
    setUrl('');
    setShowUrl(false);
  }

  const save = useMutation({
    mutationFn: async (data: FormData) => {
      let imageUrl = url.trim();
      if (file) {
        const upload = new FormData();
        upload.set('image', file);
        imageUrl = (await apiFetch<{ url: string }>(`/admin/categories/banner?bot_id=${botId}`, { method: 'POST', body: upload })).url;
      }
      const text = (key: string) => String(data.get(key) ?? '').trim();
      const payload = {
        botId: Number(botId), name: text('name'), description: text('description') || null,
        descriptionEn: text('descriptionEn') || null, imageUrl: imageUrl || null,
        iconEmoji: icon,
        isActive: visible, sortOrder: Number(text('sortOrder')),
      };
      return apiFetch(category ? `/admin/categories/${category.id}` : '/admin/categories', {
        method: category ? 'PATCH' : 'POST', body: JSON.stringify(payload),
      });
    },
    onSuccess: onSaved,
    onError: (err) => setError(err instanceof Error ? err.message : 'Lưu danh mục thất bại.'),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!save.isPending) save.mutate(new FormData(event.currentTarget));
  }

  const title = category ? 'Chỉnh sửa danh mục' : 'Thêm danh mục';
  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent aria-describedby={undefined} showCloseButton={!save.isPending}
        onPointerDownOutside={event => event.preventDefault()}
        onOpenAutoFocus={event => { event.preventDefault(); nameInput.current?.focus(); }}
        className="block max-h-[92dvh] overflow-hidden rounded-2xl border-border p-0 text-foreground sm:max-w-[min(1024px,calc(100%-3rem))] motion-reduce:animate-none">
        <form onSubmit={submit} className="flex max-h-[calc(92dvh-2px)] flex-col">
        <DialogHeader className="border-b border-border px-5 py-4 text-left md:px-6">
          <DialogTitle className="text-base tracking-tight">{title}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto">
          <fieldset disabled={save.isPending} className="grid min-w-0 text-xs font-medium md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="grid min-w-0 content-start gap-4 p-5 md:px-6">
              <label>Tên danh mục <span className="text-red-500">*</span>
                <Input ref={nameInput} required pattern=".*\S.*" name="name" value={name} onChange={e => setName(e.target.value)}
                  aria-describedby={duplicate ? 'category-duplicate' : undefined} className={field} />
              </label>
              {duplicate && (
                <div id="category-duplicate" role="status" className="-mt-2 text-xs text-muted-foreground">
                  Bot này đã có danh mục “{duplicate.name}”. Bạn vẫn có thể lưu.{' '}
                  <Button variant="link" type="button" className="h-auto p-0 text-xs underline" onClick={() => {
                    if (window.confirm('Bỏ thay đổi chưa lưu và mở danh mục “' + duplicate.name + '”?')) onOpenCategory(duplicate);
                  }}>Mở danh mục hiện có</Button>
                </div>
              )}
              <Tabs value={language} onValueChange={setLanguage}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Mô tả</span>
                  <TabsList className="group-data-[orientation=horizontal]/tabs:h-8" aria-label="Ngôn ngữ mô tả">
                    <TabsTrigger className="text-xs" value="vi">Tiếng Việt</TabsTrigger>
                    <TabsTrigger className="text-xs" value="en">Tiếng Anh</TabsTrigger>
                  </TabsList>
                </div>
                {(['vi', 'en'] as const).map(lang => (
                  <TabsContent key={lang} value={lang} forceMount className="data-[state=inactive]:hidden">
                    <Textarea name={lang === 'vi' ? 'description' : 'descriptionEn'}
                      aria-label={lang === 'vi' ? 'Mô tả tiếng Việt' : 'Mô tả tiếng Anh'}
                      aria-describedby="category-description-note"
                      value={descriptions[lang]}
                      onChange={e => setDescriptions({ ...descriptions, [lang]: e.target.value })}
                      maxLength={2000} className="min-h-36 resize-y text-xs font-normal md:min-h-48 md:text-xs lg:min-h-56 focus-visible:ring-0" />
                  </TabsContent>
                ))}
                <p id="category-description-note" className="text-xs font-normal leading-relaxed text-muted-foreground">
                  Khách sẽ thấy mô tả khi mở danh mục trong Telegram. Để chèn emoji tùy chỉnh, dùng cú pháp {'{{ID emoji}}'}.
                </p>
              </Tabs>
              <label className="max-w-28">Thứ tự<Input type="number" name="sortOrder" defaultValue={category?.sortOrder ?? 0} className={field} /></label>
            </div>
            <div className="grid min-w-0 content-start gap-4 border-t border-neutral-200 bg-neutral-50 p-5 md:px-6 md:border-t-0 md:border-l dark:border-white/10 dark:bg-white/[0.025]">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold">Hiển thị trên bot</h3>
                <Button type="button" size="icon-sm" variant="ghost"
                  aria-label="Xem trước trên Telegram" aria-expanded={previewOpen}
                  title={previewOpen ? 'Ẩn bản xem trước' : 'Xem trước trên Telegram'}
                  className="size-7 text-muted-foreground hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground focus-visible:ring-1"
                  onClick={() => setPreviewOpen(open => !open)}>
                  {previewOpen ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
                </Button>
              </div>
              {previewOpen && <CategoryTelegramPreview botId={botId} name={name.trim()} image={preview || url.trim()}
                icon={icon} customIcon={mode === 'custom'} visible={visible}
                description={language === 'en' ? descriptions.en.trim() || descriptions.vi.trim() : descriptions.vi.trim() || descriptions.en.trim()}
                empty={!category?._count?.products} />}
              <div>
                <div className="mb-1 flex justify-between"><span>Ảnh bìa</span>
                  <button type="button" onClick={() => setShowUrl(!showUrl)} className="text-xs text-neutral-600 underline decoration-neutral-300 underline-offset-4 hover:text-black dark:text-neutral-300">{showUrl ? 'Ẩn ô nhập link' : 'Nhập link ảnh'}</button>
                </div>
                {showUrl && <Input type="url" aria-label="Link ảnh banner" placeholder="https://" pattern="https?://.+" value={url.startsWith('/api/category-banners/') ? '' : url} onChange={e => { setUrl(e.target.value); setFile(null); }} className={field + ' mb-2'} />}
                <input ref={picker} type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden onChange={e => { if (e.target.files?.[0]) selectFile(e.target.files[0]); e.target.value = ''; }} />
                <button type="button" onClick={() => picker.current?.click()} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
                  onDrop={e => {
                    e.preventDefault(); setDragging(false);
                    if (save.isPending) return;
                    const dropped = e.dataTransfer.files[0];
                    if (dropped) return selectFile(dropped);
                    const link = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')).split(/\r?\n/).find(line => /^https?:\/\//i.test(line.trim()));
                    if (link) { setFile(null); setUrl(link.trim()); setError(''); }
                    else setError('Thả tệp ảnh hoặc đường dẫn HTTP/HTTPS đến ảnh.');
                  }}
                  className={`flex min-h-28 md:min-h-44 w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed p-3 text-center ${dragging ? 'border-black/50 bg-neutral-100 dark:border-white dark:bg-neutral-700' : 'border-neutral-300 bg-white hover:border-neutral-400 dark:border-white/20 dark:bg-neutral-800'}`}>
                  {preview || url ? <img alt="Ảnh banner danh mục" src={preview || url} className="max-h-24 md:max-h-32 max-w-full rounded object-contain" /> :
                    <span className="mb-2 text-muted-foreground"><ImagePlus size={20} strokeWidth={1.5} /></span>}
                  {file || url ? 'Chọn ảnh khác' : 'Chọn hoặc thả ảnh vào đây'}
                  <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400">JPG, PNG, GIF hoặc WEBP, tối đa 5 MB.</span>
                </button>
                <div className="flex items-baseline justify-between gap-2"><p className={hint}>Ảnh xuất hiện phía trên mô tả trong Telegram.</p>
                  {(file || url) && <button type="button" className="shrink-0 text-xs underline" onClick={() => { setFile(null); setUrl(''); }}>Gỡ ảnh</button>}
                </div>
              </div>
              <div>
                <label htmlFor="category-emoji">Biểu tượng</label>
                <Select value={mode} onValueChange={setMode} disabled={save.isPending}>
                  <SelectTrigger size="sm" id="category-emoji" className={field}><SelectValue /></SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem className="text-xs" value="default"><ShoppingCart /> Icon mặc định (🛒)</SelectItem>
                    <SelectItem className="text-xs" value="emoji">Emoji tùy chọn</SelectItem>
                    <SelectItem className="text-xs" value="custom">Custom Emoji Telegram</SelectItem>
                  </SelectContent>
                </Select>
                {mode === 'custom' && <Input name="emojiId" aria-label="ID emoji Telegram" placeholder="ID emoji Telegram" required pattern="[0-9]{1,20}" value={emojiId} onChange={e => setEmojiId(e.target.value)} className={field + ' max-w-[405px]'} />}
                {mode === 'emoji' && <Input name="emoji" aria-label="Emoji tùy chọn" required value={emoji} onChange={e => setEmoji(e.target.value)} className={field + ' max-w-[405px]'} />}
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-neutral-200 pt-4 dark:border-white/10">
                Hiển thị danh mục
                <Switch checked={visible} onCheckedChange={setVisible} disabled={save.isPending} className="data-[state=checked]:bg-primary-500 focus-visible:ring-1" />
              </label>
            </div>
          </fieldset>
        </div>
        <DialogFooter className="flex-row flex-wrap items-center justify-end border-t border-border px-6 py-3">
          {error && <p role="alert" className="mr-auto text-sm text-red-600 dark:text-red-400">{error}</p>}
          <Button size="toolbar" variant="toolbarSecondary" type="button" disabled={save.isPending} onClick={onClose}>Huỷ</Button>
          <Button size="toolbar" variant="toolbarPrimary" type="submit" disabled={save.isPending}>{save.isPending ? 'Đang lưu…' : category ? 'Cập nhật' : title}</Button>
        </DialogFooter>
      </form>
      </DialogContent>
    </Dialog>
  );
}
