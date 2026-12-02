export type ProductPrice = { vnd: number; usd: number | null };
export type ProductSettings = {
  nameEn: string;
  descriptionEn: string;
  minQuantity: number;
  customUsd: boolean;
  baseUsd: number | null;
  groupPrices: { groupId: number; price: ProductPrice }[];
  flash: { start: string; end: string; price: ProductPrice } | null;
  wholesale: { quantity: number; price: ProductPrice }[];
  allowPoints: boolean;
  preorder: boolean;
  marketplace: boolean;
  partnerApi: boolean;
  deliveryPrompt: string;
  imageUrl: string;
  emoji: string;
  displaySold: number | null;
  customerNote: string;
};

export const defaultProductSettings: ProductSettings = {
  nameEn: '', descriptionEn: '', minQuantity: 1, customUsd: false, baseUsd: null,
  groupPrices: [], flash: null, wholesale: [], allowPoints: false, preorder: false,
  marketplace: false, partnerApi: false, deliveryPrompt: '', imageUrl: '', emoji: '',
  displaySold: null, customerNote: '',
};

export function readProductSettings(value: unknown): ProductSettings {
  return { ...defaultProductSettings, ...(value as Partial<ProductSettings> | null) };
}

export function validateProductSettings(s: ProductSettings, maxQuantity: number) {
  const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
  const usd = (n: number | null) => typeof n === 'number' && Number.isFinite(n) && n > 0;
  const price = (p: ProductPrice) => p && positive(p.vnd) && (!s.customUsd || usd(p.usd));
  if (!positive(s.minQuantity) || s.minQuantity > maxQuantity) return 'Số lượng tối thiểu phải từ 1 đến ' + maxQuantity + '.';
  if (s.customUsd && !usd(s.baseUsd)) return 'Hãy nhập giá gốc bằng USD.';
  if (!Array.isArray(s.groupPrices) || s.groupPrices.some(g => !g || !positive(g.groupId) || !price(g.price))) return 'Kiểm tra lại giá theo nhóm khách hàng.';
  if (s.flash && (!price(s.flash.price) || !(Date.parse(s.flash.start) < Date.parse(s.flash.end)))) return 'Kiểm tra giá và thời gian Flash sale.';
  if (!Array.isArray(s.wholesale) || s.wholesale.some(t => !t || !positive(t.quantity) || t.quantity > maxQuantity || !price(t.price)) || new Set(s.wholesale.map(t => t.quantity)).size !== s.wholesale.length) return 'Kiểm tra số lượng và đơn giá của từng mức mua sỉ.';
  if (s.displaySold !== null && (!Number.isSafeInteger(s.displaySold) || s.displaySold < 0)) return 'Số đã bán phải là số nguyên từ 0 trở lên.';
  for (const key of ['preorder','marketplace','allowPoints','customUsd','partnerApi'] as const) if (typeof s[key] !== 'boolean') return 'Tuỳ chọn sản phẩm không hợp lệ.';
  for (const key of ['nameEn','descriptionEn','deliveryPrompt','imageUrl','emoji','customerNote'] as const) if (typeof s[key] !== 'string' || s[key].length > 2000) return 'Nội dung sản phẩm không hợp lệ.';
  if (s.imageUrl && !/^https?:\/\/[^\s]+$/i.test(s.imageUrl) && !/^\/api\/category-banners\/[0-9a-f]{64}\.(jpg|png|gif|webp)$/.test(s.imageUrl)) return 'Link ảnh phải là đường dẫn HTTP hoặc HTTPS.';
  return '';
}
