import { Prisma } from '@prisma/client';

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
    && settings.usdtRateVnd > 0
    && (settings.binancePayId.trim() || settings.binanceWalletAddress.trim()),
  );
}

export function formatUsdtAmount(totalVnd: bigint, usdtRateVnd: number): string {
  const value = Number(totalVnd) / usdtRateVnd;
  return (Math.ceil(value * 100) / 100).toFixed(2);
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
    binanceEnabled: saved?.binanceEnabled ?? false,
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
    checkout?: Pick<PaymentSettings, 'transferNote' | 'qrTemplate'>;
  };
  const paidVnd = order.allocations.reduce((sum, row) => sum + row.allocatedVnd, 0n);
  const dueVnd = order.totalVnd - paidVnd;
  return {
    paidVnd, dueVnd,
    payable: order.status === 'PENDING_PAYMENT' && dueVnd > 0n && !!order.reservedUntil && order.reservedUntil > new Date(),
    transferContent: checkout?.transferNote ? `${order.orderCode} ${checkout.transferNote}` : order.orderCode,
    qrTemplate: checkout?.qrTemplate ?? 'qronly',
  };
}
