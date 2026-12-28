import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CryptoService } from '../../common/crypto/crypto.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { binanceCredentials, binanceReference, verifyBinanceDestination } from './binance-history';
import type { BinanceMethod } from './binance-routes';
import { BinanceCheckoutSnapshot, binanceQuote, formatUsdtAmount, invoiceDefault, isBinanceReady, paymentSettings, validDepositAmount } from './payment-settings';
import { queueShopNotice } from '../telegram/shop-notices';
import { lockBinanceReference } from './binance-conflicts';

export function depositOptions(botId: bigint, saved: Prisma.JsonValue, crypto: CryptoService) {
  const settings = paymentSettings(saved, invoiceDefault(process.env.ORDER_RESERVE_MINUTES));
  const credentials = isBinanceReady(settings) && binanceCredentials(botId, saved, crypto);
  const routes = credentials ? settings.binanceRoutes.filter(r => r.enabled) : [];
  return { settings, routes, credentials };
}

export async function createBinanceDeposit(
  prisma: PrismaService, crypto: CryptoService, botId: bigint, botUserId: bigint,
  method: BinanceMethod, amount: number, rate: number,
) {
  const bot = await prisma.bot.findFirst({ where: { id: botId, isActive: true }, select: { paymentSettingsJson: true } });
  const { routes, credentials, settings } = depositOptions(botId, bot?.paymentSettingsJson ?? null, crypto);
  const route = routes.find(r => r.method === method);
  if (!credentials || !route || rate !== settings.usdtRateVnd || !validDepositAmount(amount)) {
    throw new ConflictException('Phương thức hoặc tỷ giá đã thay đổi. Vui lòng chọn lại.');
  }
  const amountVnd = BigInt(amount);
  await verifyBinanceDestination(credentials, route, formatUsdtAmount(amountVnd, rate));
  return prisma.$transaction(async tx => {
    const [current] = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`
      SELECT payment_settings_json AS settings FROM bots WHERE id = ${botId} AND is_active FOR SHARE
    `;
    const [buyer] = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM bot_users WHERE id = ${botUserId} AND bot_id = ${botId} AND NOT admin_blocked FOR UPDATE
    `;
    const currentSettings = paymentSettings(current?.settings ?? null, 10);
    const currentRoute = currentSettings.binanceRoutes.find(r => r.method === method && r.enabled);
    if (!buyer || !current || !currentRoute || !isBinanceReady(currentSettings)
      || currentSettings.usdtRateVnd !== rate || currentRoute.destination !== route.destination) {
      throw new ConflictException('Thông tin nạp ví đã thay đổi. Vui lòng mở lại mục nạp tiền.');
    }
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + invoiceDefault(String(settings.invoiceMinutes)) * 60_000);
    const quote = binanceQuote(route, amountVnd, rate, settings.binanceAccountName, expiresAt);
    // Repeated taps on the same quote should present the original deadline.
    const existing = await tx.walletDeposit.findFirst({
      where: { botUserId, amountVnd, channelId: null, transactionId: null, reference: null,
        expiresAt: { gt: createdAt }, binanceJson: { path: ['method'], equals: method } },
      orderBy: { id: 'desc' },
    });
    const old = existing?.binanceJson as BinanceCheckoutSnapshot | undefined;
    if (existing?.expiresAt && old?.usdtRateVnd === rate && old.payId === quote.payId
      && old.walletAddress === quote.walletAddress && old.usdtAmount === quote.usdtAmount) {
      return { id: existing.id, quote: old, expiresAt: existing.expiresAt };
    }
    const { id } = await tx.walletDeposit.create({ data: { botUserId, amountVnd, createdAt, expiresAt, binanceJson: quote } });
    return { id, quote, expiresAt };
  });
}

export async function submitDepositReference(
  prisma: PrismaService, botId: bigint, botUserId: bigint, id: bigint, input: string,
) {
  return prisma.$transaction(async tx => {
    const where = { id, botUserId, user: { botId, adminBlocked: false }, channelId: null, transactionId: null };
    const deposit = await tx.walletDeposit.findFirst({ where });
    const invoice = deposit?.binanceJson as BinanceCheckoutSnapshot | undefined;
    if (!deposit || !invoice?.method) return false;
    const reference = binanceReference(invoice.method, input);
    if (reference === deposit.reference) return true;
    await lockBinanceReference(tx, reference);
    const updated = await tx.walletDeposit.updateMany({ where: { ...where, reference: deposit.reference }, data: { reference } });
    if (!updated.count) return false;
    if (!deposit.reference) await queueShopNotice(tx, botId, 'orders',
      `Khách đã gửi mã giao dịch nạp ví #${id} · ${invoice.usdtAmount} USDT. Kiểm tra trong Thanh toán quốc tế.`);
    return true;
  });
}
