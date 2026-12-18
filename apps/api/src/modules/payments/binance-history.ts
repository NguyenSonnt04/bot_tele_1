import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { Order, Prisma } from '@prisma/client';
import type { BinanceCheckoutSnapshot } from './payment-settings';
import type { CryptoService } from '../../common/crypto/crypto.service';
import type { BinanceMethod } from './binance-routes';

export type BinanceCredentials = { key: string; secret: string };

export function binanceCredentials(botId: bigint, settings?: Prisma.JsonValue, crypto?: CryptoService): BinanceCredentials | null {
  const sealed = (settings as Prisma.JsonObject | null)?.binanceCredentialsEncrypted;
  if (sealed !== undefined) {
    if (!crypto || typeof sealed !== 'string') return null;
    try {
      const { owner, key, secret } = JSON.parse(crypto.decrypt(sealed));
      return owner === String(botId) && typeof key === 'string' && key && typeof secret === 'string' && secret
        ? { key, secret } : null;
    } catch {
      // Never switch to a different account when stored credentials cannot be opened.
      return null;
    }
  }
  const key = process.env['BINANCE_API_KEY_' + botId]?.trim();
  const secret = process.env['BINANCE_API_SECRET_' + botId]?.trim();
  return key && secret ? { key, secret } : null;
}

export function binanceReference(method: BinanceMethod, input: string) {
  const value = input.trim();
  if (method === 'UID') {
    if (!/^[a-zA-Z0-9_-]{4,100}$/.test(value)) throw new BadRequestException('Mã giao dịch Binance không hợp lệ.');
    return value.toUpperCase();
  }
  if (!/^(?:0x)?[a-fA-F0-9]{64}$/i.test(value)) throw new BadRequestException('TxID phải có 64 ký tự hex.');
  return value.toLowerCase().replace(/^0x/, '');
}

export function binanceInvoice(order: Pick<Order, 'productSnapshotJson'>) {
  return (order.productSnapshotJson as { checkout?: { binance?: BinanceCheckoutSnapshot } } | null)?.checkout?.binance;
}

type InvoiceOrder = Pick<Order, 'createdAt' | 'reservedUntil' | 'botId' | 'productSnapshotJson'>;
type Entry = {
  orderType?: string; transactionId?: string; transactionTime?: number; currency?: string;
  receiverInfo?: { binanceId?: string | number }; amount?: string;
  coin?: string; network?: string; address?: string; addressTag?: string; status?: number;
  travelRuleStatus?: number; txId?: string; insertTime?: number; id?: string;
};

export function matchBinanceEntry(order: InvoiceOrder, reference: string, rows: Entry[]) {
  const invoice = binanceInvoice(order);
  if (!invoice?.method || !order.reservedUntil) return;
  const uid = invoice.method === 'UID';
  const matches = rows.filter(row => {
    if (!row || typeof row.amount !== 'string' || !/^\d{1,24}(?:\.\d{1,18})?$/.test(row.amount)
      || !new Prisma.Decimal(row.amount).equals(invoice.usdtAmount)) return false;
    const time = uid ? row.transactionTime : row.insertTime;
    if (!Number.isSafeInteger(time) || time! < order.createdAt.getTime() || time! > order.reservedUntil!.getTime() || time! > Date.now()) return false;
    if (uid) {
      return ['C2C', 'PAY'].includes(row.orderType ?? '') && row.currency === 'USDT'
        && typeof row.transactionId === 'string' && row.transactionId.toUpperCase() === reference
        && String(row.receiverInfo?.binanceId) === invoice.payId;
    }
    return row.coin === 'USDT' && row.network === invoice.method && row.status === 1 && row.travelRuleStatus === 0
      && !row.addressTag && !!row.id && typeof row.txId === 'string' && row.txId.toLowerCase().replace(/^0x/, '') === reference
      && (invoice.method === 'TRX' ? row.address === invoice.walletAddress
        : row.address?.toLowerCase() === invoice.walletAddress.toLowerCase());
  });
  if (matches.length !== 1) return;
  const row = matches[0];
  return { occurredAt: new Date((uid ? row.transactionTime : row.insertTime)!), depositId: uid ? null : row.id! };
}

async function signedGet(credentials: BinanceCredentials, path: string, params: Record<string, string> = {}) {
  const query = new URLSearchParams({ ...params, timestamp: String(Date.now()), recvWindow: '5000' }).toString();
  const signature = createHmac('sha256', credentials.secret).update(query).digest('hex');
  try {
    const response = await fetch('https://api.binance.com' + path + '?' + query + '&signature=' + signature, {
      headers: { 'X-MBX-APIKEY': credentials.key }, redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error();
    return await response.json();
  } catch {
    throw new ServiceUnavailableException('Không thể xác thực với Binance. Kiểm tra cặp khóa HMAC, quyền đọc, IP máy chủ và đồng hồ hệ thống.');
  }
}

export async function checkBinancePermissions(credentials: BinanceCredentials) {
  const result = await signedGet(credentials, '/sapi/v1/account/apiRestrictions');
  if (result?.enableReading !== true || Object.entries(result).some(([name, enabled]) =>
    enabled === true && /^(enable|permits)/.test(name) && !['enableReading', 'enableFixReadOnly'].includes(name))) {
    throw new BadRequestException('Chỉ dùng khóa Binance có quyền đọc. Tắt quyền giao dịch, chuyển và rút tiền.');
  }
}

// The authenticated admin supplies a reference. Never return unrelated history.
export async function verifyBinanceReference(order: InvoiceOrder, reference: string,
  credentials = binanceCredentials(order.botId)) {
  if (!credentials) throw new ServiceUnavailableException('Thiếu khóa Binance chỉ đọc của bot.');
  const invoice = binanceInvoice(order)!;
  const uid = invoice.method === 'UID';
  const path = uid ? '/sapi/v1/pay/transactions' : '/sapi/v1/capital/deposit/hisrec';
  const result = await signedGet(credentials, path, {
    startTime: String(order.createdAt.getTime()), endTime: String(Date.now()),
    ...(uid ? { limit: '100' } : { coin: 'USDT', txId: (invoice.method === 'TRX' ? '' : '0x') + reference }),
  });
  const rows = uid ? (result?.code === '000000' ? result.data : null) : result;
  if (!Array.isArray(rows)) throw new ServiceUnavailableException('Chưa đọc được lịch sử Binance.');
  const match = matchBinanceEntry(order, reference, rows);
  if (!match) throw new ConflictException('Chưa tìm thấy đúng một khoản nhận USDT khớp mã, thời gian, số tiền và nơi nhận. Kiểm tra lại trên Binance.');
  return match;
}
