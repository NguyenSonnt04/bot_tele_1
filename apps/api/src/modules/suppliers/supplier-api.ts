import { ConflictException, Injectable } from '@nestjs/common';
import { RoboticVn } from './roboticvn';
import { DUPLICATE_SUPPLIER_ITEMS } from './supplier-credentials';
import { money, object, quantity } from './supplier-values';
import { CryptoService } from '../../common/crypto/crypto.service';
import type { SupplierApiFormat } from '@prisma/client';
import { normalizePublicSupplierEndpoint, requestPublicSupplier, SupplierHttpError } from './public-supplier-http';

type Endpoint = { endpoint: string; apiFormat?: SupplierApiFormat };
type Credentials = Endpoint & { apiKeyEncrypted: string };
type Connection = Credentials & { isActive: boolean; walletId: string };
type Stock = { sku: string; minMinutes: number; maxCostVnd: bigint };

export class SupplierLookupReview extends ConflictException {
  constructor() {
    super('Chưa xác minh được đơn nguồn. Cần đối soát tại shop nguồn, không gửi lại lệnh mua.');
  }
}

export const NASTELE_ENDPOINT = 'https://nastele.online/api/partner';

export const ROBOTICVN_ENDPOINT = 'https://api.roboticvn.com/api/v2';
export const CLONZEN_ENDPOINT = 'https://api.clonzen.tech/api/v1';

function partnerEndpoint() {
  return process.env.PARTNER_API_ENDPOINT?.trim().replace(/\/+$/, '') || null;
}

export function supplierFormat({ endpoint, apiFormat }: Endpoint): SupplierApiFormat {
  if (endpoint === ROBOTICVN_ENDPOINT) return 'ROBOTICVN';
  if (endpoint === NASTELE_ENDPOINT) return 'NASTELE';
  if (endpoint === CLONZEN_ENDPOINT) return 'CLONZEN';
  if (partnerEndpoint() && endpoint === partnerEndpoint()) return 'PARTNER';
  return apiFormat ?? 'GENERIC';
}

export function isNastele(connection: Endpoint) {
  return supplierFormat(connection) === 'NASTELE';
}

export function requiresOrderLookup(connection: Endpoint) {
  return isNastele(connection) || supplierFormat(connection) === 'ROBOTICVN';
}

export function nasteleProductId(sku: string) {
  const id = Number(sku);
  if (!/^[1-9]\d*$/.test(sku) || !Number.isSafeInteger(id)) throw new ConflictException('Mã sản phẩm Nastele phải là số nguyên dương.');
  return id;
}

export function supplierHasEnoughTime(expiresAt: Date | null, minMinutes: number) {
  return expiresAt ? expiresAt.getTime() > Date.now() + minMinutes * 60_000 : minMinutes === 0;
}

// Nastele does not always return order metadata. Reject contradictions when
// present, even if the transport envelope reports a successful request.
function nasteleMismatch(row: Record<string, unknown>, productId: number, count: number) {
  const status = typeof row.status === 'string' ? row.status.trim().toUpperCase() : '';
  return (row.productId !== undefined && row.productId !== productId) ||
    (row.quantity !== undefined && row.quantity !== count) || (row.qty !== undefined && row.qty !== count) ||
    (row.currency !== undefined && row.currency !== 'VND') || row.success === false ||
    ['FAILED', 'FAIL', 'ERROR', 'CANCELLED', 'CANCELED', 'REJECTED', 'REFUNDED', 'UNPAID', 'PENDING', 'PROCESSING'].includes(status);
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
    const defaults: Record<string, string> = { Nastele: NASTELE_ENDPOINT, Clonzen: CLONZEN_ENDPOINT, RoboticVN: ROBOTICVN_ENDPOINT };
    const partner = process.env.PARTNER_API_ENDPOINT?.trim();
    if (partner) {
      try {
        const url = new URL(partner);
        if ((url.protocol === 'https:' || (url.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(url.hostname)))
          && !url.username && !url.password && !url.search && !url.hash) {
          defaults['BotDesk Partner'] = url.href.replace(/\/+$/, '');
        }
      } catch { /* Ignore an invalid optional endpoint. */ }
    }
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

  private async configuredRequest(url: string, headers: Record<string, string>, content?: string): Promise<unknown> {
    const res = await fetch(url, {
      method: content ? 'POST' : 'GET',
      headers,
      body: content,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new SupplierHttpError(res.status);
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
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  private async request(connection: Credentials, path: string, body?: object): Promise<Record<string, unknown>> {
    const format = supplierFormat(connection);
    try {
      const key = this.crypto.decrypt(connection.apiKeyEncrypted);
      const headers: Record<string, string> = {
        ...(format === 'GENERIC' || format === 'PARTNER' ? { Authorization: 'Bearer ' + key } : { 'X-Api-Key': key }),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      };
      const content = body ? JSON.stringify(body) : undefined;
      const response = object(Object.values(this.endpoints()).includes(connection.endpoint)
        ? await this.configuredRequest(connection.endpoint + path, headers, content)
        : await requestPublicSupplier(new URL(normalizePublicSupplierEndpoint(connection.endpoint) + path), headers, content));
      if (format === 'GENERIC' || format === 'PARTNER' || format === 'ROBOTICVN') return response;
      if (response.success !== true) throw new Error('Supplier rejected request');
      if (path === '/products' && Array.isArray(response.data)) return { products: response.data };
      return object(response.data);
    } catch (error) {
      if (error instanceof SupplierHttpError) {
        if (error.status === 401) throw new ConflictException('Shop nguồn từ chối API key. Kiểm tra lại shop và API key.');
        if (error.status === 403) throw new ConflictException('Shop nguồn từ chối truy cập. Kiểm tra quyền đại lý và IP được phép.');
        if (error.status === 429) throw new ConflictException('Shop nguồn giới hạn số lần gọi API. Vui lòng thử lại sau.');
        if ([404, 405, 501].includes(error.status) &&
            (path.startsWith('/orders/by-key/') || (format === 'CLONZEN' && path.startsWith('/orders/')))) {
          throw new SupplierLookupReview();
        }
        if (error.status === 404) throw new ConflictException('Không tìm thấy dữ liệu yêu cầu tại shop nguồn.');
      }
      throw new ConflictException('Không nhận được phản hồi hợp lệ từ shop nguồn.');
    }
  }

  robotic(connection: Credentials) {
    if (supplierFormat(connection) !== 'ROBOTICVN') throw new ConflictException('Kết nối không dùng API RoboticVN.');
    return new RoboticVn((path, body) => this.request(connection, path, body));
  }

  private async products(connection: Connection) {
    const format = supplierFormat(connection);
    if (format === 'GENERIC') throw new ConflictException('Kết nối này chưa hỗ trợ danh sách sản phẩm.');
    const { products } = await this.request(connection, '/products');
    if (!Array.isArray(products)) throw new ConflictException('Shop nguồn không trả danh sách sản phẩm hợp lệ.');
    return products.map(raw => {
      const row = object(raw);
      const { id, name, price, stock } = row;
      const sku = format === 'NASTELE' ? String(quantity(id, 1)) : id;
      if (typeof sku !== 'string' || !sku || sku !== sku.trim() || sku.length > 150 || typeof name !== 'string') {
        throw new ConflictException('Shop nguồn trả thông tin sản phẩm không hợp lệ.');
      }
      return { sku, name, priceVnd: money(price), stock: quantity(stock),
        minQuantity: format === 'CLONZEN' || format === 'PARTNER' ? quantity(row.min_quantity ?? 1, 1) : 1,
        tiers: row.pricing_tiers };
    });
  }

  async catalog(connection: Connection, productId?: string) {
    if (supplierFormat(connection) === 'ROBOTICVN') {
      const api = this.robotic(connection);
      return productId === undefined ? api.products() : api.variants(productId);
    }
    return (await this.products(connection)).map(({ sku, name, priceVnd, stock, minQuantity }) => ({
      sku, name, priceVnd, stock, ...(minQuantity > 1 ? { minQuantity } : {}),
    }));
  }

  async wallet(connection: Credentials) {
    if (supplierFormat(connection) === 'ROBOTICVN') return this.robotic(connection).wallet();
    const data = await this.request(connection, '/balance');
    const format = supplierFormat(connection);
    if (format !== 'GENERIC' && format !== 'PARTNER') {
      if (data.currency !== 'VND') throw new ConflictException('Ví shop nguồn phải dùng VND.');
      return { id: format.toLowerCase(), balanceVnd: money(data.balance) };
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
    if (supplierFormat(connection) === 'ROBOTICVN') {
      if (stock.minMinutes !== 0) throw new ConflictException('RoboticVN không cung cấp hạn dùng từng món.');
      return this.robotic(connection).availability(stock.sku, stock.maxCostVnd, limit, () => this.balance(connection));
    }
    if (supplierFormat(connection) !== 'GENERIC') return this.catalogAvailability(connection, stock, limit);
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

  private async catalogAvailability(connection: Connection, stock: Stock, limit: number) {
    if (stock.minMinutes !== 0) throw new ConflictException('Shop nguồn không cung cấp hạn dùng từng món.');
    const [balance, product] = await Promise.all([
      this.balance(connection), this.productPricing(connection, stock.sku),
    ]);
    for (let qty = Math.min(product.stock, limit); qty >= product.minQuantity; qty--) {
      const cost = product.tiers.find(tier => qty >= tier.minQuantity)?.unitPrice ?? product.priceVnd;
      if (cost <= stock.maxCostVnd && cost * BigInt(qty) <= balance) return qty;
    }
    return 0;
  }

  private async productPricing(connection: Connection, sku: string) {
    if (isNastele(connection)) {
      const id = nasteleProductId(sku);
      const data = await this.request(connection, '/products/' + id);
      if (data.id !== id) throw new ConflictException('Nastele trả mã hàng không hợp lệ.');
      return { stock: quantity(data.stock), minQuantity: 1, priceVnd: money(data.price),
        tiers: this.priceTiers(data.wholesale_tiers, true) };
    }
    const product = (await this.products(connection)).find(item => item.sku === sku);
    if (!product) throw new ConflictException('Không tìm thấy mã hàng bên nguồn.');
    return { ...product, tiers: this.priceTiers(product.tiers, false) };
  }

  private priceTiers(value: unknown, nastele: boolean) {
    if (value == null) return [];
    if (!Array.isArray(value)) throw new ConflictException('Shop nguồn trả bậc giá sỉ không hợp lệ.');
    return value.map(raw => {
      const tier = object(raw);
      return { minQuantity: quantity(nastele ? tier.minQuantity : tier.quantity, 1),
        unitPrice: money(nastele ? tier.unitPrice : tier.price) };
    }).sort((a, b) => b.minQuantity - a.minQuantity);
  }

  async buy(connection: Connection, input: Stock & { quantity: number; requestKey: string; orderCode: string; upstreamOrderId?: string | null }, retry = false) {
    if (supplierFormat(connection) !== 'GENERIC' && supplierFormat(connection) !== 'PARTNER' && input.minMinutes !== 0) {
      throw new ConflictException('Shop nguồn không cung cấp hạn dùng từng món.');
    }
    if (supplierFormat(connection) === 'ROBOTICVN') {
      if (!input.upstreamOrderId) throw new ConflictException('Thiếu mã đơn RoboticVN. Kiểm tra lịch sử mua hàng.');
      const result = await this.robotic(connection).delivery(input.upstreamOrderId, input.sku, input.quantity);
      return this.receipt(result, input);
    }
    if (supplierFormat(connection) === 'CLONZEN') {
      const result = await this.clonzenOrder(connection, input, retry);
      if (result.request_id !== input.requestKey || result.product_id !== input.sku || result.quantity !== input.quantity) {
        throw new ConflictException('Thông tin đơn từ shop nguồn không khớp với yêu cầu mua.');
      }
      if (result.status === 'PROCESSING') throw new ConflictException('Shop nguồn đang xử lý đơn. Cần tra cứu lại.');
      if (result.status === 'FAILED') {
        return { ...this.receipt({ orderId: result.order_id, costVnd: 0, items: [] }, input),
          issue: 'Shop nguồn báo đơn thất bại và đã hoàn tiền. Kiểm tra ví trước khi xử lý.' };
      }
      if (result.status !== 'COMPLETED') throw new ConflictException('Trạng thái đơn bên nguồn không hợp lệ.');
      const items = Array.isArray(result.items) ? result.items.map(content => ({ content })) : [];
      return this.receipt({ orderId: result.order_id, costVnd: result.amount, items }, input);
    }
    if (isNastele(connection)) {
      if (retry) throw new SupplierLookupReview();
      const productId = nasteleProductId(input.sku);
      const result = await this.request(connection, '/orders', { productId, qty: input.quantity });
      if (typeof result.orderId !== 'number' || !Number.isSafeInteger(result.orderId) || result.orderId < 1) {
        throw new ConflictException('Nastele trả mã đơn không hợp lệ.');
      }
      let mismatch = nasteleMismatch(result, productId, input.quantity);
      const items: { content: unknown }[] = [];
      if (Array.isArray(result.items)) {
        for (const row of result.items) {
          if (!row || !Array.isArray(row.accounts) || nasteleMismatch(row, productId, row.accounts.length)) {
            mismatch = true;
            break;
          }
          for (const content of row.accounts) items.push({ content });
        }
      }
      return this.receipt({ orderId: String(result.orderId), costVnd: result.totalAmount, items }, input, mismatch);
    }
    // requestedAt was stored before the first POST. Once set, recovery must
    // only read. A timeout, 404 or an old adapter cannot prove no debit occurred.
    if (retry && (!/^[\w.:-]{1,150}$/.test(input.requestKey) || /^\.{1,2}$/.test(input.requestKey))) {
      throw new SupplierLookupReview();
    }
    const result = retry ? await this.request(connection, '/orders/by-key/' + encodeURIComponent(input.requestKey))
      : await this.request(connection, '/orders', {
      sku: input.sku,
      quantity: input.quantity,
      idempotencyKey: input.requestKey,
      customerReference: input.orderCode,
      walletId: connection.walletId,
      maxTotalCostVnd: (input.maxCostVnd * BigInt(input.quantity)).toString(),
      minRemainingMinutes: input.minMinutes,
    });
    if (retry && (result.idempotencyKey !== input.requestKey || result.sku !== input.sku ||
        result.quantity !== input.quantity || result.status !== 'COMPLETED')) {
      throw new SupplierLookupReview();
    }
    // Existing adapters need not echo these fields on the initial POST.
    const mismatch = (result.success !== undefined && result.success !== true) ||
      (result.currency !== undefined && result.currency !== 'VND') ||
      (result.status !== undefined &&
        (typeof result.status !== 'string' || !['COMPLETED', 'DELIVERED', 'SUCCESS', 'SUCCEEDED', 'FULFILLED'].includes(result.status.toUpperCase()))) ||
      (result.sku !== undefined && result.sku !== input.sku) ||
      (result.quantity !== undefined && result.quantity !== input.quantity) ||
      (result.idempotencyKey !== undefined && result.idempotencyKey !== input.requestKey) ||
      (result.customerReference !== undefined && result.customerReference !== input.orderCode) ||
      (result.walletId !== undefined && result.walletId !== connection.walletId) ||
      (Array.isArray(result.items) && result.items.some(row => row?.sku !== undefined && row.sku !== input.sku));
    return this.receipt(result, input, mismatch);
  }

  private async clonzenOrder(connection: Connection, input: { sku: string; quantity: number; requestKey: string }, retry: boolean) {
    if (!/^[\w.:-]{1,100}$/.test(input.requestKey) || /^\.{1,2}$/.test(input.requestKey)) {
      throw new ConflictException('Mã yêu cầu mua không hợp lệ.');
    }
    if (retry) return this.request(connection, '/orders/' + encodeURIComponent(input.requestKey));
    return this.request(connection, '/orders', { product_id: input.sku, quantity: input.quantity, request_id: input.requestKey });
  }

  private receipt(result: Record<string, unknown>, input: Stock & { quantity: number }, mismatch = false) {
    if (typeof result.orderId !== 'string' || !/^[\w.:-]{1,150}$/.test(result.orderId)) {
      throw new ConflictException('Phản hồi của shop nguồn thiếu mã đơn hợp lệ.');
    }
    const costVnd = money(result.costVnd);
    if (mismatch) return {
      upstreamOrderId: result.orderId, costVnd, items: [], expiresAt: null, canSaveItems: false,
      issue: 'Phản hồi của shop nguồn không khớp đơn đã đặt hoặc chưa xác nhận thành công. Cần đối soát.',
    };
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
      if (new Set(items.map(item => item.trim())).size !== items.length) issue = DUPLICATE_SUPPLIER_ITEMS;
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
