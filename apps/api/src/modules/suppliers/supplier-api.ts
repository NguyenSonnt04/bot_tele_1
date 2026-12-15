import { ConflictException, Injectable } from '@nestjs/common';
import { CryptoService } from '../../common/crypto/crypto.service';
import { normalizePublicSupplierEndpoint, requestPublicSupplier } from './public-supplier-http';

type Connection = { endpoint: string; apiKeyEncrypted: string; isActive: boolean; walletId: string };
type Stock = { sku: string; minMinutes: number; maxCostVnd: bigint };

export const NASTELE_ENDPOINT = 'https://nastele.online/api/partner';

export function isNastele(endpoint: string) {
  return endpoint === NASTELE_ENDPOINT;
}

export function nasteleProductId(sku: string) {
  const id = Number(sku);
  if (!/^[1-9]\d*$/.test(sku) || !Number.isSafeInteger(id)) throw new ConflictException('Mã sản phẩm Nastele phải là số nguyên dương.');
  return id;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConflictException('Shop nguồn trả dữ liệu không hợp lệ.');
  return value as Record<string, unknown>;
}

export function supplierHasEnoughTime(expiresAt: Date | null, minMinutes: number) {
  return expiresAt ? expiresAt.getTime() > Date.now() + minMinutes * 60_000 : minMinutes === 0;
}

function money(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^\d{1,18}$/.test(value)) return BigInt(value);
  throw new ConflictException('Shop nguồn trả số tiền không hợp lệ.');
}

function date(value: unknown) {
  if (value == null) return null;
  const parts = typeof value === 'string' && /^(\d{4})-(\d\d)-(\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!parts || typeof value !== 'string') {
    throw new ConflictException('Shop nguồn trả ngày hết hạn không hợp lệ.');
  }
  const [, year, month, day] = parts;
  const calendarDay = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const parsed = new Date(value);
  if (calendarDay.getUTCMonth() !== Number(month) - 1 || calendarDay.getUTCDate() !== Number(day) || !Number.isFinite(parsed.getTime())) {
    throw new ConflictException('Shop nguồn trả ngày hết hạn không hợp lệ.');
  }
  return parsed;
}

@Injectable()
export class SupplierApi {
  constructor(private readonly crypto: CryptoService) {}

  endpoints(): Record<string, string> {
    const defaults = { Nastele: NASTELE_ENDPOINT };
    try {
      const entries: unknown = JSON.parse(process.env.SUPPLIER_API_ENDPOINTS ?? '{}');
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return defaults;
      return { ...Object.fromEntries(Object.entries(entries).flatMap(([name, value]) => {
        if (typeof value !== 'string' || !URL.canParse(value)) return [];
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return [];
        return [[name, url.href.replace(/\/+$/, '')]];
      })), ...defaults };
    } catch {
      return defaults;
    }
  }

  private async request(connection: Pick<Connection, 'endpoint' | 'apiKeyEncrypted'>, path: string, body?: object, catalog = false): Promise<Record<string, unknown>> {
    try {
      const key = this.crypto.decrypt(connection.apiKeyEncrypted);
      const headers: Record<string, string> = {
        ...(isNastele(connection.endpoint) ? { 'X-API-Key': key } : { Authorization: 'Bearer ' + key }),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      };
      const content = body ? JSON.stringify(body) : undefined;
      if (!Object.values(this.endpoints()).includes(connection.endpoint)) {
        const endpoint = normalizePublicSupplierEndpoint(connection.endpoint);
        return object(await requestPublicSupplier(new URL(endpoint + path), headers, content));
      }
      const res = await fetch(connection.endpoint + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: content,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error('Supplier HTTP error');
      }
      const reader = res.body?.getReader();
      if (!reader) throw new Error('Missing response body');
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 256_000) {
          await reader.cancel();
          throw new Error('Response too large');
        }
        chunks.push(value);
      }
      const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const response = object(data);
      if (!isNastele(connection.endpoint)) return response;
      if (response.success === true) {
        if (catalog && Array.isArray(response.data)) return { products: response.data };
        return object(response.data);
      }
    } catch {
      throw new ConflictException('Không nhận được phản hồi hợp lệ từ shop nguồn.');
    }
    throw new ConflictException('Không nhận được phản hồi hợp lệ từ shop nguồn.');
  }

  async catalog(connection: Connection) {
    if (!isNastele(connection.endpoint)) throw new ConflictException('Kết nối này chưa hỗ trợ danh sách sản phẩm.');
    const { products } = await this.request(connection, '/products', undefined, true);
    if (!Array.isArray(products)) throw new ConflictException('Nastele không trả danh sách sản phẩm hợp lệ.');
    return products.map(raw => {
      const { id, name, price, stock } = object(raw);
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || typeof name !== 'string'
        || typeof stock !== 'number' || !Number.isSafeInteger(stock) || stock < 0) {
        throw new ConflictException('Nastele trả thông tin sản phẩm không hợp lệ.');
      }
      return { sku: String(id), name, priceVnd: money(price), stock };
    });
  }

  async wallet(connection: Pick<Connection, 'endpoint' | 'apiKeyEncrypted'>) {
    const data = await this.request(connection, '/balance');
    if (isNastele(connection.endpoint)) {
      if (data.currency !== 'VND') throw new ConflictException('Ví Nastele phải dùng VND.');
      return { id: 'nastele', balanceVnd: money(data.balance) };
    }
    if (typeof data.walletId !== 'string' || !data.walletId.trim() || data.walletId.length > 150) {
      throw new ConflictException('Shop nguồn chưa cung cấp mã ví hợp lệ.');
    }
    return { id: data.walletId, balanceVnd: money(data.balanceVnd) };
  }

  async balance(connection: Connection) {
    const wallet = await this.wallet(connection);
    if (wallet.id !== connection.walletId) throw new ConflictException('API key đang trỏ tới ví khác.');
    return wallet.balanceVnd;
  }

  async availability(connection: Connection, stock: Stock, limit: number) {
    if (!connection.isActive) throw new ConflictException('Shop nguồn đang tạm ngừng bán.');
    if (isNastele(connection.endpoint)) return this.nasteleAvailability(connection, stock, limit);
    const [balance, data] = await Promise.all([
      this.balance(connection),
      this.request(connection, '/stock?' + new URLSearchParams({ sku: stock.sku })),
    ]);
    const price = money(data.unitCostVnd);
    if (price > stock.maxCostVnd) throw new ConflictException('Mặt hàng nguồn đang tạm ngừng bán.');
    const expiresAt = date(data.earliestExpiresAt);
    if (expiresAt && !supplierHasEnoughTime(expiresAt, stock.minMinutes)) {
      throw new ConflictException('Hàng bên nguồn không còn đủ hạn sử dụng.');
    }
    if (typeof data.available !== 'number' || !Number.isSafeInteger(data.available) || data.available < 0) {
      throw new ConflictException('Shop nguồn trả số lượng tồn không hợp lệ.');
    }
    const available = Math.min(limit, data.available);
    if (price === 0n || balance >= price * BigInt(available)) return available;
    return Number(balance / price);
  }

  private async nasteleAvailability(connection: Connection, stock: Stock, limit: number) {
    if (stock.minMinutes !== 0) throw new ConflictException('Nastele không cung cấp hạn dùng từng món.');
    const productId = nasteleProductId(stock.sku);
    const [balance, data] = await Promise.all([
      this.balance(connection), this.request(connection, '/products/' + productId),
    ]);
    if (data.id !== productId || typeof data.stock !== 'number' || !Number.isSafeInteger(data.stock) || data.stock < 0) {
      throw new ConflictException('Nastele trả mã hàng hoặc số lượng tồn không hợp lệ.');
    }
    const basePrice = money(data.price);
    const tiers = (Array.isArray(data.wholesale_tiers) ? data.wholesale_tiers : []).map(raw => {
      const tier = object(raw);
      if (typeof tier.minQuantity !== 'number' || !Number.isSafeInteger(tier.minQuantity) || tier.minQuantity < 1) {
        throw new ConflictException('Nastele trả bậc giá sỉ không hợp lệ.');
      }
      return { minQuantity: tier.minQuantity, unitPrice: money(tier.unitPrice) };
    }).sort((a, b) => b.minQuantity - a.minQuantity);
    for (let qty = Math.min(data.stock, limit); qty > 0; qty--) {
      const cost = tiers.find(tier => qty >= tier.minQuantity)?.unitPrice ?? basePrice;
      if (cost <= stock.maxCostVnd && cost * BigInt(qty) <= balance) return qty;
    }
    return 0;
  }

  async buy(connection: Connection, input: Stock & { quantity: number; requestKey: string; orderCode: string }) {
    if (isNastele(connection.endpoint)) {
      if (input.minMinutes !== 0) throw new ConflictException('Nastele không cung cấp hạn dùng từng món.');
      const result = await this.request(connection, '/orders', { productId: nasteleProductId(input.sku), qty: input.quantity });
      if (typeof result.orderId !== 'number' || !Number.isSafeInteger(result.orderId) || result.orderId < 1) {
        throw new ConflictException('Nastele trả mã đơn không hợp lệ.');
      }
      const items = Array.isArray(result.items) ? result.items.flatMap(raw => {
        const row = object(raw);
        return Array.isArray(row.accounts) ? row.accounts.map(content => ({ content })) : [];
      }) : [];
      return this.receipt({ orderId: String(result.orderId), costVnd: result.totalAmount, items }, input);
    }
    const result = await this.request(connection, '/orders', {
      sku: input.sku,
      quantity: input.quantity,
      idempotencyKey: input.requestKey,
      customerReference: input.orderCode,
      walletId: connection.walletId,
      maxTotalCostVnd: (input.maxCostVnd * BigInt(input.quantity)).toString(),
      minRemainingMinutes: input.minMinutes,
    });
    return this.receipt(result, input);
  }

  private receipt(result: Record<string, unknown>, input: Stock & { quantity: number }) {
    if (typeof result.orderId !== 'string' || !/^[\w.:-]{1,150}$/.test(result.orderId)) {
      throw new ConflictException('Phản hồi của shop nguồn thiếu mã đơn hợp lệ.');
    }
    const costVnd = money(result.costVnd);
    const expires: Date[] = [];
    let hasExpiry = true;
    let items: string[] = [];
    let issue: string | null = null;
    try {
      if (!Array.isArray(result.items) || result.items.length !== input.quantity) throw new Error('Wrong quantity');
      items = result.items.map(item => {
        if (typeof item?.content !== 'string' || !item.content.trim() || item.content.length > 8000) {
          throw new Error('Invalid item');
        }
        const expiry = date(item.expiresAt);
        if (expiry) expires.push(expiry);
        else hasExpiry = false;
        return item.content;
      });
      if (new Set(items.map(item => item.trim())).size !== items.length) throw new Error('Duplicate items');
    } catch {
      issue = 'Shop nguồn đã trả mã đơn nhưng hàng giao thiếu, trùng hoặc có dữ liệu không hợp lệ.';
    }
    const itemsValid = !issue;
    const expiresAt = expires.length ? new Date(Math.min(...expires.map(expiry => expiry.getTime()))) : null;
    const expiryInvalid = itemsValid && ((!hasExpiry && input.minMinutes > 0) || !supplierHasEnoughTime(expiresAt, input.minMinutes));
    const overCost = costVnd > input.maxCostVnd * BigInt(input.quantity);
    if (expiryInvalid) {
      issue = 'Hàng bên nguồn thiếu thông tin hạn hoặc không còn đủ hạn sử dụng.';
    } else if (itemsValid && overCost) {
      issue = 'Giá vốn thực tế vượt mức đã cấu hình.';
    }
    return {
      upstreamOrderId: result.orderId,
      items,
      costVnd,
      expiresAt,
      issue,
      canSaveItems: itemsValid && !expiryInvalid,
    };
  }
}
