import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, StockMode } from '@prisma/client';
import { readProductSettings, saleTerms, salePrice } from '@bot/shared';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { deliveryStep } from '../orders/order-form';
import { checkoutHash } from './shop-checkout';
import { domesticChannelWhere, momoAmountsEnabled, paymentSettings, QrMethod, qrMethodOf, vietQrPaymentDetails } from './payment-settings';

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
        orderBy: { id: 'desc' }, take: 1, select: { id: true, provider: true, bankBin: true },
      } },
    });
    if (!bot?.username || !bot.paymentChannels.length) throw new NotFoundException('Cửa hàng chưa mở bán trực tuyến.');
    return {
      name: bot.name, username: bot.username, channel: bot.paymentChannels[0],
      vietQrEnabled: paymentSettings(bot.paymentSettingsJson, 10).vietQrEnabled,
    };
  }

  async catalog(botId: bigint, authorization?: string) {
    const buyer = authorization ? (await this.checkout(botId, authorization)).botUser : null;
    const shop = await this.shop(botId);
    const waiting = buyer ? await this.prisma.restockSubscription.findMany({
      where: { botId, botUserId: buyer.id, status: 'WAITING', preorderQuantity: { not: null } },
      select: { productId: true, preorderQuantity: true },
    }) : [];
    const requests = new Map(waiting.map(row => [row.productId, row.preorderQuantity]));
    const products = await this.prisma.product.findMany({
      where: { ...sellable, botId },
      orderBy: [{ isFeatured: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
      select: {
        id: true, name: true, description: true, priceVnd: true, stockMode: true, availableCount: true,
        settingsJson: true, maxQuantityPerOrder: true, category: { select: { name: true } },
      },
    });
    return { name: shop.name, vietQrEnabled: shop.vietQrEnabled, momoAmounts: shop.vietQrEnabled && momoAmountsEnabled(shop.channel), products: products.map(product => {
      const terms = saleTerms(product, buyer?.groupId);
      const pool = product.stockMode === StockMode.ACCOUNT_POOL;
      const settings = readProductSettings(product.settingsJson);
      const available = pool ? product.availableCount : settings.orderForm?.remaining ?? Infinity;
      const short = available < terms.minQuantity;
      const preorder = pool && short && settings.preorder;
      return {
        id: product.id, name: product.name, description: product.description, category: product.category?.name,
        priceVnd: salePrice(terms), terms, preorder, preorderQuantity: requests.get(product.id) ?? null,
        maxQuantity: preorder ? product.maxQuantityPerOrder : short ? 0 : Math.min(product.maxQuantityPerOrder, available),
      };
    }) };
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
      include: { botUser: { select: { id: true, firstName: true, username: true, groupId: true, isBlocked: true } } },
    });
    if (!row) throw new NotFoundException('Phiên mua hàng đã hết hạn hoặc không hợp lệ.');
    return row;
  }

  private async order(
    botId: bigint,
    buyerId: bigint,
    tokenHash: string,
    fallback?: { code: string | null; discoverAfter?: Date },
    requested?: { productId: bigint; quantity: number; qrMethod: QrMethod; quotedUnitPriceVnd?: bigint },
  ) {
    const select = {
      orderCode: true, status: true, productId: true, quantity: true, unitPriceVnd: true, totalVnd: true, reservedUntil: true,
      productSnapshotJson: true, deliveryAnswer: true,
      paymentChannel: { select: { bankBin: true, bankCode: true, accountNumber: true, accountHolder: true } },
      allocations: { select: { allocatedVnd: true } },
    } satisfies Prisma.OrderSelect;
    let order = await this.prisma.order.findFirst({
      where: { botId, botUserId: buyerId, idempotencyKey: `shop:${tokenHash}` }, select,
    });
    if (!order && fallback) {
      const owner = { botId, botUserId: buyerId, paymentChannelId: { not: null } };
      let code = fallback.code;
      if (!code && fallback.discoverAfter) {
        // A browser can resume a Telegram invoice. Only discover it once, so
        // paying it never makes polling switch to another outstanding QR.
        const candidate = await this.prisma.order.findFirst({
          where: { ...owner, status: 'PENDING_PAYMENT', reservedUntil: { gt: new Date() } },
          orderBy: { id: 'desc' }, select: { orderCode: true },
        }) ?? await this.prisma.order.findFirst({
          where: { ...owner, status: { in: ['PAID', 'DELIVERED', 'EXCEPTION'] }, paidAt: { gte: fallback.discoverAfter } },
          orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], select: { orderCode: true },
        });
        if (!candidate) return null;
        const checkout = { tokenHash, botId, botUserId: buyerId, expiresAt: { gt: new Date() } };
        const pinned = await this.prisma.shopCheckout.updateMany({
          where: { ...checkout, fallbackOrderCode: null }, data: { fallbackOrderCode: candidate.orderCode },
        });
        code = pinned.count ? candidate.orderCode : (await this.prisma.shopCheckout.findFirst({
          where: checkout, select: { fallbackOrderCode: true },
        }))?.fallbackOrderCode ?? null;
      }
      if (code) order = await this.prisma.order.findFirst({ where: { ...owner, orderCode: code }, select });
    }
    if (!order || !order.paymentChannel) return null;
    if (requested && (order.productId !== requested.productId || order.quantity !== requested.quantity
      || qrMethodOf(order.productSnapshotJson) !== requested.qrMethod
      || (requested.quotedUnitPriceVnd !== undefined && order.unitPriceVnd !== requested.quotedUnitPriceVnd))) {
      throw new ConflictException('Phiên này đã có đơn khác. Kiểm tra đơn đã tạo trước khi thanh toán.');
    }
    const { name } = order.productSnapshotJson as { name?: string };
    const question = deliveryStep(order);
    const { paidVnd, dueVnd, payable, transferContent, qrTemplate, momoOffsetVnd } = vietQrPaymentDetails(order);
    const payment = payable ? order.paymentChannel : null;
    const params = payment && new URLSearchParams({
      acc: payment.accountNumber, bank: payment.bankBin, amount: dueVnd.toString(),
      des: transferContent, ...(qrTemplate === 'standard' ? {} : { template: qrTemplate }),
    });
    return {
      orderCode: order.orderCode, status: order.status, name, quantity: order.quantity,
      totalVnd: order.totalVnd, paidVnd, dueVnd, momoOffsetVnd, qrMethod: qrMethodOf(order.productSnapshotJson),
      reservedUntil: order.reservedUntil,
      payment, transferContent, qrUrl: params ? `https://vietqr.app/img?${params}` : null,
      deliveryPrompt: question?.prompt ?? null, deliveryStep: question?.step,
    };
  }

  async status(botId: bigint, authorization?: string, currentOnly = false) {
    const session = await this.checkout(botId, authorization);
    const buyer = session.botUser;
    const sessionLinkedAt = new Date(session.expiresAt.getTime() - 24 * 60 * 60_000);
    return {
      buyer: buyer ? { name: buyer.username ? `@${buyer.username}` : buyer.firstName || 'Tài khoản Telegram' } : null,
      order: buyer ? await this.order(botId, buyer.id, session.tokenHash, currentOnly ? undefined : {
        code: session.fallbackOrderCode, discoverAfter: sessionLinkedAt,
      }) : null,
    };
  }

  async createOrder(botId: bigint, authorization: string | undefined, productId: bigint, quantity: number, qrMethod?: QrMethod, quotedUnitPriceVnd?: bigint) {
    const session = await this.checkout(botId, authorization);
    const buyer = session.botUser;
    if (!buyer || buyer.isBlocked) throw new ConflictException('Vui lòng xác nhận tài khoản nhận hàng trong Telegram.');
    const requested = { productId, quantity, qrMethod: qrMethod ?? 'BANKING', quotedUnitPriceVnd };
    const existing = await this.order(botId, buyer.id, session.tokenHash, undefined, requested);
    if (existing) return existing;
    const shop = await this.shop(botId);
    if (!shop.vietQrEnabled) throw new ConflictException('Thanh toán VietQR đang tạm dừng.');
    const product = await this.prisma.product.findFirst({ where: { ...sellable, id: productId, botId }, select: { id: true } });
    if (!product) throw new NotFoundException('Sản phẩm này chưa mở bán trực tuyến.');
    await this.orders.createAndReserve({
      botId, botUserId: buyer.id, productId, quantity, paymentChannelId: shop.channel.id, qrMethod, quotedUnitPriceVnd,
      idempotencyKey: `shop:${session.tokenHash}`,
    });
    // A different selection can win the race between the pre-check and reservation.
    return this.order(botId, buyer.id, session.tokenHash, undefined, requested);
  }

  async cancel(botId: bigint, authorization: string | undefined, code: string) {
    const session = await this.checkout(botId, authorization);
    const buyer = session.botUser;
    if (!buyer) throw new ConflictException('Vui lòng xác nhận Telegram.');
    const current = await this.order(botId, buyer.id, session.tokenHash, { code: session.fallbackOrderCode });
    if (!current || current.orderCode !== code) throw new ConflictException('Đơn hàng không thuộc phiên này.');
    const order = await this.prisma.order.findFirstOrThrow({ where: { botId, botUserId: buyer.id, orderCode: code }, select: { id: true } });
    await this.orders.cancelOrder(order.id, undefined, true);
    return { success: true };
  }

  async preorder(botId: bigint, authorization: string | undefined, productId: bigint, quantity: number) {
    const session = await this.checkout(botId, authorization);
    if (!session.botUser) throw new ConflictException('Vui lòng xác nhận Telegram.');
    return this.orders.preorder(botId, session.botUser.id, productId, quantity);
  }

  async deliveryAnswer(botId: bigint, authorization: string | undefined, orderCode: string, answer: string, step?: number) {
    const session = await this.checkout(botId, authorization);
    if (!session.botUser) throw new ConflictException('Vui lòng xác nhận tài khoản Telegram.');
    const order = await this.order(botId, session.botUser.id, session.tokenHash, { code: session.fallbackOrderCode });
    if (!order || order.orderCode !== orderCode || !await this.orders.submitDeliveryAnswer(botId, session.botUser.id, orderCode, answer, step)) {
      throw new ConflictException('Đơn hàng hiện không nhận thêm thông tin giao hàng.');
    }
    return { success: true };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async deleteExpiredCheckouts() {
    await this.prisma.shopCheckout.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  }
}
