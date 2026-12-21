import { ConflictException } from '@nestjs/common';
import { money, object, quantity } from './supplier-values';

type Request = (path: string, body?: object) => Promise<Record<string, unknown>>;

function resourceId(value: unknown) {
  if (typeof value !== 'string' || !/^[\w-][\w.-]{0,149}$/.test(value)) {
    throw new ConflictException('Mã tài nguyên RoboticVN không hợp lệ.');
  }
  return value;
}

export function roboticSku(sku: string) {
  const parts = sku.split(':');
  if (parts.length !== 2 || sku.length > 150) throw new ConflictException('Chọn sản phẩm và gói RoboticVN.');
  return { productId: resourceId(parts[0]), variantId: resourceId(parts[1]) };
}

function title(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new ConflictException('RoboticVN trả tên sản phẩm không hợp lệ.');
  return value;
}

export class RoboticVn {
  constructor(private readonly request: Request) {}

  async wallet() {
    const totals = object((await this.request('/wallet/balance')).data);
    // An empty wallet or a wallet funded only in USD has no spendable VND.
    if (!('vnd' in totals) && Object.keys(totals).some(key => key !== 'usd')) {
      throw new ConflictException('Không đọc được số dư VND của RoboticVN.');
    }
    return { id: 'roboticvn', balanceVnd: 'vnd' in totals ? money(totals.vnd) : 0n };
  }

  async products() {
    const products = new Map<string, string>();
    for (let offset = 0; offset < 10000;) {
      const { data, meta } = await this.request('/products?limit=100&offset=' + offset);
      const page = object(meta);
      if (!Array.isArray(data) || page.offset !== offset || data.length > 100 || page.limit !== 100) {
        throw new ConflictException('Danh sách sản phẩm RoboticVN không hợp lệ.');
      }
      for (const raw of data) {
        const product = object(raw);
        products.set(resourceId(product.id), title(product.title));
      }
      offset += data.length;
      if (!data.length || offset >= quantity(page.count)) return Array.from(products, ([id, name]) => ({ id, name }));
    }
    throw new ConflictException('Danh sách sản phẩm RoboticVN quá lớn.');
  }

  async variants(productId: string) {
    const product = object((await this.request('/products/' + resourceId(productId))).data);
    if (product.id !== productId || !Array.isArray(product.variants)) {
      throw new ConflictException('Không đọc được các gói sản phẩm RoboticVN.');
    }
    return product.variants.flatMap(raw => {
      const variant = object(raw);
      if (variant.manual_upgrade !== false) return [];
      const price = object(variant.prices).vnd;
      if (price == null) return [];
      const sku = productId + ':' + resourceId(variant.id);
      roboticSku(sku);
      return [{ sku, name: title(variant.title), priceVnd: money(price),
        stock: variant.in_stock === true ? quantity(variant.available_quantity) : 0 }];
    });
  }

  async availability(sku: string, maxCostVnd: bigint, limit: number, balance: () => Promise<bigint>) {
    const { productId, variantId } = roboticSku(sku);
    const [variants, funds] = await Promise.all([this.variants(productId), balance()]);
    const variant = variants.find(item => item.sku === sku);
    if (!variant?.stock) return 0;
    let count = Math.min(limit, variant.stock);
    // A smaller quote can still be valid when the requested maximum exceeds stock or funds.
    for (let attempt = 0; count > 0 && attempt < 2; attempt++) {
      const quote = object((await this.request('/products/' + productId + '/quote', {
        variant_id: variantId, quantity: count, currency_code: 'vnd',
      })).data);
      if (quote.product_id !== productId || quote.variant_id !== variantId || quote.quantity !== count
        || quote.currency_code !== 'vnd' || quote.realtime !== true) {
        throw new ConflictException('Báo giá RoboticVN không khớp với sản phẩm.');
      }
      const price = money(quote.unit_price);
      const total = money(quote.total);
      const available = quote.available_quantity === null ? count : quantity(quote.available_quantity);
      if (price > maxCostVnd || total > maxCostVnd * BigInt(count)) return 0;
      if (quote.can_purchase === true && available >= count && total <= funds) return count;
      const smaller = Math.min(count, available, price > 0n ? Number(funds / price) : count);
      if (smaller >= count) break;
      count = smaller;
    }
    return 0;
  }

  async placeOrder(sku: string, count: number) {
    const { variantId } = roboticSku(sku);
    const checkout = object((await this.request('/orders', {
      items: [{ variant_id: variantId, quantity: count }], currency_code: 'vnd', payment_method: 'wallet',
    })).data);
    return resourceId(checkout.order_id);
  }

  async delivery(orderId: string, sku: string, count: number) {
    const { productId, variantId } = roboticSku(sku);
    const path = '/orders/' + resourceId(orderId);
    const order = object((await this.request(path)).data);
    const item = Array.isArray(order.items) && order.items.length === 1 ? object(order.items[0]) : null;
    if (order.id !== orderId || order.currency_code !== 'vnd' || !item || item.variant_id !== variantId
      || (item.product_id != null && item.product_id !== productId) || item.quantity !== count || order.upgrade_status != null) {
      throw new ConflictException('Chi tiết đơn RoboticVN không khớp. Cần đối soát với shop nguồn.');
    }
    if (['canceled', 'cancelled', 'refunded', 'failed'].includes(String(order.status).toLowerCase())
      || !['paid', 'captured', 'completed', 'succeeded'].includes(String(order.payment_status).toLowerCase())) {
      throw new ConflictException('RoboticVN chưa xác nhận thanh toán thành công.');
    }
    const costVnd = money(order.total).toString();
    const delivery = await this.request(path + '/delivery');
    // Both names represent the same delivery. Never concatenate them.
    const rows = delivery.delivered_accounts ?? delivery.deliveredAccount;
    if (!Array.isArray(rows) || rows.length !== count) throw new ConflictException('RoboticVN chưa giao đủ hàng. Thử lấy lại theo mã đơn.');
    const items = rows.map(raw => {
      const row = object(raw);
      if (row.item_id != null && row.item_id !== item.id) throw new ConflictException('Hàng RoboticVN không khớp với chi tiết đơn.');
      const fields = [row.account, row.password, row.additional_info];
      if (fields.some(value => value != null && typeof value !== 'string')) throw new ConflictException('Dữ liệu giao hàng RoboticVN không hợp lệ.');
      const credentials = [row.account, row.password].filter(Boolean).join('|');
      return { content: [credentials, row.additional_info].filter(Boolean).join('\n') };
    });
    return { orderId, costVnd, items };
  }
}
