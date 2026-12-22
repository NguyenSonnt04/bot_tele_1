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

export function validDepositAmount(amount: number) {
  // VietQR has room for 13 digits.
  return Number.isSafeInteger(amount) && amount >= 1_000 && amount <= 9_999_999_999_999;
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

export function formatUsdtAmount(totalVnd: bigint, usdtRateVnd: number): string {
  // Round up once, in integer hundredths of a USDT.
  const rate = BigInt(usdtRateVnd);
  const cents = (totalVnd * 100n + rate - 1n) / rate;
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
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
    transferContent: checkout?.transferNote ? `${order.orderCode} ${checkout.transferNote}` : order.orderCode,
    qrTemplate: checkout?.qrTemplate ?? 'qronly',
  };
}
