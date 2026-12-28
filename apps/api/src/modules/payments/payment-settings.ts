import { Prisma } from '@prisma/client';
import { binanceLabels, BinanceMethod, BinanceRoute, readRoutes } from './binance-routes';

export const domesticProviders = ['SEPAY', 'BANK', 'PAY2S', 'THUEAPIBANK'] as const;
export type DomesticProvider = typeof domesticProviders[number];
export const acbBankBin = '970416';

function thueApiBankChannelId() {
  const id = (process.env.THUEAPIBANK_CHANNEL_ID || process.env.THUEAPIBANK_WEBHOOK_CHANNEL_ID)?.trim();
  if (id && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n) return BigInt(id);
}

export function thueApiBankEnvSecret(channelId: bigint) {
  const secret = process.env.THUEAPIBANK_WEBHOOK_SECRET?.trim();
  if (channelId === thueApiBankChannelId() && secret && /^\S{16,500}$/.test(secret)) return secret;
}

export function thueApiBankAcbPolling() {
  const id = thueApiBankChannelId();
  const token = process.env.THUEAPIBANK_ACB_API_TOKEN?.trim();
  if (id && token && /^[A-Za-z0-9_-]{16,500}$/.test(token)) return { id, token };
}

export type QrMethod = 'BANKING' | 'MOMO';

export function topupMemos(content: string) {
  return Array.from(content.matchAll(/\bNAP\s*([1-9]\d{0,15})\b/gi), match => match[1]);
}

export const minimumDepositVnd = 1_000;

export function validDepositAmount(amount: number) {
  // VietQR has room for 13 digits.
  return Number.isSafeInteger(amount) && amount >= minimumDepositVnd && amount <= 9_999_999_999_999;
}

export function parseDepositAmount(text: string) {
  const value = text.trim();
  if (!/^\d+$/.test(value) && !/^[1-9]\d{0,2}([., ])\d{3}(?:\1\d{3})*$/.test(value)) return;
  const amount = Number(value.replace(/[., ]/g, ''));
  return validDepositAmount(amount) ? amount : undefined;
}

export function momoAmountsEnabled(channel: { id: bigint; provider: string; bankBin: string }) {
  return channel.provider === 'THUEAPIBANK' && channel.bankBin === acbBankBin
    && process.env.THUEAPIBANK_MOMO_AMOUNTS === 'true' && thueApiBankAcbPolling()?.id === channel.id;
}

export function qrMethodOf(snapshot: Prisma.JsonValue): QrMethod {
  const checkout = (snapshot as { checkout?: { qrMethod?: QrMethod; momoOffsetVnd?: number } } | null)?.checkout;
  // Older invoices recorded only the offset. Never recalculate a QR already issued.
  return checkout?.qrMethod ?? (checkout?.momoOffsetVnd ? 'MOMO' : 'BANKING');
}

export function domesticChannelWhere(): Prisma.PaymentChannelWhereInput {
  const id = thueApiBankChannelId();
  const OR: Prisma.PaymentChannelWhereInput[] = [
    { provider: 'BANK' },
    { provider: { in: ['SEPAY', 'PAY2S', 'THUEAPIBANK'] }, webhookSecretEncrypted: { not: null } },
  ];
  if (id && thueApiBankEnvSecret(id)) OR.push({ provider: 'THUEAPIBANK', id });
  const polling = thueApiBankAcbPolling();
  if (polling) OR.push({ provider: 'THUEAPIBANK', id: polling.id, bankBin: acbBankBin });
  return { OR };
}

export const qrTemplates = ['qronly', 'compact', 'standard'] as const;
type QrTemplate = typeof qrTemplates[number];

export type PaymentSettings = {
  autoCreditPaused?: boolean;
  vietQrEnabled: boolean;
  walletEnabled: boolean;
  binanceEnabled: boolean;
  binanceRoutes: BinanceRoute[];
  binanceVerify: boolean;
  binancePayId: string;
  binanceAccountName: string;
  binanceWalletAddress: string;
  binanceNetwork: string;
  invoiceMinutes: number;
  reserveStock: boolean;
  transferNote: string;
  usdtRateVnd: number | null;
  qrTemplate: QrTemplate;
};

export type BinanceCheckoutSnapshot = {
  method?: BinanceMethod;
  verify?: boolean;
  expiresAtMs?: number;
  usdtAmount: string;
  usdtRateVnd: number;
  payId: string;
  accountName: string;
  walletAddress: string;
  network: string;
};

export function isBinanceReady(settings: PaymentSettings): boolean {
  return Boolean(
    settings.binanceEnabled
    && settings.usdtRateVnd
    && Number.isSafeInteger(settings.usdtRateVnd)
    && settings.usdtRateVnd > 0
    && settings.binanceRoutes.some(route => route.enabled),
  );
}

function usdtCents(totalVnd: bigint, usdtRateVnd: number) {
  // Round up once, in integer hundredths of a USDT.
  const rate = BigInt(usdtRateVnd);
  return (totalVnd * 100n + rate - 1n) / rate;
}

export function formatUsdtAmount(totalVnd: bigint, usdtRateVnd: number): string {
  const cents = usdtCents(totalVnd, usdtRateVnd);
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

// A balance is an estimate, unlike a payment request which must round up.
export function formatUsdBalance(balanceVnd: bigint, usdtRateVnd: number): string {
  const rate = BigInt(usdtRateVnd);
  const cents = (balanceVnd * 100n + rate / 2n) / rate;
  return `$${(cents / 100n).toLocaleString('en-US')}.${String(cents % 100n).padStart(2, '0')}`;
}

export function parseUsdDepositVnd(text: string, rate: number): number | undefined {
  if (!Number.isSafeInteger(rate) || rate <= 0) return;
  const match = /^\$?(\d{1,13})(?:\.(\d{1,2}))?(?:\s*USDT?)?$/i.exec(text.trim());
  if (!match) return;
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  // Credit whole VND only. The existing Binance quote must request exactly the entered cents.
  const vnd = cents * BigInt(rate) / 100n;
  if (!validDepositAmount(Number(vnd)) || usdtCents(vnd, rate) !== cents) return;
  return Number(vnd);
}

export function binanceQuote(route: BinanceRoute, totalVnd: bigint, rate: number, name: string, expiresAt: Date) {
  return {
    method: route.method, verify: true, expiresAtMs: expiresAt.getTime(),
    usdtAmount: formatUsdtAmount(totalVnd, rate), usdtRateVnd: rate,
    payId: route.method === 'UID' ? route.destination : '',
    accountName: route.method === 'UID' ? name : '',
    walletAddress: route.method === 'UID' ? '' : route.destination,
    network: binanceLabels[route.method],
  } satisfies BinanceCheckoutSnapshot;
}

export function invoiceDefault(value?: string) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 60 ? minutes : 10;
}

export function paymentSettings(value: Prisma.JsonValue, defaultMinutes: number): PaymentSettings {
  const saved = value as Partial<PaymentSettings> | null;
  return {
    autoCreditPaused: saved?.autoCreditPaused === true,
    vietQrEnabled: saved?.vietQrEnabled ?? true,
    walletEnabled: saved?.walletEnabled ?? true,
    binanceEnabled: saved?.binanceEnabled === true && Array.isArray(saved.binanceRoutes),
    binanceRoutes: readRoutes(saved),
    binanceVerify: true,
    binancePayId: saved?.binancePayId ?? '',
    binanceAccountName: saved?.binanceAccountName ?? '',
    binanceWalletAddress: saved?.binanceWalletAddress ?? '',
    binanceNetwork: saved?.binanceNetwork ?? 'TRC20',
    invoiceMinutes: saved?.invoiceMinutes ?? defaultMinutes,
    reserveStock: saved?.reserveStock ?? true,
    transferNote: saved?.transferNote ?? '',
    usdtRateVnd: saved?.usdtRateVnd ?? null,
    qrTemplate: saved?.qrTemplate ?? 'qronly',
  };
}

export function vietQrPaymentDetails(order: {
  orderCode: string;
  status: string;
  reservedUntil: Date | null;
  totalVnd: bigint;
  allocations: { allocatedVnd: bigint }[];
  productSnapshotJson: Prisma.JsonValue;
}) {
  const { checkout } = order.productSnapshotJson as {
    checkout?: Pick<PaymentSettings, 'transferNote' | 'qrTemplate'> & { momoOffsetVnd?: number };
  };
  const paidVnd = order.allocations.reduce((sum, row) => sum + row.allocatedVnd, 0n);
  const dueVnd = order.totalVnd - paidVnd;
  return {
    paidVnd, dueVnd,
    momoOffsetVnd: checkout?.momoOffsetVnd ?? 0,
    payable: order.status === 'PENDING_PAYMENT' && dueVnd > 0n && !!order.reservedUntil && order.reservedUntil > new Date(),
    // Legacy configurations can contain a wallet instruction. Never put two
    // different payment targets in a newly rendered order QR.
    transferContent: checkout?.transferNote && !topupMemos(checkout.transferNote).length
      ? `${order.orderCode} ${checkout.transferNote}` : order.orderCode,
    qrTemplate: checkout?.qrTemplate ?? 'qronly',
  };
}
