import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { Order, Prisma } from '@prisma/client';
import type { BinanceCheckoutSnapshot } from './payment-settings';
import type { CryptoService } from '../../common/crypto/crypto.service';
import { BinanceMethod, BinanceRoute, binanceMethods, validDestination } from './binance-routes';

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

// A Binance transfer can settle either a purchase or a wallet deposit, exactly once.
export async function claimBinanceReceipt(
  tx: Prisma.TransactionClient, botId: bigint, amountVnd: bigint, transferContent: string,
  invoice: BinanceCheckoutSnapshot, reference: string, proof: { occurredAt: Date; depositId: string | null },
) {
  if (proof.depositId) {
    await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(hashtextextended(${'binance-deposit/' + proof.depositId}, 0))`;
    if (await tx.paymentTransaction.findFirst({ where: {
      provider: 'BINANCE', rawPayloadJson: { path: ['depositId'], equals: proof.depositId },
    }, select: { id: true } })) throw new ConflictException('Khoản nhận Binance đã được sử dụng.');
  }
  const [receipt] = await tx.paymentTransaction.createManyAndReturn({
    skipDuplicates: true,
    data: [{
      botId, provider: 'BINANCE', providerTxId: invoice.method + ':' + reference, direction: 'IN',
      amountVnd, transferContent, matchStatus: 'MATCHED', occurredAt: proof.occurredAt,
      rawPayloadJson: { method: invoice.method, usdtAmount: invoice.usdtAmount, verified: true, depositId: proof.depositId },
    }],
    select: { id: true, providerTxId: true },
  });
  if (!receipt) throw new ConflictException('Mã giao dịch Binance đã được sử dụng.');
  return receipt;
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
  if (!invoice?.method || !binanceMethods.includes(invoice.method) || !order.reservedUntil
    || typeof invoice.usdtAmount !== 'string' || !/^\d{1,24}(?:\.\d{1,18})?$/.test(invoice.usdtAmount)) return;
  const uid = invoice.method === 'UID';
  const destination = uid ? invoice.payId : invoice.walletAddress;
  if (typeof destination !== 'string' || !validDestination(invoice.method, destination)) return;
  const expected = new Prisma.Decimal(invoice.usdtAmount);
  if (!expected.gt(0)) return;
  const matches = rows.filter(row => {
    if (!row || typeof row.amount !== 'string' || !/^\d{1,24}(?:\.\d{1,18})?$/.test(row.amount)
      || !expected.equals(row.amount)) return false;
    const time = uid ? row.transactionTime : row.insertTime;
    if (!Number.isSafeInteger(time) || time! < order.createdAt.getTime() || time! > order.reservedUntil!.getTime() || time! > Date.now()) return false;
    if (uid) {
      const receiver = row.receiverInfo?.binanceId;
      return ['C2C', 'PAY'].includes(row.orderType ?? '') && row.currency === 'USDT'
        && typeof row.transactionId === 'string' && row.transactionId.toUpperCase() === reference
        && (typeof receiver === 'string' || Number.isSafeInteger(receiver)) && String(receiver) === destination;
    }
    return row.coin === 'USDT' && row.network === invoice.method && row.status === 1 && row.travelRuleStatus === 0
      && (row.addressTag === undefined || row.addressTag === '') && typeof row.id === 'string' && !!row.id.trim()
      && typeof row.txId === 'string' && row.txId.toLowerCase().replace(/^0x/, '') === reference
      && typeof row.address === 'string' && (invoice.method === 'TRX' ? row.address === destination
        : row.address.toLowerCase() === destination.toLowerCase());
  });
  if (matches.length !== 1) return;
  const row = matches[0];
  return { occurredAt: new Date((uid ? row.transactionTime : row.insertTime)!), depositId: uid ? null : row.id! };
}

// Only adjust request signatures. Invoice deadlines and receipt checks use the original clock.
let signingClock: { serverTime: number; sampledAt: number } | undefined;

function signingTime() {
  if (signingClock) {
    const elapsed = performance.now() - signingClock.sampledAt;
    if (elapsed >= 0 && elapsed < 300_000) return signingClock.serverTime + Math.floor(elapsed);
  }
  return Date.now();
}

const clockError = () => new ServiceUnavailableException(
  'Binance (-1021) từ chối thời gian gửi yêu cầu. Đồng bộ đồng hồ máy chủ rồi thử lại.',
);

async function syncSigningClock(signal: AbortSignal) {
  const response = await fetch('https://api.binance.com/api/v3/time', { redirect: 'error', signal, cache: 'no-store' });
  if (!response.ok) throw clockError();
  const serverTime = (await response.json())?.serverTime;
  if (!Number.isSafeInteger(serverTime) || Math.abs(serverTime - Date.now()) > 300_000) throw clockError();
  signingClock = { serverTime, sampledAt: performance.now() };
}

function binanceError(code: unknown, status: number) {
  switch (code) {
    case -1021: return clockError();
    case -1022: return new BadRequestException('Binance (-1022) báo chữ ký không hợp lệ. Kiểm tra Secret Key có đúng cặp với API Key HMAC không.');
    case -2014: return new BadRequestException('Binance (-2014) báo API Key sai định dạng. Hãy sao chép lại toàn bộ API Key.');
    case -2015: return new BadRequestException('Binance (-2015) từ chối API Key, IP hoặc quyền truy cập. Kiểm tra khóa, quyền đọc và IP công khai của máy chủ.');
  }
  if (status === 429 || status === 418) return new ServiceUnavailableException('Binance đang giới hạn yêu cầu. Vui lòng thử lại sau.');
  return new ServiceUnavailableException(`Không thể xác thực với Binance (HTTP ${status}). Vui lòng thử lại sau.`);
}

async function signedGet(credentials: BinanceCredentials, path: string, params: Record<string, string> = {}, timeoutMs = 8000) {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let attempt = 0; ; attempt++) {
      const query = new URLSearchParams({ ...params, timestamp: String(signingTime()), recvWindow: '5000' }).toString();
      const signature = createHmac('sha256', credentials.secret).update(query).digest('hex');
      const response = await fetch('https://api.binance.com' + path + '?' + query + '&signature=' + signature, {
        headers: { 'X-MBX-APIKEY': credentials.key }, redirect: 'error', signal,
      });
      if (response.ok) return await response.json();
      // Never forward the upstream message, signed URL or headers to the caller.
      const code = (await response.json().catch(() => null))?.code;
      if (code !== -1021 || attempt !== 0) throw binanceError(code, response.status);
      await syncSigningClock(signal);
    }
  } catch (error) {
    if (error instanceof BadRequestException || error instanceof ServiceUnavailableException) throw error;
    if (signal.aborted) throw new ServiceUnavailableException('Binance phản hồi quá chậm. Vui lòng thử lại sau.');
    throw new ServiceUnavailableException('Không thể kết nối hoặc đọc phản hồi từ Binance. Kiểm tra kết nối mạng của máy chủ.');
  }
}

export async function checkBinancePermissions(credentials: BinanceCredentials) {
  const result = await signedGet(credentials, '/sapi/v1/account/apiRestrictions');
  if (result?.enableReading !== true || Object.entries(result).some(([name, enabled]) =>
    enabled !== false && /^(enable|permits)/.test(name) && !['enableReading', 'enableFixReadOnly'].includes(name))) {
    throw new BadRequestException('Chỉ dùng khóa Binance có quyền đọc. Tắt quyền giao dịch, chuyển và rút tiền.');
  }
}

// Check the connected account before showing payment instructions. Do not cache
// keys, balances or address lists and do not issue a new address on the buyer's behalf.
export async function verifyBinanceDestination(
  credentials: BinanceCredentials, route: BinanceRoute, usdtAmount: string,
): Promise<void> {
  const { method, destination } = route;
  const unavailable = () => new ConflictException('Chưa xác minh được nơi nhận USDT. Vui lòng chọn cách thanh toán khác hoặc liên hệ shop.');
  if (!route.enabled || !binanceMethods.includes(method) || !validDestination(method, destination)
    || !/^\d{1,24}(?:\.\d{1,18})?$/.test(usdtAmount) || !new Prisma.Decimal(usdtAmount).gt(0)) throw unavailable();

  if (method === 'UID') {
    const account = await signedGet(credentials, '/api/v3/account', { omitZeroBalances: 'true' });
    // Binance documents an int64. Never treat a rounded JSON number as a UID.
    const uid = account?.uid;
    if (account?.canDeposit !== true || !(typeof uid === 'string' || Number.isSafeInteger(uid))
      || String(uid) !== destination) throw unavailable();
    return;
  }

  const [coins, addresses] = await Promise.all([
    signedGet(credentials, '/sapi/v1/capital/config/getall'),
    signedGet(credentials, '/sapi/v1/capital/deposit/address/list', { coin: 'USDT', network: method }),
  ]);
  if (!Array.isArray(coins) || !Array.isArray(addresses)) throw unavailable();
  const usdt = coins.filter(coin => coin?.coin === 'USDT');
  if (usdt.length !== 1 || usdt[0].depositAllEnable !== true || !Array.isArray(usdt[0].networkList)) throw unavailable();
  const networks = usdt[0].networkList.filter((network: { network?: string } | null) => network?.network === method);
  if (networks.length !== 1 || networks[0].coin !== 'USDT' || networks[0].depositEnable !== true) throw unavailable();
  const minimum = networks[0].depositDust;
  if (minimum !== undefined) {
    if (typeof minimum !== 'string' || !/^\d{1,24}(?:\.\d{1,18})?$/.test(minimum)) throw unavailable();
    if (new Prisma.Decimal(usdtAmount).lt(minimum)) {
      throw new ConflictException('Số tiền thấp hơn mức nạp tối thiểu của mạng này. Vui lòng chọn cách thanh toán khác.');
    }
  }
  // The address list uses ETH for all EVM networks, including BNB Smart Chain.
  const addressSpace = method === 'TRX' ? 'TRX' : 'ETH';
  if (!addresses.some(row => row?.coin === addressSpace && (row.tag === '' || row.tag === undefined)
    && typeof row.address === 'string' && (method === 'TRX' ? row.address === destination
      : row.address.toLowerCase() === destination.toLowerCase()))) throw unavailable();
}

// Pay history has no offset and returns at most 100 records. Split saturated windows
// without overlapping their millisecond boundaries, and never settle from a partial scan.
const payPageSize = 100;
const maxHistoryCalls = 7;
const historyBudgetMs = 12_000;

async function payHistory(credentials: BinanceCredentials, start: number, end: number): Promise<Entry[]> {
  const deadline = performance.now() + historyBudgetMs;
  const rows: Entry[] = [];
  const windows = [[start, end]];
  let remainingCalls = maxHistoryCalls;
  const incomplete = () => new ServiceUnavailableException('Lịch sử Binance chưa đầy đủ. Chưa xác nhận thanh toán. Vui lòng kiểm tra lại sau.');
  while (windows.length) {
    const remainingMs = Math.floor(deadline - performance.now());
    if (remainingMs < 1 || remainingCalls < windows.length) throw incomplete();
    const [from, to] = windows.pop()!;
    remainingCalls--;
    const result = await signedGet(credentials, '/sapi/v1/pay/transactions', {
      startTime: String(from), endTime: String(to), limit: String(payPageSize),
    }, Math.min(remainingMs, 8000));
    if (performance.now() > deadline || result?.code !== '000000' || !Array.isArray(result.data)
      || result.data.length > payPageSize) throw incomplete();
    if (result.data.length < payPageSize) {
      rows.push(...result.data);
    } else {
      if (from === to) throw incomplete();
      const mid = from + Math.floor((to - from) / 2);
      windows.push([mid + 1, to], [from, mid]);
    }
  }
  return rows;
}

// The authenticated admin supplies a reference. Never return unrelated history.
export async function verifyBinanceReference(order: InvoiceOrder, reference: string,
  credentials = binanceCredentials(order.botId)) {
  if (!credentials) throw new ServiceUnavailableException('Thiếu khóa Binance chỉ đọc của bot.');
  const invoice = binanceInvoice(order);
  const start = order.createdAt.getTime();
  const end = Math.min(order.reservedUntil?.getTime() ?? NaN, Date.now());
  if (!invoice?.method || !binanceMethods.includes(invoice.method)
    || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
    throw new ConflictException('Hóa đơn Binance không có thời hạn hoặc phương thức hợp lệ.');
  }
  const rows = invoice.method === 'UID'
    ? await payHistory(credentials, start, end)
    : await signedGet(credentials, '/sapi/v1/capital/deposit/hisrec', {
      startTime: String(start), endTime: String(end), coin: 'USDT',
      txId: (invoice.method === 'TRX' ? '' : '0x') + reference, limit: '1000',
    });
  if (!Array.isArray(rows) || rows.length >= 1000) throw new ServiceUnavailableException('Chưa đọc đủ lịch sử Binance.');
  const match = matchBinanceEntry(order, reference, rows);
  if (!match) throw new ConflictException('Chưa tìm thấy đúng một khoản nhận USDT khớp mã, thời gian, số tiền và nơi nhận. Kiểm tra lại trên Binance.');
  return match;
}
