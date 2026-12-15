import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, StockMode } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { checkoutHash } from './shop-checkout';
import { domesticChannelWhere, paymentSettings, vietQrPaymentDetails } from './payment-settings';

const sellable: Prisma.ProductWhereInput = {
  isActive: true,
  isArchived: false,
  priceVnd: { gt: 0 },
  OR: [{ categoryId: null }, { category: { isActive: true } }],
};

@Injectable()
export class ShopService {
  constructor(private readonly prisma: PrismaService, private readonly orders: OrdersService) {}

  private async shop(botId: bigint) {
    const bot = await this.prisma.bot.findFirst({
      where: { id: botId, isActive: true },
      select: { name: true, username: true, paymentSettingsJson: true, paymentChannels: {
        where: { ...domesticChannelWhere(), isActive: true },
        orderBy: { id: 'desc' }, take: 1, select: { id: true },
      } },
    });
    if (!bot?.username || !bot.paymentChannels.length) throw new NotFoundException('Cửa hàng chưa mở bán trực tuyến.');
    return {
      name: bot.name, username: bot.username, channelId: bot.paymentChannels[0].id,
      vietQrEnabled: paymentSettings(bot.paymentSettingsJson, 10).vietQrEnabled,
    };
  }

  async catalog(botId: bigint) {
    const shop = await this.shop(botId);
    const products = await this.prisma.product.findMany({
      where: { ...sellable, botId },
      orderBy: [{ isFeatured: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
      select: {
        id: true, name: true, description: true, priceVnd: true, stockMode: true, availableCount: true,
        maxQuantityPerOrder: true, category: { select: { name: true } },
      },
    });
    return { name: shop.name, vietQrEnabled: shop.vietQrEnabled, products: products.map(product => ({
      id: product.id,
      name: product.name,
      description: product.description,
      category: product.category?.name,
      priceVnd: product.priceVnd,
      maxQuantity: product.stockMode === StockMode.ACCOUNT_POOL
        ? Math.min(product.maxQuantityPerOrder, product.availableCount)
        : product.maxQuantityPerOrder,
    })) };
  }

  async start(botId: bigint) {
    const shop = await this.shop(botId);
    if (!shop.vietQrEnabled) throw new ConflictException('Thanh toán VietQR đang tạm dừng.');
    const token = randomBytes(32).toString('base64url');
    const code = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    await this.prisma.shopCheckout.create({
      data: { botId, tokenHash: checkoutHash(token), telegramCodeHash: checkoutHash(code), expiresAt },
    });
    return { token, telegramUrl: `https://t.me/${shop.username}?start=web_${code}`, expiresAt };
  }

  private async checkout(botId: bigint, authorization: string | undefined) {
    const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    const row = token && await this.prisma.shopCheckout.findFirst({
      where: { tokenHash: checkoutHash(token), botId, expiresAt: { gt: new Date() } },
      include: { botUser: { select: { id: true, firstName: true, username: true, isBlocked: true } } },
    });
    if (!row) throw new NotFoundException('Phiên mua hàng đã hết hạn hoặc không hợp lệ.');
    return row;
  }

  private async order(
    botId: bigint,
    buyerId: bigint,
    tokenHash: string,
    sessionStartedAt?: Date,
    includeRecentPaid = false,
  ) {
    const select = {
      orderCode: true, status: true, quantity: true, totalVnd: true, reservedUntil: true,
      productSnapshotJson: true, deliveryAnswer: true,
      paymentChannel: { select: { bankBin: true, bankCode: true, accountNumber: true, accountHolder: true } },
      allocations: { select: { allocatedVnd: true } },
    } satisfies Prisma.OrderSelect;
    const order = await this.prisma.order.findFirst({
      where: { botId, botUserId: buyerId, idempotencyKey: `shop:${tokenHash}` }, select,
    }) ?? await this.prisma.order.findFirst({
      where: {
        botId, botUserId: buyerId, paymentChannelId: { not: null }, status: 'PENDING_PAYMENT',
        reservedUntil: { gt: new Date() },
      },
      orderBy: { id: 'desc' },
      select,
    }) ?? (includeRecentPaid && sessionStartedAt ? await this.prisma.order.findFirst({
      where: {
        botId,
        botUserId: buyerId,
        paymentChannelId: { not: null },
        status: { in: ['PAID', 'DELIVERED', 'EXCEPTION'] },
        paidAt: { gte: sessionStartedAt },
      },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      select,
    }) : null);
    if (!order || !order.paymentChannel) return null;
    const { name, deliveryPrompt } = order.productSnapshotJson as { name?: string; deliveryPrompt?: string };
    const { paidVnd, dueVnd, payable, transferContent, qrTemplate } = vietQrPaymentDetails(order);
    const payment = payable ? order.paymentChannel : null;
    const params = payment && new URLSearchParams({
      acc: payment.accountNumber, bank: payment.bankBin, amount: dueVnd.toString(),
      des: transferContent, ...(qrTemplate === 'standard' ? {} : { template: qrTemplate }),
    });
    return {
      orderCode: order.orderCode, status: order.status, name, quantity: order.quantity,
      totalVnd: order.totalVnd, paidVnd, dueVnd,
      reservedUntil: order.reservedUntil,
      payment, transferContent, qrUrl: params ? `https://vietqr.app/img?${params}` : null,
      deliveryPrompt: order.deliveryAnswer ? null : deliveryPrompt,
    };
  }

  async status(botId: bigint, authorization?: string) {
    const session = await this.checkout(botId, authorization);
    const buyer = session.botUser;
    const sessionLinkedAt = new Date(session.expiresAt.getTime() - 24 * 60 * 60_000);
    return {
      buyer: buyer ? { name: buyer.username ? `@${buyer.username}` : buyer.firstName || 'Tài khoản Telegram' } : null,
      order: buyer ? await this.order(botId, buyer.id, session.tokenHash, sessionLinkedAt, true) : null,
    };
  }

  async createOrder(botId: bigint, authorization: string | undefined, productId: bigint, quantity: number) {
    const session = await this.checkout(botId, authorization);
    const buyer = session.botUser;
    if (!buyer || buyer.isBlocked) throw new ConflictException('Vui lòng xác nhận tài khoản nhận hàng trong Telegram.');
    const existing = await this.order(botId, buyer.id, session.tokenHash);
    if (existing) return existing;
    const shop = await this.shop(botId);
    if (!shop.vietQrEnabled) throw new ConflictException('Thanh toán VietQR đang tạm dừng.');
    const product = await this.prisma.product.findFirst({ where: { ...sellable, id: productId, botId }, select: { id: true } });
    if (!product) throw new NotFoundException('Sản phẩm này chưa mở bán trực tuyến.');
    await this.orders.createAndReserve({
      botId, botUserId: buyer.id, productId, quantity, paymentChannelId: shop.channelId,
      idempotencyKey: `shop:${session.tokenHash}`,
    });
    return this.order(botId, buyer.id, session.tokenHash);
  }

  async deliveryAnswer(botId: bigint, authorization: string | undefined, answer: string) {
    const session = await this.checkout(botId, authorization);
    if (!session.botUser) throw new ConflictException('Vui lòng xác nhận tài khoản Telegram.');
    const sessionLinkedAt = new Date(session.expiresAt.getTime() - 24 * 60 * 60_000);
    const order = await this.order(botId, session.botUser.id, session.tokenHash, sessionLinkedAt, true);
    if (!order || !await this.orders.submitDeliveryAnswer(botId, session.botUser.id, order.orderCode, answer)) {
      throw new ConflictException('Đơn hàng hiện không nhận thêm thông tin giao hàng.');
    }
    return { success: true };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async deleteExpiredCheckouts() {
    await this.prisma.shopCheckout.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  }
}
