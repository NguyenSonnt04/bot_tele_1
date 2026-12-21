import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown, ImagePlus, PackagePlus, Plus, Trash2 } from 'lucide-react';
import { defaultProductSettings, formatVnd, readProductSettings, validateProductSettings, type ProductSettings, type StockMode } from '@bot/shared';
import { apiFetch } from '../lib/api';
import { Modal } from './ui';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { Textarea } from './ui/textarea';
import type { ProductItem } from './ProductTable';

type Option = { id: number; name: string };
type Detail = ProductItem & {
  settingsJson?: ProductSettings; infiniteContent: string | null; maxQuantityPerOrder: number;
  supplierId: number | null; supplierSku: string | null; supplierMinMinutes: number; supplierMaxCostVnd: number | null;
};
type Props = { botId: string; productId: number | null; categories: Option[]; initialCategory: string; onClose: () => void; onSaved: () => void };
const grid = 'grid min-w-0 gap-3 sm:grid-cols-2';
const inputClass = 'h-8.5 min-w-0 text-xs md:text-xs';
const hint = 'text-xs font-normal leading-relaxed text-muted-foreground';
const editorSelectItem = 'min-h-8 cursor-pointer rounded-md text-xs data-[state=checked]:font-semibold data-[state=checked]:text-primary-700 dark:data-[state=checked]:text-primary-200 focus:bg-primary-50 dark:focus:bg-primary-500/20';
const editorSelectContent = 'z-[110] max-h-[min(18rem,var(--radix-select-content-available-height))] w-[var(--radix-select-trigger-width)] min-w-0 rounded-lg border-primary-200/80 bg-background dark:border-primary-400/25';
const editorSelectTrigger = 'w-full min-w-0 rounded-lg text-xs data-[size=sm]:h-8.5 data-[state=open]:border-primary-500 focus-visible:ring-primary-500/15';

function Section({ title, children, expanded = false }: { title: string; children: ReactNode; expanded?: boolean }) {
  return <details open={expanded} className="group/section border-b border-border last:border-0">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-[13px] font-semibold [&::-webkit-details-marker]:hidden">
      {title}<ChevronDown className="size-4 text-muted-foreground transition-transform group-open/section:rotate-180" />
    </summary>
    <div className="grid gap-3 pb-4">{children}</div>
  </details>;
}

function Field({ label, note, ...props }: ComponentProps<typeof Input> & { label: string; note?: string }) {
  return <label className="grid min-w-0 content-start gap-1.5 text-xs font-medium">
    <span>{label}{props.required && <span className="text-destructive"> *</span>}</span>
    <Input className={inputClass} {...props} />
    {note && <span className={hint}>{note}</span>}
  </label>;
}

function Toggle({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
    <span>{label}{note && <span className={'mt-0.5 block ' + hint}>{note}</span>}</span>
    <Switch checked={checked} onCheckedChange={onChange} className="data-[state=checked]:bg-primary-500" />
  </label>;
}

function localTime(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function ProductEditor(props: Props) {
  const detail = useQuery({
    queryKey: ['product-editor', props.botId, props.productId],
    queryFn: () => apiFetch<Detail>('/admin/products/' + props.productId),
    enabled: props.productId !== null, gcTime: 0,
  });
  if (props.productId !== null && !detail.data) return <Modal open onClose={props.onClose} title="Chỉnh sửa sản phẩm">
    {detail.isError ? <Button size="toolbar" variant="toolbarSecondary" onClick={() => detail.refetch()}>Tải lại sản phẩm</Button> : 'Đang tải thông tin sản phẩm…'}
  </Modal>;
  return <EditorForm {...props} product={detail.data} />;
}

function EditorForm({ botId, product, categories, initialCategory, onClose, onSaved }: Props & { product?: Detail }) {
  const s = readProductSettings(product?.settingsJson);
  const [usd, setUsd] = useState(s.customUsd);
  const [flash, setFlash] = useState(Boolean(s.flash));
  const [tiers, setTiers] = useState(s.wholesale.map((item, id) => ({ ...item, id })));
  const nextTier = useRef(tiers.length);
  const [stock, setStock] = useState<StockMode>(product?.stockMode ?? 'ACCOUNT_POOL');
  const [supplierId, setSupplierId] = useState(String(product?.supplierId ?? ''));
  const [supplierSku, setSupplierSku] = useState(product?.supplierSku ?? '');
  const [sourceProductId, setSourceProductId] = useState(product?.supplierSku?.split(':')[0] ?? '');
  const [needsInfo, setNeedsInfo] = useState(Boolean(s.deliveryPrompt));
  const [flags, setFlags] = useState({ featured: product?.isFeatured ?? false, active: product?.isActive ?? true,
    points: s.allowPoints, preorder: s.preorder, market: s.marketplace, partner: s.partnerApi });
  const flag = (key: keyof typeof flags) => (v: boolean) => setFlags(current => ({ ...current, [key]: v }));
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState(s.imageUrl);
  const [preview, setPreview] = useState('');
  const customEmoji = s.emoji.match(/^\{\{(\d{1,20})\}\}$/);
  const [emojiMode, setEmojiMode] = useState(customEmoji ? 'custom' : s.emoji ? 'emoji' : 'default');
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [category, setCategory] = useState(product ? String(product.categoryId ?? '') : initialCategory);
  const [base, setBase] = useState(String(product?.priceVnd ?? 45000));
  const groups = useQuery({ queryKey: ['price-groups', botId], queryFn: () => apiFetch<Option[]>('/admin/products/price-groups?bot_id=' + botId) });
  const suppliers = useQuery({
    queryKey: ['supplier-choices', botId], enabled: stock === 'SUPPLIER_API',
    queryFn: () => apiFetch<(Option & { isActive: boolean; activationOnly: boolean; hasVariants: boolean })[]>('/admin/suppliers/choices?bot_id=' + botId),
  });
  const supplier = suppliers.data?.find(shop => String(shop.id) === supplierId);
  const activationOnly = supplier?.activationOnly;
  const hasVariants = supplier?.hasVariants;
  const catalogUrl = `/admin/suppliers/${supplierId}/products?bot_id=${botId}`;
  const sourceProducts = useQuery({
    queryKey: ['supplier-products', botId, supplierId],
    enabled: stock === 'SUPPLIER_API' && Boolean(hasVariants),
    queryFn: () => apiFetch<{ id: string; name: string }[]>(catalogUrl),
    retry: false,
  });
  const catalog = useQuery({
    queryKey: ['supplier-catalog', botId, supplierId, hasVariants ? sourceProductId : null],
    enabled: stock === 'SUPPLIER_API' && Boolean(activationOnly) && (!hasVariants || Boolean(sourceProductId)),
    queryFn: () => apiFetch<{ sku: string; name: string; priceVnd: number | string; stock: number; minQuantity?: number }[]>(
      hasVariants ? catalogUrl + '&product_id=' + encodeURIComponent(sourceProductId) : catalogUrl,
    ),
    retry: false,
  });
  const selectedSupplierProduct = catalog.data?.find(item => item.sku === supplierSku);

  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const src = URL.createObjectURL(file);
    setPreview(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);

  function selectFile(f: File) {
    if (!['image/png','image/jpeg','image/webp','image/gif'].includes(f.type) || f.size > 5 * 1024 * 1024) {
      setError('Ảnh banner phải là JPG, PNG, GIF hoặc WEBP và tối đa 5 MB.'); return;
    }
    setFile(f); setUrl(''); setError('');
  }

  const save = useMutation({
    mutationFn: async (data: FormData) => {
      const text = (name: string) => String(data.get(name) ?? '').trim();
      const num = (name: string) => Number(text(name));
      const optional = (name: string) => text(name) ? num(name) : null;
      const price = (key: string) => ({ vnd: num(key), usd: usd ? optional(key + '-usd') : null });
      const maxQuantity = num('max');
      const settingsJson: ProductSettings = {
        ...defaultProductSettings, nameEn: text('nameEn'), descriptionEn: text('descriptionEn'),
        emoji: emojiMode === 'custom' ? '{{' + text('emojiId') + '}}' : text('emoji'),
        customerNote: text('note'), displaySold: optional('sold'), imageUrl: url.trim(), minQuantity: num('min'),
        customUsd: usd, baseUsd: usd ? optional('base-usd') : null,
        groupPrices: (groups.data ?? []).filter(g => text('group-' + g.id)).map(g => ({ groupId: g.id, price: price('group-' + g.id) })),
        flash: flash ? { start: new Date(text('start')).toISOString(), end: new Date(text('end')).toISOString(), price: price('sale') } : null,
        wholesale: tiers.map(t => ({ quantity: num('qty-' + t.id), price: price('tier-' + t.id) })),
        allowPoints: flags.points, preorder: stock === 'ACCOUNT_POOL' && flags.preorder, marketplace: flags.market, partnerApi: flags.partner,
        deliveryPrompt: needsInfo ? text('prompt') : '',
      };
      const issue = validateProductSettings(settingsJson, maxQuantity);
      if (issue) throw new Error(issue);
      if (file) {
        const upload = new FormData(); upload.set('image', file);
        settingsJson.imageUrl = (await apiFetch<{ url: string }>('/admin/categories/banner', { method: 'POST', body: upload })).url;
      }
      const payload = { botId: Number(botId), categoryId: category ? Number(category) : null, name: text('name'), description: text('description') || null,
        priceVnd: Number(base), stockMode: stock, infiniteContent: stock === 'INFINITE' ? text('content') : null,
        warrantyCode: text('warranty') || null, warrantyHours: num('hours'), maxQuantityPerOrder: maxQuantity,
        isActive: flags.active, isFeatured: flags.featured, settingsJson,
        ...(stock === 'SUPPLIER_API' ? {
          supplierId: Number(supplierId), supplierSku: text('supplierSku'),
          supplierMinMinutes: num('supplierMinMinutes'), supplierMaxCostVnd: num('supplierMaxCost'),
        } : {}),
      };
      return apiFetch(product ? '/admin/products/' + product.id : '/admin/products', { method: product ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    },
    onSuccess: onSaved, onError: (e: Error) => setError(e.message),
  });

  return <Modal open title={product ? 'Chỉnh sửa sản phẩm' : 'Thêm sản phẩm mới'} icon={<PackagePlus className="size-5" />}
    onClose={() => { if (!save.isPending) onClose(); }} maxWidthClass="max-w-3xl lg:max-w-6xl"
    footer={<><div role="alert" className="text-xs text-destructive">{error}</div>
      <div className="flex shrink-0 gap-2"><Button type="button" variant="toolbarSecondary" size="toolbar" disabled={save.isPending} onClick={onClose}>Huỷ</Button>
        <Button variant="toolbarPrimary" size="toolbar" form="product-editor" type="submit"
          disabled={save.isPending || !groups.data || (stock === 'SUPPLIER_API' && (!suppliers.data?.length || !supplierId || !supplierSku.trim()))}>{save.isPending ? 'Đang lưu…' : product ? 'Cập nhật' : 'Tạo sản phẩm'}</Button></div></>}>
    <form id="product-editor" onInvalidCapture={event => {
      let el: HTMLElement | null = event.target as HTMLElement;
      while (el) { if (el instanceof HTMLDetailsElement) el.open = true; el = el.parentElement; }
    }} onSubmit={event => { event.preventDefault(); setError(''); if (!save.isPending && groups.data) save.mutate(new FormData(event.currentTarget)); }}>
      <fieldset disabled={save.isPending} className="min-w-0">
        <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
          <div className="min-w-0 border-b border-border lg:border-b-0">
            <Section title="Thông tin cơ bản" expanded>
              <div className={grid}>
                <Field label="Tên sản phẩm" name="name" required pattern={'.*\\S.*'} autoFocus maxLength={200} defaultValue={product?.name} />
                <Field label="Tên sản phẩm (Tiếng Anh)" name="nameEn" defaultValue={s.nameEn} maxLength={200} note="Để trống để dùng tên tiếng Việt." />
              </div>
              <div className="grid min-w-0 gap-1.5 text-xs font-medium">
                <label htmlFor="product-category">Danh mục</label>
                <Select value={category || 'none'} onValueChange={value => setCategory(value === 'none' ? '' : value)} disabled={save.isPending}>
                  <SelectTrigger id="product-category" size="sm" aria-describedby="product-category-hint"
                    className={editorSelectTrigger}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" align="start" onEscapeKeyDown={event => event.stopPropagation()}
                    className={editorSelectContent}>
                    <SelectItem value="none" className={editorSelectItem}>Không có danh mục</SelectItem>
                    {categories.length > 0 && <SelectSeparator />}
                    {categories.map(c => <SelectItem key={c.id} value={String(c.id)} className={editorSelectItem}>
                      <span className="block truncate">{c.name}</span>
                    </SelectItem>)}
                  </SelectContent>
                </Select>
                <span id="product-category-hint" className={hint}>Sản phẩm không thuộc danh mục sẽ xuất hiện ở menu chính.</span>
              </div>
              <Toggle label="Sản phẩm nổi bật" note="Hiển thị thêm ở menu chính khi sản phẩm và danh mục đang bật." checked={flags.featured} onChange={flag('featured')} />
            </Section>
            <Section title="Giá bán" expanded>
              <div className={grid}>
                <Field label="Giá gốc (VNĐ)" name="base" type="number" min="1" required value={base} onChange={e => setBase(e.target.value)} note="Áp dụng cho nhóm Khách hàng." />
                <Field label="Số lượng mua tối thiểu" name="min" type="number" min="1" required defaultValue={s.minQuantity} />
              </div>
              <details className="rounded-lg border border-primary-200 bg-primary-50/60 px-3 py-2.5 dark:border-primary-400/25 dark:bg-primary-500/10">
                <summary className="cursor-pointer text-xs font-semibold text-primary-700 dark:text-primary-200">Giá nâng cao & ưu đãi</summary>
                <div className="mt-4 grid gap-4">
              <Toggle label="Giá USD tùy chỉnh" note={usd ? 'Nhập USD cho tất cả mức giá đang sử dụng.' : 'Tự quy đổi 1 USD = 25.000 VNĐ' + (Number(base) > 0 ? ' · Giá gốc ' + (Number(base) / 25000).toLocaleString('vi-VN', {maximumFractionDigits: 4}) + ' USD.' : '.')}
                checked={usd} onChange={setUsd} />
              {usd && <Field label="Giá gốc (USD)" name="base-usd" type="number" step="any" min="0.000001" required defaultValue={s.baseUsd ?? ''} />}
              <details className="rounded-lg border border-primary-200/70 bg-background p-3 dark:border-primary-400/20"><summary className="cursor-pointer text-xs font-semibold marker:text-primary-500 dark:marker:text-primary-300">Giá theo nhóm khách hàng</summary>
                <div className="mt-3 grid gap-3"><p className={hint}>Để trống để dùng giá gốc. Nhóm Khách hàng luôn dùng giá gốc.</p>
                  {groups.data?.length === 0 && <p className={hint}>Bot này chưa có nhóm giá riêng.</p>}
                  {groups.data?.map(g => { const value = s.groupPrices.find(item => item.groupId === g.id)?.price;
                    return <div key={g.id} className={grid}><Field label={g.name + ' (VNĐ)'} name={'group-' + g.id} type="number" min="1" defaultValue={value?.vnd} />
                      {usd && <Field label={g.name + ' (USD)'} name={'group-' + g.id + '-usd'} type="number" min="0.000001" step="any" defaultValue={value?.usd ?? ''} />}</div>;
                  })}
                </div>
              </details>
              <Toggle label="Flash sale" note="Áp dụng giá thấp nhất trong các mức giá gốc, giá nhóm, Flash sale và giá sỉ đủ điều kiện." checked={flash} onChange={setFlash} />
              {flash && <div className={grid}><Field label="Bắt đầu" name="start" type="datetime-local" required defaultValue={localTime(s.flash?.start)} />
                <Field label="Kết thúc" name="end" type="datetime-local" required defaultValue={localTime(s.flash?.end)} />
                <Field label="Giá Flash sale (VNĐ)" name="sale" type="number" min="1" required defaultValue={s.flash?.price.vnd} />
                {usd && <Field label="Giá Flash sale (USD)" name="sale-usd" type="number" step="any" min="0.000001" required defaultValue={s.flash?.price.usd ?? ''} />}</div>}
              <div className="flex items-center justify-between gap-3"><span className="text-xs">Ưu đãi mua sỉ</span>
                <Button size="toolbar" variant="toolbarSecondary" type="button" onClick={() => setTiers([...tiers, { id: nextTier.current++, quantity: 2, price: { vnd: Number(base), usd: null } }])}><Plus /> Thêm mức</Button></div>
              {tiers.map(t => <div key={t.id} className="flex flex-wrap items-end gap-2 rounded-lg bg-primary-100/55 p-3 dark:bg-primary-400/10 [&>label]:min-w-24 [&>label]:flex-1 [&_input]:bg-background">
                <Field label="Mua từ" name={'qty-' + t.id} required type="number" min="1" defaultValue={t.quantity} />
                <Field label="Đơn giá (VNĐ)" name={'tier-' + t.id} required type="number" min="1" defaultValue={t.price.vnd} />
                {usd && <Field label="Đơn giá (USD)" name={'tier-' + t.id + '-usd'} required type="number" step="any" min="0.000001" defaultValue={t.price.usd ?? ''} />}
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Xoá mức mua sỉ" onClick={() => setTiers(tiers.filter(row => row.id !== t.id))}><Trash2 /></Button>
              </div>)}
                </div>
              </details>
              <Toggle label="Thanh toán bằng điểm" checked={flags.points} onChange={flag('points')} />
            </Section>
          </div>
          <div className="min-w-0 lg:border-l lg:border-border lg:pl-6">
            <Section title="Mô tả & hiển thị" expanded>
              <div className={grid}><label className="grid gap-1.5 text-xs font-medium">Mô tả<Textarea className="min-w-0 text-xs md:text-xs" name="description" defaultValue={product?.description ?? ''} /></label>
                <label className="grid gap-1.5 text-xs font-medium">Mô tả (Tiếng Anh)<Textarea className="min-w-0 text-xs md:text-xs" name="descriptionEn" maxLength={2000} defaultValue={s.descriptionEn} /></label></div>
              <p className={hint}>Hỗ trợ emoji dạng {'{{emoji_id}}'} với bot Premium.</p>
              <Field label="Link ảnh banner" placeholder="https://" value={url} onChange={e => { setUrl(e.target.value); setFile(null); }} />
              <input hidden type="file" ref={picker} accept="image/jpeg,image/png,image/gif,image/webp" onChange={e => { if (e.target.files?.[0]) selectFile(e.target.files[0]); e.target.value = ''; }} />
              <Button type="button" variant="outline" className="h-auto min-h-16 flex-wrap whitespace-normal border-dashed p-3 text-xs" onClick={() => picker.current?.click()}
                onDragOver={e => e.preventDefault()} onDrop={e => {
                  e.preventDefault(); if (e.dataTransfer.files[0]) return selectFile(e.dataTransfer.files[0]);
                  const link = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')).split(/\r?\n/).find(v => /^https?:\/\//i.test(v.trim()));
                  if (link) { setUrl(link.trim()); setFile(null); setError(''); } else setError('Thả tệp ảnh hoặc link ảnh HTTP/HTTPS.');
                }}>{preview || /^(https?:\/\/|\/api\/category-banners\/)/i.test(url) ?
                  <img src={preview || url} alt="Banner sản phẩm" className="max-h-20 w-full object-contain" /> : <ImagePlus />}
                {file?.name || 'Chọn ảnh hoặc thả file/link ảnh'}<span className={hint}>JPG, PNG, GIF, WEBP · Tối đa 5 MB</span></Button>
              {(file || url) && <Button type="button" variant="ghost" size="xs" className="justify-self-start" onClick={() => { setFile(null); setUrl(''); }}>Gỡ banner</Button>}
              <div className={grid}><div className="grid content-start gap-2">
                <div className="grid min-w-0 gap-1.5 text-xs font-medium">
                  <label htmlFor="product-emoji-mode">Emoji</label>
                  <Select value={emojiMode} onValueChange={setEmojiMode} disabled={save.isPending}>
                    <SelectTrigger id="product-emoji-mode" size="sm" className={editorSelectTrigger}><SelectValue /></SelectTrigger>
                    <SelectContent position="popper" align="start" className={editorSelectContent} onEscapeKeyDown={event => event.stopPropagation()}>
                      <SelectItem value="default" className={editorSelectItem}>🛒 Icon mặc định</SelectItem>
                      <SelectItem value="emoji" className={editorSelectItem}>Emoji tùy chọn</SelectItem>
                      <SelectItem value="custom" className={editorSelectItem}>Custom Emoji Telegram</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {emojiMode === 'emoji' && <Field label="Emoji tùy chọn" name="emoji" required defaultValue={customEmoji ? '' : s.emoji} />}
                {emojiMode === 'custom' && <Field label="ID emoji Telegram" name="emojiId" inputMode="numeric" pattern="[0-9]{1,20}" required defaultValue={customEmoji?.[1]} />}
              </div>
                <Field label="Số đã bán hiển thị cho khách" name="sold" type="number" min="0" defaultValue={s.displaySold ?? ''} placeholder="Tự động" note="Để trống để dùng số đã bán thực tế." /></div>
              <label className="grid gap-1.5 text-xs font-medium">Ghi chú khách hàng<Textarea className="min-w-0 text-xs md:text-xs" name="note" maxLength={2000} placeholder="Ví dụ: Hạn dùng 30 ngày" defaultValue={s.customerNote} />
                <span className={hint}>Gửi kèm khi giao hàng.</span></label>
            </Section>
            <Section title="Giao hàng" expanded>
              <div className={grid}><div className="grid min-w-0 gap-1.5 text-xs font-medium">
                <label htmlFor="product-stock-mode">Loại giao hàng</label>
                <Select value={stock} onValueChange={value => setStock(value as StockMode)} disabled={save.isPending}>
                  <SelectTrigger id="product-stock-mode" size="sm" className={editorSelectTrigger}><SelectValue /></SelectTrigger>
                  <SelectContent position="popper" align="start" className={editorSelectContent} onEscapeKeyDown={event => event.stopPropagation()}>
                    <SelectItem value="ACCOUNT_POOL" className={editorSelectItem}>Kho tài khoản</SelectItem>
                    <SelectItem value="INFINITE" className={editorSelectItem}>Kho vô hạn</SelectItem>
                    <SelectItem value="SUPPLIER_API" className={editorSelectItem}>Nguồn hàng API</SelectItem>
                  </SelectContent>
                </Select>
              </div>
                <Field label="Số lượng tối đa mỗi đơn" name="max" type="number" required min="1" defaultValue={product?.maxQuantityPerOrder ?? 20} /></div>
              {stock === 'INFINITE' && <label className="grid gap-1.5 text-xs font-medium">Nội dung giao cho khách<Textarea className="min-w-0 text-xs md:text-xs" name="content" defaultValue={product?.infiniteContent ?? ''} /></label>}
              {stock === 'SUPPLIER_API' && <>
                <div className={grid}>
                  <div className="grid min-w-0 content-start gap-1.5 text-xs font-medium">
                    <label htmlFor="product-supplier">Shop nguồn</label>
                    <Select value={supplierId} onValueChange={value => { setSupplierId(value); setSupplierSku(''); setSourceProductId(''); }}
                      disabled={save.isPending || !suppliers.data?.length}>
                      <SelectTrigger id="product-supplier" size="sm" className={editorSelectTrigger}>
                        <SelectValue placeholder={suppliers.isLoading ? 'Đang tải…' : 'Chọn shop nguồn'} />
                      </SelectTrigger>
                      <SelectContent position="popper" align="start" className={editorSelectContent} onEscapeKeyDown={event => event.stopPropagation()}>
                        {suppliers.data?.map(shop => <SelectItem key={shop.id} value={String(shop.id)} className={editorSelectItem}>
                          <span className="block min-w-0 truncate">{shop.name}{shop.isActive ? '' : ' (Tạm dừng)'}</span>
                        </SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  {hasVariants && <div className="grid min-w-0 content-start gap-1.5 text-xs font-medium">
                    <label htmlFor="source-product">Sản phẩm bên nguồn</label>
                    <Select value={sourceProductId} onValueChange={value => { setSourceProductId(value); setSupplierSku(''); }}>
                      <SelectTrigger id="source-product" size="sm" className={editorSelectTrigger} disabled={!sourceProducts.data?.length}>
                        <SelectValue placeholder={sourceProducts.isFetching ? 'Đang tải sản phẩm…' : 'Chọn sản phẩm theo tên'} />
                      </SelectTrigger>
                      <SelectContent position="popper" align="start" className={editorSelectContent} onEscapeKeyDown={event => event.stopPropagation()}>
                        {sourceProducts.data?.map(item => <SelectItem key={item.id} value={item.id} className={editorSelectItem}>{item.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {sourceProducts.isError && <Button type="button" size="toolbar" variant="toolbarSecondary" onClick={() => sourceProducts.refetch()}>Tải lại sản phẩm</Button>}
                    {sourceProducts.data?.length === 0 && <span className={hint}>Shop nguồn chưa có sản phẩm.</span>}
                  </div>}
                  {activationOnly ? <div className="grid min-w-0 content-start gap-1.5 text-xs font-medium">
                    <label htmlFor="supplier-product">{hasVariants ? 'Gói giao tự động' : 'Sản phẩm bên nguồn'}</label>
                    <input type="hidden" name="supplierSku" value={supplierSku} />
                    <Select value={supplierSku} onValueChange={setSupplierSku}>
                      <SelectTrigger id="supplier-product" size="sm" className={editorSelectTrigger}
                        title={selectedSupplierProduct?.name} disabled={!catalog.data?.length}>
                        <SelectValue placeholder={catalog.isFetching ? 'Đang tải…' : hasVariants ? 'Chọn gói sản phẩm' : 'Chọn sản phẩm theo tên'}>
                          {supplierSku && <span className="block min-w-0 truncate">{selectedSupplierProduct?.name ?? `Mã đã gắn #${supplierSku}`}</span>}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent position="popper" align="start" onEscapeKeyDown={event => event.stopPropagation()}
                        className={editorSelectContent}>
                        {supplierSku && !catalog.data?.some(item => item.sku === supplierSku) &&
                          <SelectItem value={supplierSku} className={editorSelectItem}>Mã đã gắn #{supplierSku}</SelectItem>}
                        {catalog.data?.map(item => <SelectItem key={item.sku} value={item.sku} textValue={item.name} className={editorSelectItem}>
                          <span className="block min-w-0 whitespace-normal break-words">
                            <span className="block">{item.name}</span>
                            <span className="block font-normal text-muted-foreground">{formatVnd(item.priceVnd)} · Còn {item.stock}{item.minQuantity ? ` · Tối thiểu ${item.minQuantity}` : ''} · #{item.sku}</span>
                          </span>
                        </SelectItem>)}
                      </SelectContent>
                    </Select>
                    {catalog.isError && <Button type="button" size="toolbar" variant="toolbarSecondary" onClick={() => catalog.refetch()}>Tải lại danh sách sản phẩm</Button>}
                    {catalog.data?.length === 0 && <span className={hint}>{hasVariants ? 'Sản phẩm này chưa có gói giao tự động tính bằng VND.' : 'Shop nguồn chưa trả sản phẩm nào cho kết nối này.'}</span>}
                    {selectedSupplierProduct?.minQuantity && <span className={hint}>Shop nguồn yêu cầu mua ít nhất {selectedSupplierProduct.minQuantity} món mỗi đơn.</span>}
                  </div> : <Field label="Mã hàng bên nguồn" name="supplierSku" maxLength={150} required value={supplierSku}
                    onChange={e => setSupplierSku(e.target.value)} />}
                  <Field key={activationOnly ? `catalog:${supplierId}:${supplierSku}` : 'generic'} label="Hạn còn lại tối thiểu (phút)"
                    name="supplierMinMinutes" type="number" min="0" max={activationOnly ? '0' : '5256000'} required
                    defaultValue={activationOnly
                      ? (String(product?.supplierId) === supplierId && product?.supplierSku === supplierSku ? 0 : '')
                      : (product?.stockMode === 'SUPPLIER_API' ? product.supplierMinMinutes : 60)}
                    note={activationOnly ? 'Nhập 0 nếu shop xác nhận hàng tính hạn từ lúc kích hoạt.' : 'Dùng 0 cho hàng tính hạn từ lúc kích hoạt hoặc không hết hạn.'} />
                  <Field label="Giá vốn tối đa mỗi món (₫)" name="supplierMaxCost" type="number" min="1" max="1000000000" required
                    defaultValue={product?.supplierMaxCostVnd ?? ''}
                    note={selectedSupplierProduct ? `Giá nguồn hiện tại ${formatVnd(BigInt(selectedSupplierProduct.priceVnd))} · Còn ${selectedSupplierProduct.stock}` : undefined} />
                </div>
                {suppliers.isError && <Button type="button" size="toolbar" variant="toolbarSecondary" onClick={() => suppliers.refetch()}>Tải lại shop nguồn</Button>}
                {suppliers.data?.length === 0 && <p className={hint}>Thêm kết nối trong Bán hàng → Nguồn hàng API trước khi lưu.</p>}
              </>}
              <Toggle label="Yêu cầu khách nhập thông tin" note="Khách gửi một câu trả lời cho các mục bên dưới. Bot chờ đủ tiền và câu trả lời trước khi giao." checked={needsInfo} onChange={setNeedsInfo} />
              {needsInfo && <Textarea className="min-w-0 text-xs md:text-xs" name="prompt" aria-label="Các bước nhập thông tin" required maxLength={2000} placeholder="Ví dụ: Nhập email nhận hàng" defaultValue={s.deliveryPrompt} />}
              {stock === 'ACCOUNT_POOL' && <Toggle label="Đặt hàng trước" note="Lưu số lượng khách muốn mua. Khi đủ hàng, bot mời khách xác nhận giá và thanh toán." checked={flags.preorder} onChange={flag('preorder')} />}
              <div className={grid}><Field label="Mã bảo hành" name="warranty" defaultValue={product ? product.warrantyCode ?? '' : 'BH2D'} />
                <Field label="Thời hạn bảo hành (giờ)" type="number" min="0" name="hours" defaultValue={product?.warrantyHours ?? 48} /></div>
            </Section>
            <Section title="Cài đặt">
              <Toggle label="Hiển thị sản phẩm" checked={flags.active} onChange={flag('active')} />
              <Toggle label="Đăng bán trên Chợ" note="Cho phép admin khác đồng bộ sản phẩm để bán lại." checked={flags.market} onChange={flag('market')} />
              <Toggle label="Cho phép mua qua API" note="Cho phép đối tác mua sản phẩm qua Partner API." checked={flags.partner} onChange={flag('partner')} />
            </Section>
          </div>
        </div>
        {groups.isError && <Button size="toolbar" variant="toolbarSecondary" type="button" onClick={() => groups.refetch()}>Tải lại nhóm giá để lưu sản phẩm</Button>}
      </fieldset>
    </form>
  </Modal>;
}
