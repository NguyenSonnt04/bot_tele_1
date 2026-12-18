import { readProductSettings } from './product-settings';

export interface SaleTerms {
  minQuantity: number;
  baseVnd: string;
  groupVnd?: string;
  flashVnd?: string;
  tiers: { quantity: number; vnd: string }[];
}

// Only expose the current buyer's applicable prices, never the group list.
export function saleTerms(product: { priceVnd: bigint; settingsJson: unknown }, groupId?: bigint | null, now = Date.now()): SaleTerms {
  const s = readProductSettings(product.settingsJson);
  const valid = (n: number) => Number.isSafeInteger(n) && n > 0;
  const group = groupId && s.groupPrices.find(g => String(g.groupId) === String(groupId));
  const flash = s.flash && Date.parse(s.flash.start) <= now && now < Date.parse(s.flash.end) ? s.flash : null;
  return {
    minQuantity: valid(s.minQuantity) ? s.minQuantity : 1,
    baseVnd: String(product.priceVnd),
    ...(group && valid(group.price.vnd) ? { groupVnd: String(group.price.vnd) } : {}),
    ...(flash && valid(flash.price.vnd) ? { flashVnd: String(flash.price.vnd) } : {}),
    tiers: s.wholesale.filter(t => valid(t.quantity) && valid(t.price.vnd))
      .map(t => ({ quantity: t.quantity, vnd: String(t.price.vnd) })),
  };
}

export function salePrice(terms: SaleTerms, quantity = terms.minQuantity): bigint {
  let best = BigInt(terms.baseVnd);
  for (const v of [terms.groupVnd, terms.flashVnd]) {
    if (v && BigInt(v) < best) best = BigInt(v);
  }
  for (const tier of terms.tiers) {
    if (quantity >= tier.quantity && BigInt(tier.vnd) < best) best = BigInt(tier.vnd);
  }
  return best;
}
