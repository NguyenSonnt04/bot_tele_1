import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  AccountStatus, RestockSubStatus,
  OrderSource,
  Order,
  OrderStatus,
  OutboxLane,
  OutboxStatus,
  PaymentMethod,
  Prisma,
  StockMode,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { AdminOrderStatus, readProductSettings, salePrice, saleTerms } from '@bot/shared';
import { customerOrders } from './sales-filter';
import { assertNotRefunding } from './pending-refund';
import { fulfillmentPaid, uncertainDelivery } from './fulfillment-proof';
import { appendAnswer, consumeFormCapacity, deliverySettings, deliveryStep, type DeliverySnapshot } from './order-form';
import { OrderFilters, salesFilter } from './admin-status';
import { queueNewOrderNotice, queueShopNotice } from '../telegram/shop-notices';
import { queuePaymentMessageCleanup } from '../telegram/payment-message';
import { reserveMomoOffset } from '../payments/momo-amount';
import { postWallet } from '../payments/wallet-ledger';
import { BinanceMethod } from '../payments/binance-routes';
import { binancePending, checkBinanceClaim } from '../payments/binance-conflicts';
import { binanceCredentials, binanceInvoice, binanceReference, claimBinanceReceipt, verifyBinanceDestination, verifyBinanceReference } from '../payments/binance-history';
import { acbBankBin, binanceQuote, domesticProviders, formatUsdtAmount, invoiceDefault, isBinanceReady, momoAmountsEnabled, paymentSettings, PaymentSettings, QrMethod, qrMethodOf, thueApiBankAcbPolling, thueApiBankEnvSecret } from '../payments/payment-settings';
import { PrismaService } from '../../common/prisma/prisma.service';
import { accountingRoles, assertBotAccess, customerReadRoles, hasBotAccess } from '../../common/guards/bot-access';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { requiresOrderLookup, supplierFormat, supplierHasEnoughTime, SupplierApi } from '../suppliers/supplier-api';
import { DUPLICATE_SUPPLIER_ITEMS, safeSupplierDelivery, saveSupplierItems } from '../suppliers/supplier-credentials';
import { DELIVER_SUPPLIER_ORDER, SUPPLIER_PURCHASE, supplierDeliveryPayload } from '../suppliers/supplier-fulfillment';

// Older Telegram buttons used a separate key per method. Look them up too,
// including after a restart, so a stale picker cannot pay a second time.
function checkoutKeys(key: string) {
  const picker = /^tg:(\d+:\d+:\d+):checkout:msg:(\d+)$/.exec(key);
  return picker ? [key, ...['qr', 'bal', 'binance'].map(method =>
    `tg:${picker[1]}:${method}:msg:${picker[2]}`)] : [key];
}

function verifyCheckoutRetry(order: Order, input: { productId: bigint; quantity: number; quotedUnitPriceVnd?: bigint }) {
  if (order.productId !== input.productId || order.quantity !== input.quantity ||
      (input.quotedUnitPriceVnd !== undefined && order.unitPriceVnd !== input.quotedUnitPriceVnd)) {
    throw new ConflictException('Phiên mua đã có đơn khác. Hãy kiểm tra lại sản phẩm, số lượng và giá.');
  }
}

type SaleSnapshot = DeliverySnapshot & { testOnly?: boolean };
function waitingForAnswer(order: Pick<Order, 'productSnapshotJson' | 'deliveryAnswer'>) {
  return !!(order.productSnapshotJson as SaleSnapshot).requireDeliveryAnswer && !order.deliveryAnswer;
}

function checkoutPrice(product: { priceVnd: bigint; settingsJson: Prisma.JsonValue; stockMode: StockMode; supplierMaxCostVnd: bigint | null }, groupId: bigint | null, quantity: number, quoted?: bigint) {
  const terms = saleTerms(product, groupId);
  if (quantity < terms.minQuantity) throw new BadRequestException('Số lượng mua tối thiểu là ' + terms.minQuantity);
  const price = salePrice(terms, quantity);
  if (product.stockMode === StockMode.SUPPLIER_API && product.supplierMaxCostVnd && price < product.supplierMaxCostVnd) {
    throw new ConflictException('Ưu đãi chưa phù hợp với giá vốn của sản phẩm. Vui lòng liên hệ shop.');
  }
  if (quoted !== undefined && price !== quoted) {
    throw new ConflictException('Giá đã thay đổi. Vui lòng mở lại sản phẩm để xác nhận giá mới.');
  }
  return price;
}

const supplierDetails = {
  status: true, requestedAt: true, upstreamOrderId: true, costVnd: true, expiresAt: true, issue: true, sku: true, minMinutes: true,
  supplier: { select: { name: true, endpoint: true, apiFormat: true } },
} satisfies Prisma.SupplierPurchaseSelect;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  private readonly reserveMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    config: ConfigService,
    @Optional() private readonly supplierApi?: SupplierApi,
  ) {
    this.reserveMinutes = Number(
      config.get<string>('ORDER_RESERVE_MINUTES') ?? '10',
    );
  }

  async submitDeliveryAnswer(botId: bigint, botUserId: bigint, orderCode: string, answer: string, step?: number, english = false) {
    answer = answer.trim();
    if (!answer || answer.length > 1000) return false;
    return this.prisma.$transaction(async tx => {
      const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM orders WHERE bot_id = ${botId} AND bot_user_id = ${botUserId} AND order_code = ${orderCode} FOR UPDATE
      `;
      if (!locked) return false;
      const order = await tx.order.findUnique({ where: { id: locked.id }, include: { supplierPurchase: true } });
      if (!order) return false;
      if (order.paymentMethod === 'POINTS') await assertNotRefunding(tx, order.id);
      const current = deliveryStep(order);
      if (!current || current.step !== step) return false;
      const snapshot = order.productSnapshotJson as Prisma.JsonObject & DeliverySnapshot;
      const { orderForm, formProgress, ...rest } = snapshot;
      if (orderForm && step !== undefined) {
        const draft = formProgress ? this.crypto.decrypt(formProgress.encrypted) : '';
        answer = appendAnswer(orderForm, step, answer, draft);
        if (step + 1 < orderForm.fields.length * (orderForm.perItem ? order.quantity : 1)) {
          const updated = await tx.order.update({ where: { id: order.id }, data: {
            productSnapshotJson: { ...snapshot, formProgress: { step: step + 1, encrypted: this.crypto.encrypt(answer) } },
          } });
          return deliveryStep(updated, english)!;
        }
      }
      const result = await tx.order.updateMany({ where: {
        id: order.id, deliveryAnswer: null, status: { in: ['PENDING_PAYMENT', 'PAID', 'DELIVERED'] },
      }, data: { deliveryAnswer: answer, ...(orderForm ? { productSnapshotJson: { ...rest, orderForm } } : {}) } });
      if (!result.count) return false;
      if (!orderForm && order.status === 'PAID' && waitingForAnswer(order)) {
        await this.queueFulfillment(tx, { ...order, deliveryAnswer: answer }, !!order.supplierPurchase);
      }
      await queueShopNotice(tx, botId, 'forms', { formOrderId: order.id });
      return true;
    });
  }

  private async queueFulfillment(tx: Prisma.TransactionClient, order: Order, supplier: boolean) {
    const orderId = String(order.id);
    const botUserId = String(order.botUserId);
    const waiting = waitingForAnswer(order);
    await tx.jobOutbox.create({ data: {
      botId: order.botId, lane: OutboxLane.TRANSACTIONAL,
      jobType: waiting ? 'DELIVERY_FORM' : supplier ? SUPPLIER_PURCHASE : 'DELIVER_ORDER',
      payloadJson: !waiting && supplier ? { orderId } : { orderId, orderCode: order.orderCode, botUserId },
    } });
  }

  private generateOrderCode(botId: bigint): string {
    // Retain the NT prefix and fit the 25-character Telegram/form limit.
    return `NT${String(botId).slice(-9)}${randomBytes(7).toString('hex').toUpperCase()}`;
  }

  private async createOrderTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(run);
      } catch (error) {
        // A unique violation aborts the transaction. Retry only a generated
        // code collision, never a checkout key or any other constraint.
        if (attempt >= 3 || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
        const target = error.meta?.target;
        if (!Array.isArray(target) || target.length !== 1 || target[0] !== 'order_code') throw error;
      }
    }
  }

  async list(actorId: bigint, params: OrderFilters & {
    botId: bigint;
    page?: number;
    pageSize?: number;
  }) {
    await assertBotAccess(this.prisma, actorId, params.botId, customerReadRoles);
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 30));

    const where: Prisma.OrderWhereInput = {
      botId: params.botId,
      ...salesFilter(params),
    };

    const [total, items, canEditStatus] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          botUser: {
            select: {
              id: true,
              telegramUserId: true,
              username: true,
              firstName: true,
            },
          },
          product: {
            select: { id: true, name: true, stockMode: true, warrantyCode: true },
          },
          supplierPurchase: { select: { status: true, issue: true } },
          _count: { select: { accounts: true } },
        },
      }),
      hasBotAccess(this.prisma, actorId, params.botId, accountingRoles),
    ]);

    const paidOrderIds = items
      .filter((order) => order.status === OrderStatus.PAID)
      .map((order) => String(order.id));
    const failedDeliveryOrders = new Set<string>();
    if (paidOrderIds.length > 0) {
      const latestJobs = await this.prisma.$queryRaw<{ orderId: string; status: string }[]>`
        SELECT DISTINCT ON (payload_json->>'orderId')
          payload_json->>'orderId' AS "orderId",
          status::text AS status
        FROM job_outbox
        WHERE bot_id = ${params.botId}
          AND job_type IN ('DELIVER_ORDER', ${DELIVER_SUPPLIER_ORDER})
          AND payload_json->>'orderId' IN (${Prisma.join(paidOrderIds)})
        ORDER BY payload_json->>'orderId', id DESC
      `;
      for (const row of latestJobs) {
        if (row.status === OutboxStatus.FAILED) failedDeliveryOrders.add(row.orderId);
      }
    }

    return {
      canEditStatus,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
      items: items.map((item) => ({
        ...item,
        deliveryFailed: item.status === OrderStatus.PAID && failedDeliveryOrders.has(String(item.id)),
      })),
    };
  }

  private async partialRefundAmount(db: Prisma.TransactionClient, order: Order) {
    if (!order.paymentChannelId || !['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'].includes(order.status)) return 0n;
    const assigned = await db.paymentAllocation.aggregate({ where: { orderId: order.id }, _sum: { allocatedVnd: true } });
    return assigned._sum.allocatedVnd ?? 0n;
  }

  private async statusOptions(db: Prisma.TransactionClient, order: Order & {
    supplierPurchase: { status: string; upstreamOrderId: string | null; requestedAt: Date | null } | null;
  }, partialVnd: bigint): Promise<OrderStatus[]> {
    if (partialVnd > 0n) return partialVnd < order.totalVnd ? ['REFUNDED'] : [];
    if (order.status === 'PENDING_PAYMENT') {
      if ((order.productSnapshotJson as SaleSnapshot).testOnly) return ['CANCELLED'];
      return order.paymentChannelId || binanceInvoice(order) ? ['CANCELLED'] : ['PAID', 'CANCELLED'];
    }
    if (!order.paidAt || order.totalVnd <= 0n) return [];
    if (order.status !== 'DELIVERED' && order.status !== 'PAID' && order.status !== 'EXCEPTION') return [];
    const purchase = order.supplierPurchase;
    if (waitingForAnswer(order)) return ['REFUNDED'];
    // A late paid order may fail before a supplier job is ever queued.
    if (purchase?.status === 'QUEUED' && !(order.status === 'EXCEPTION' && (order.paymentMethod === 'BINANCE_USDT' || order.paymentChannelId)
      && !purchase.requestedAt && !purchase.upstreamOrderId)) return [];
    const active = await db.jobOutbox.findFirst({
      where: {
        botId: order.botId,
        jobType: { in: ['DELIVER_ORDER', DELIVER_SUPPLIER_ORDER, SUPPLIER_PURCHASE, 'DELIVER_WARRANTY_SWAP'] },
        status: { in: ['PENDING', 'PROCESSING'] },
        // Older warranty jobs stored numeric IDs.
        OR: [
          { payloadJson: { path: ['orderId'], equals: String(order.id) } },
          { payloadJson: { path: ['orderId'], equals: Number(order.id) } },
        ],
      },
      select: { id: true },
    });
    if (active) return [];
    return order.status === 'PAID' && (!purchase || (purchase.upstreamOrderId && await safeSupplierDelivery(db, order.id, order.quantity)))
      ? ['DELIVERED', 'REFUNDED'] : ['REFUNDED'];
  }

  async setAdminStatus(orderId: bigint, actorId: bigint, input: {
    previousStatus: OrderStatus; previousDisplay: string; status: AdminOrderStatus | 'EXPIRED' | 'EXCEPTION';
  }) {
    return this.prisma.$transaction(async tx => {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      if (order.status !== input.previousStatus || (order.adminStatus ?? order.status) !== input.previousDisplay) {
        throw new ConflictException('Đơn hàng vừa thay đổi. Vui lòng chọn lại trạng thái.');
      }
      if (['EXPIRED', 'EXCEPTION'].includes(input.status) && input.status !== order.status) {
        throw new ConflictException('Chỉ được khôi phục trạng thái gốc của đơn.');
      }
      if (input.status === 'REFUNDED' && order.status !== 'REFUNDED') {
        throw new ConflictException('Hãy ghi nhận hoàn tiền trên đơn thay vì chỉ đổi nhãn quản trị.');
      }
      if (!order.paidAt && (order.paymentMethod === 'BINANCE_USDT' || binanceInvoice(order))
        && ['PAID', 'DELIVERED'].includes(input.status)) {
        throw new ConflictException('Cần đối soát mã giao dịch Binance trước khi xác nhận.');
      }
      if ((order.productSnapshotJson as SaleSnapshot).testOnly && input.status !== order.status) {
        throw new ConflictException('Đơn thử chỉ dùng để kiểm tra giữ kho.');
      }
      const adminStatus = input.status === order.status ? null : input.status;
      await tx.order.update({ where: { id: orderId }, data: { adminStatus } });
      await tx.auditLog.create({ data: {
        actorId, botId: order.botId, action: 'ORDER_ADMIN_STATUS', targetType: 'orders', targetId: String(orderId),
        metadataRedacted: { orderCode: order.orderCode, ...input },
      } });
      return { adminStatus };
    });
  }

  async recordStatus(orderId: bigint, actorId: bigint, previousStatus: OrderStatus, status: 'DELIVERED' | 'REFUNDED', expectedRefundVnd?: string) {
    return this.prisma.$transaction(tx =>
      this.recordStatusWithin(tx, orderId, actorId, previousStatus, status, expectedRefundVnd, false));
  }

  /** Internal wallet refund caller validates both actors and posts the credit in this transaction. */
  async recordStatusWithin(tx: Prisma.TransactionClient, orderId: bigint, actorId: bigint, previousStatus: OrderStatus,
    status: 'DELIVERED' | 'REFUNDED', expectedRefundVnd?: string, approvingWallet = true) {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      if (order.paymentMethod === 'POINTS') {
        if (status === 'REFUNDED' && !approvingWallet) throw new ConflictException('Đơn trả từ ví cần lập phiếu hoàn vào ví và duyệt độc lập.');
        if (status === 'DELIVERED') await assertNotRefunding(tx, order.id);
      }
      const partialVnd = await this.partialRefundAmount(tx, order);
      if ((status !== 'DELIVERED' && status !== 'REFUNDED') ||
          order.status !== previousStatus || !(await this.statusOptions(tx, order, partialVnd)).includes(status)) {
        throw new ConflictException('Trạng thái đơn đã thay đổi hoặc thao tác không còn hợp lệ.');
      }
      if (status === 'DELIVERED' && !await fulfillmentPaid(tx, order)) {
        throw new ConflictException('Thiếu chứng từ thanh toán để xác nhận giao hàng.');
      }
      if (partialVnd > 0n) {
        // A further installment can arrive without changing the order status.
        if (String(partialVnd) !== expectedRefundVnd) {
          throw new ConflictException('Số tiền đã nhận thay đổi. Vui lòng kiểm tra lại trước khi xác nhận hoàn.');
        }
        await tx.productAccount.updateMany({
          where: { botId: order.botId, orderId, status: 'RESERVED' },
          data: { status: 'AVAILABLE', orderId: null, reservedUntil: null },
        });
        await queuePaymentMessageCleanup(tx, order);
      } else if (status === 'REFUNDED') {
        if (order.supplierPurchase?.status === 'QUEUED') {
          const stopped = await tx.supplierPurchase.updateMany({
            where: { orderId, status: 'QUEUED', requestedAt: null, upstreamOrderId: null },
            data: { status: 'REVIEW', issue: 'Đã hoàn tiền trước khi gửi yêu cầu mua hàng.' },
          });
          if (!stopped.count) throw new ConflictException('Đơn nguồn đã thay đổi. Cần đối soát trước khi hoàn.');
        }
        // Already issued credentials may have been read. Never resell them.
        await tx.productAccount.updateMany({
          where: { botId: order.botId, orderId, status: { in: ['SOLD', 'WARRANTY_REPLACED'] } },
          data: { status: 'DEFECTIVE', defectReason: 'Đơn đã hoàn tiền, cách ly tài khoản đã cấp.' },
        });
      }
      const now = new Date();
      const hours = Number((order.productSnapshotJson as { warrantyHours?: number })?.warrantyHours ?? 0);
      await tx.order.update({
        where: { id: orderId },
        data: status === 'DELIVERED' ? {
          status, adminStatus: null, deliveredAt: now, paymentMessageId: null,
          warrantyExpiresAt: hours > 0 ? new Date(now.getTime() + hours * 3600000) : null,
        } : { status, adminStatus: null, ...(partialVnd > 0n ? { paymentMessageId: null, reservedUntil: null } : {}) },
      });
      await tx.auditLog.create({ data: {
        actorId, botId: order.botId, action: 'ORDER_RECORD_STATUS', targetType: 'orders', targetId: String(orderId),
        metadataRedacted: {
          orderCode: order.orderCode, previousStatus, status,
          ...(status === 'REFUNDED' ? {
            refundedVnd: String(partialVnd || order.totalVnd),
            ...(binanceInvoice(order) ? {
              refundedUsdt: (binanceInvoice(order) as { usdtAmount?: string }).usdtAmount ?? null,
              refundMethod: 'BINANCE_USDT',
            } : {}),
          } : {}),
        },
      } });
      return { status };
  }

  async getById(orderId: bigint, actorId: bigint) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        botUser: {
          select: {
            id: true,
            telegramUserId: true,
            username: true,
            firstName: true,
          },
        },
        deliveryContent: { select: { orderId: true } },
        product: {
          select: { id: true, name: true, stockMode: true, warrantyCode: true, infiniteContentEncrypted: true },
        },
        supplierPurchase: { select: supplierDetails },
        accounts: {
          orderBy: { id: 'asc' },
          select: {
            id: true,
            status: true,
            credentialEncrypted: true,
            defectReason: true,
            replacedFromId: true,
            soldAt: true,
          },
        },
        tickets: {
          orderBy: { id: 'desc' },
          select: { id: true, subject: true, status: true, createdAt: true },
        },
      },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
    await assertBotAccess(this.prisma, actorId, order.botId, customerReadRoles);
    const purchase = order.supplierPurchase;
    const latestDeliveryJob = order.status === OrderStatus.PAID
      ? await this.prisma.jobOutbox.findFirst({
          where: {
            botId: order.botId,
            jobType: { in: ['DELIVER_ORDER', DELIVER_SUPPLIER_ORDER] },
            payloadJson: { path: ['orderId'], equals: String(order.id) },
          },
          orderBy: { id: 'desc' },
          select: { status: true, attempts: true, lastError: true, updatedAt: true },
        })
      : null;
    const soldCount = order.accounts.filter((a) => a.status === AccountStatus.SOLD).length;
    const snapshot = order.productSnapshotJson as { stockMode?: StockMode };
    const stockMode = snapshot.stockMode ?? order.product.stockMode;
    const hasAllocatedGoods = purchase
      ? Boolean(purchase.status !== 'QUEUED' && purchase.upstreamOrderId && soldCount === order.quantity &&
          purchase.issue !== DUPLICATE_SUPPLIER_ITEMS && await safeSupplierDelivery(this.prisma, order.id, order.quantity))
      : stockMode === StockMode.ACCOUNT_POOL
        ? soldCount === order.quantity
        : stockMode === StockMode.INFINITE && !(order.productSnapshotJson as SaleSnapshot).orderForm && Boolean(order.deliveryContent || order.product.infiniteContentEncrypted);
    const hasActiveDelivery = latestDeliveryJob?.status === OutboxStatus.PENDING
      || latestDeliveryJob?.status === OutboxStatus.PROCESSING;
    const partialVnd = await this.partialRefundAmount(this.prisma, order);
    const canEditStatus = await hasBotAccess(this.prisma, actorId, order.botId, accountingRoles);
    const receipt = canEditStatus && order.paymentMethod === 'BINANCE_USDT' && order.paidAt
      ? await this.prisma.paymentAllocation.findFirst({
          where: { orderId, transaction: { provider: 'BINANCE' } },
          select: { transaction: { select: { providerTxId: true } } },
        }) : null;
    const { infiniteContentEncrypted: _hidden, ...publicProduct } = order.product;
    return {
      ...order,
      product: publicProduct,
      deliveryJob: latestDeliveryJob,
      canEditStatus, binanceReceipt: receipt?.transaction.providerTxId ?? null,
      statusOptions: (await this.statusOptions(this.prisma, order, partialVnd))
        .filter(option => order.paymentMethod !== 'POINTS' || option !== 'REFUNDED'),
      partialRefundVnd: partialVnd > 0n ? String(partialVnd) : null,
      canRetryDelivery: canEditStatus && order.status === OrderStatus.PAID && !waitingForAnswer(order) &&
        hasAllocatedGoods && !hasActiveDelivery && latestDeliveryJob?.lastError !== uncertainDelivery,
      supplierPurchase: purchase && {
        ...purchase, needsReconciliation: Boolean(purchase.requestedAt && !purchase.upstreamOrderId && requiresOrderLookup(purchase.supplier)),
        canFetchDelivery: Boolean(purchase.upstreamOrderId && !soldCount && purchase.issue !== DUPLICATE_SUPPLIER_ITEMS &&
          supplierFormat(purchase.supplier) === 'ROBOTICVN'),
        canReplaceItems: Boolean(canEditStatus && order.status === 'PAID' && purchase.status === 'REVIEW' &&
          purchase.upstreamOrderId && purchase.issue === DUPLICATE_SUPPLIER_ITEMS && !hasActiveDelivery),
      },
      botUser: {
        ...order.botUser,
        telegramUserId: order.botUser.telegramUserId.toString(),
      },
      accounts: order.accounts.map((a) => ({
        id: a.id,
        status: a.status,
        maskedCredential: this.crypto.maskCredential(
          this.crypto.decrypt(a.credentialEncrypted),
        ),
        defectReason: a.defectReason,
        replacedFromId: a.replacedFromId,
        soldAt: a.soldAt,
      })),
    };
  }

  async preorder(botId: bigint, botUserId: bigint, productId: bigint, quantity: number) {
    return this.prisma.$transaction(async tx => {
      const where = { botId, botUserId, productId };
      if (quantity === 0) {
        await tx.restockSubscription.updateMany({
          where: { ...where, preorderQuantity: { not: null } },
          data: { status: 'CANCELLED', preorderQuantity: null, notifiedAt: null },
        });
        return { quantity: 0 };
      }
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} AND bot_id = ${botId} FOR UPDATE`;
      const product = await tx.product.findFirst({ where: {
        botId, id: productId, isActive: true, isArchived: false, stockMode: 'ACCOUNT_POOL', priceVnd: { gt: 0 },
        bot: { isActive: true, botUsers: { some: { id: botUserId, adminBlocked: false, isBlocked: false } } },
        OR: [{ categoryId: null }, { category: { isActive: true } }],
      } });
      const s = readProductSettings(product?.settingsJson);
      if (!product || !s.preorder) throw new ConflictException('Sản phẩm không nhận đặt trước.');
      if (product.availableCount >= s.minQuantity) throw new ConflictException('Hàng đã về. Hãy mở lại sản phẩm để mua.');
      if (!Number.isSafeInteger(quantity) || quantity < s.minQuantity || quantity > product.maxQuantityPerOrder) {
        throw new BadRequestException(`Vui lòng đặt từ ${s.minQuantity} đến ${product.maxQuantityPerOrder} sản phẩm.`);
      }
      const data = { preorderQuantity: quantity, status: RestockSubStatus.WAITING, notifiedAt: null };
      await tx.restockSubscription.upsert({
        where: { productId_botUserId: { productId, botUserId } }, update: data, create: { ...where, ...data },
      });
      return { quantity };
    });
  }

  // Includes stock released by cancellation or expiry, even without a broadcast.
  @Cron(CronExpression.EVERY_MINUTE)
  async notifyPreorders() {
    return this.prisma.$transaction(async tx => {
      const ready = await tx.$queryRaw<{ id: bigint; botId: bigint; botUserId: bigint; productId: bigint; quantity: number }[]>`
        SELECT s.id, s.bot_id AS "botId", s.bot_user_id AS "botUserId", s.product_id AS "productId", s.preorder_quantity AS quantity
        FROM restock_subscriptions s
        JOIN products p ON p.id = s.product_id AND p.bot_id = s.bot_id
        JOIN bots b ON b.id = s.bot_id AND b.is_active
        JOIN bot_users u ON u.id = s.bot_user_id AND u.bot_id = s.bot_id
        LEFT JOIN categories c ON c.id = p.category_id
        WHERE s.status = 'WAITING' AND s.preorder_quantity BETWEEN 1 AND LEAST(p.available_count, p.max_quantity_per_order)
          AND p.stock_mode = 'ACCOUNT_POOL' AND p.is_active AND NOT p.is_archived AND p.price_vnd > 0
          AND s.preorder_quantity >= COALESCE((p.settings_json->>'minQuantity')::int, 1)
          AND p.settings_json->>'preorder' = 'true' AND (p.category_id IS NULL OR c.is_active)
          AND NOT u.admin_blocked AND NOT u.is_blocked
        ORDER BY s.id LIMIT 100 FOR UPDATE OF s SKIP LOCKED
      `;
      if (!ready.length) return 0;
      const now = new Date();
      await tx.restockSubscription.updateMany({ where: { id: { in: ready.map(r => r.id) } }, data: { status: 'NOTIFIED', notifiedAt: now } });
      await tx.jobOutbox.createMany({ data: ready.map(r => ({
        botId: r.botId, jobType: 'PREORDER_READY',
        payloadJson: { botUserId: String(r.botUserId), subscriptionId: String(r.id), notifiedAt: now.toISOString() },
      })) });
      return ready.length;
    });
  }

  async availableFromSupplier(product: {
    botId: bigint; supplierId: bigint | null; supplierSku: string | null;
    supplierMaxCostVnd: bigint | null; supplierMinMinutes: number;
  }, limit: number) {
    if (!product.supplierId || !product.supplierSku || !product.supplierMaxCostVnd || !this.supplierApi) {
      throw new ConflictException('Sản phẩm chưa kết nối được với shop nguồn.');
    }
    const supplier = await this.prisma.supplierConnection.findFirst({ where: { id: product.supplierId, botId: product.botId } });
    if (!supplier) throw new ConflictException('Không tìm thấy shop nguồn.');
    return this.supplierApi.availability(supplier, {
      sku: product.supplierSku, maxCostVnd: product.supplierMaxCostVnd, minMinutes: product.supplierMinMinutes,
    }, limit);
  }

  /**
   * Atomically creates an order and reserves Q available accounts using
   * PostgreSQL SELECT ... FOR UPDATE SKIP LOCKED (prevents overselling under concurrency).
   */
  async createAndReserve(params: {
    botId: bigint;
    botUserId: bigint;
    productId: bigint;
    quantity: number;
    quotedUnitPriceVnd?: bigint;
    paymentMethod?: PaymentMethod;
    paymentChannelId?: bigint;
    qrMethod?: QrMethod;
    binance?: BinanceMethod;
    source?: OrderSource;
    idempotencyKey?: string;
  }) {
    const buyer = await this.prisma.botUser.findUnique({
      where: { id_botId: { id: params.botUserId, botId: params.botId } }, select: { id: true, groupId: true, adminBlocked: true },
    });
    if (!buyer) throw new NotFoundException('Không tìm thấy khách hàng của bot này');
    if (buyer.adminBlocked) throw new ConflictException('Tài khoản hiện không thể đặt hàng. Vui lòng liên hệ hỗ trợ.');
    const quantity = params.quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new BadRequestException('Số lượng mua phải tối thiểu là 1');
    }

    const reuseOrder = (existing: Order) => {
      verifyCheckoutRetry(existing, params);
      if (existing.paymentMethod === 'POINTS' || (params.qrMethod && !existing.paymentChannelId)) {
        throw new ConflictException('Bạn đã chọn phương thức khác. Hãy kiểm tra đơn đã tạo.');
      }
      if (params.binance && binanceInvoice(existing)?.method !== params.binance) {
        throw new ConflictException('Đã tạo hóa đơn USDT bằng phương thức khác. Vui lòng kiểm tra đơn trước.');
      }
      if (params.qrMethod && qrMethodOf(existing.productSnapshotJson) !== params.qrMethod) {
        throw new ConflictException('Đã tạo QR khác cho đơn này. Kiểm tra đơn trước khi thanh toán.');
      }
      return existing;
    };
    if (params.idempotencyKey) {
      const existing = await this.prisma.order.findFirst({
        where: {
          botId: params.botId,
          idempotencyKey: { in: checkoutKeys(params.idempotencyKey) },
          botUserId: params.botUserId,
        },
      });
      if (existing) {
        return reuseOrder(existing);
      }
    }

    const onlineCheckout = params.paymentChannelId !== undefined || params.binance;
    const productWhere: Prisma.ProductWhereInput = {
      id: params.productId, botId: params.botId, isActive: true, isArchived: false,
      ...(onlineCheckout ? { OR: [{ categoryId: null }, { category: { isActive: true } }] } : {}),
    };
    const checked = await this.prisma.product.findFirst({ where: productWhere });
    if (!checked) throw new NotFoundException('Sản phẩm hiện tạm ngưng giao dịch hoặc không tồn tại');
    if (checked.stockMode === StockMode.SUPPLIER_API) {
      if (quantity > checked.maxQuantityPerOrder || await this.availableFromSupplier(checked, quantity) < quantity) {
        throw new ConflictException('Số lượng đặt vượt tồn khả dụng ở shop nguồn.');
      }
    }

    // Network reads must finish before opening the stock transaction. Bind the
    // result to the exact account, destination and quote checked again below.
    const checkDestination = async (method: BinanceMethod) => {
      const bot = await this.prisma.bot.findFirst({
        where: { id: params.botId, isActive: true }, select: { paymentSettingsJson: true },
      });
      const settings = paymentSettings(bot?.paymentSettingsJson ?? null, this.reserveMinutes);
      const route = settings.binanceRoutes.find(r => r.method === method && r.enabled);
      const credentials = bot && binanceCredentials(params.botId, bot.paymentSettingsJson, this.crypto);
      if (!route || !credentials || !isBinanceReady(settings) || !settings.usdtRateVnd || params.paymentChannelId || params.qrMethod) {
        throw new ConflictException('Thanh toán Binance / USDT hiện chưa sẵn sàng.');
      }
      const price = checkoutPrice(checked, buyer.groupId, quantity, params.quotedUnitPriceVnd);
      if (price <= 0n || quantity > checked.maxQuantityPerOrder) throw new ConflictException('Kiểm tra giá và số lượng trước khi thanh toán.');
      const amount = formatUsdtAmount(price * BigInt(quantity), settings.usdtRateVnd);
      await verifyBinanceDestination(credentials, route, amount);
      return { credentials, destination: route.destination, rate: settings.usdtRateVnd, price };
    };
    const verified = params.binance ? await checkDestination(params.binance) : null;

    return this.createOrderTransaction(async (tx) => {
      let paymentChannel: { id: bigint; memoPrefix: string; bankBin: string; accountNumber: string; provider: string } | undefined;
      let checkoutSettings: PaymentSettings | undefined;
      if (onlineCheckout) {
        const [bot] = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`
          SELECT payment_settings_json AS settings FROM bots WHERE id = ${params.botId} AND is_active FOR SHARE
        `;
        checkoutSettings = paymentSettings(bot?.settings ?? null, invoiceDefault(String(this.reserveMinutes)));
        if (params.binance) {
          const credentials = bot && binanceCredentials(params.botId, bot.settings, this.crypto);
          if (!verified || !credentials || !isBinanceReady(checkoutSettings)
            || credentials.key !== verified.credentials.key || credentials.secret !== verified.credentials.secret
            || checkoutSettings.usdtRateVnd !== verified.rate
            || !checkoutSettings.binanceRoutes.some(r => r.method === params.binance && r.enabled && r.destination === verified.destination)) {
            throw new ConflictException('Cấu hình Binance vừa thay đổi. Hãy mở lại sản phẩm để thanh toán.');
          }
        } else {
          if (!bot || !checkoutSettings.vietQrEnabled) throw new ConflictException('Thanh toán VietQR đang tạm dừng.');
          const hasThueApiBankEnvSecret = Boolean(thueApiBankEnvSecret(params.paymentChannelId!));
          const pollsAcb = thueApiBankAcbPolling()?.id === params.paymentChannelId;
          const [channel] = await tx.$queryRaw<NonNullable<typeof paymentChannel>[]>`
            SELECT id, memo_prefix AS "memoPrefix", bank_bin AS "bankBin", account_number AS "accountNumber", provider::text AS provider FROM payment_channels
            WHERE id = ${params.paymentChannelId} AND bot_id = ${params.botId} AND is_active
              AND provider::text IN (${Prisma.join(domesticProviders)})
              AND (provider::text = 'BANK' OR webhook_secret_encrypted IS NOT NULL
                OR (provider::text = 'THUEAPIBANK' AND
                  (${hasThueApiBankEnvSecret} OR (${pollsAcb} AND bank_bin = ${acbBankBin}))))
            FOR SHARE
          `;
          if (!channel) throw new ConflictException('Tài khoản nhận tiền vừa thay đổi. Vui lòng thử lại.');
          paymentChannel = channel;
        }
      }
      const [activeBuyer] = await tx.$queryRaw<{ id: bigint; groupId: bigint | null }[]>`
        SELECT id, group_id AS "groupId" FROM bot_users WHERE id = ${params.botUserId} AND bot_id = ${params.botId}
          AND NOT admin_blocked FOR UPDATE
      `;
      if (!activeBuyer) throw new ConflictException('Tài khoản hiện không thể đặt hàng. Vui lòng liên hệ hỗ trợ.');
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${params.productId} AND bot_id = ${params.botId} FOR UPDATE`;
      if (params.idempotencyKey) {
        const existing = await tx.order.findFirst({ where: {
          botId: params.botId, botUserId: params.botUserId, idempotencyKey: { in: checkoutKeys(params.idempotencyKey) },
        } });
        if (existing) return reuseOrder(existing);
      }
      const product = await tx.product.findFirst({
        where: productWhere,
      });
      if (!product) {
        throw new NotFoundException(
          'Sản phẩm hiện tạm ngưng giao dịch hoặc không tồn tại',
        );
      }
      if (product.stockMode === StockMode.SUPPLIER_API && (
        checked.stockMode !== product.stockMode || checked.supplierId !== product.supplierId || checked.supplierSku !== product.supplierSku
        || checked.supplierMaxCostVnd !== product.supplierMaxCostVnd || checked.supplierMinMinutes !== product.supplierMinMinutes
        || !product.supplierId || !product.supplierSku || !product.supplierMaxCostVnd
      )) throw new ConflictException('Nguồn hàng vừa thay đổi. Vui lòng đặt lại đơn.');

      if (quantity > product.maxQuantityPerOrder) {
        throw new BadRequestException(
          `Số lượng tối đa mỗi đơn là ${product.maxQuantityPerOrder}`,
        );
      }

      const unitPriceVnd = checkoutPrice(product, activeBuyer.groupId, quantity, params.quotedUnitPriceVnd);
      if (verified && verified.price !== unitPriceVnd) throw new ConflictException('Giá đã thay đổi. Hãy mở lại sản phẩm.');
      const settings = readProductSettings(product.settingsJson);
      const subtotal = unitPriceVnd * BigInt(quantity);
      if (settings.orderForm?.remaining != null && quantity > settings.orderForm.remaining) {
        throw new ConflictException('Số lượng muốn mua vượt quá số lượng shop có thể nhận.');
      }
      if (onlineCheckout && (subtotal <= 0n ||
        (product.stockMode === StockMode.INFINITE && !settings.orderForm && !product.infiniteContentEncrypted))) {
        throw new ConflictException('Sản phẩm này chưa thể thanh toán trực tuyến.');
      }
      const qrMethod = params.qrMethod ?? 'BANKING';
      let momoOffsetVnd = 0;
      if (qrMethod === 'MOMO') {
        if (!paymentChannel || !momoAmountsEnabled(paymentChannel)) {
          throw new ConflictException('MoMo hiện không khả dụng. Vui lòng chọn chuyển khoản ngân hàng.');
        }
        momoOffsetVnd = await reserveMomoOffset(tx, paymentChannel.bankBin, paymentChannel.accountNumber, subtotal, params.botUserId);
        if (!momoOffsetVnd) {
          throw new ConflictException('Chưa cấp được mức tiền MoMo. Vui lòng chọn chuyển khoản ngân hàng hoặc thử lại sau.');
        }
      }
      const totalVnd = subtotal + BigInt(momoOffsetVnd);
      const orderCode = paymentChannel
        ? paymentChannel.memoPrefix + randomBytes(7).toString('hex').toUpperCase()
        : this.generateOrderCode(params.botId);
      const reservedUntil = new Date(Date.now() + (checkoutSettings?.invoiceMinutes ?? this.reserveMinutes) * 60_000);
      const reserveStock = checkoutSettings?.reserveStock ?? true;
      if (onlineCheckout && reserveStock && product.stockMode === StockMode.ACCOUNT_POOL) {
        // Buyer row is locked and retries have already returned their original invoice.
        const held = await tx.order.count({ where: {
          ...customerOrders,
          botId: params.botId, botUserId: params.botUserId, status: 'PENDING_PAYMENT',
          reservedUntil: { gt: new Date() }, accounts: { some: { status: 'RESERVED' } },
        } });
        if (held >= 5) throw new ConflictException('Bạn đang giữ kho cho 5 đơn. Vui lòng thanh toán hoặc huỷ bớt đơn.');
      }
      if (!reserveStock && product.stockMode === StockMode.ACCOUNT_POOL && product.availableCount < quantity) {
        throw new ConflictException('Số lượng muốn mua vượt quá tồn kho hiện tại.');
      }

      const route = checkoutSettings?.binanceRoutes.find(r => r.method === params.binance && r.enabled);
      const binanceSnapshot = route && checkoutSettings?.usdtRateVnd
        ? binanceQuote(route, totalVnd, checkoutSettings.usdtRateVnd, checkoutSettings.binanceAccountName, reservedUntil)
        : undefined;

      const order = await tx.order.create({
        data: {
          botId: params.botId,
          orderCode,
          botUserId: params.botUserId,
          productId: product.id,
          deliveryContent: product.stockMode === StockMode.INFINITE && product.infiniteContentEncrypted
            ? { create: { encrypted: product.infiniteContentEncrypted } } : undefined,
          productSnapshotJson: {
            name: product.name,
            ...deliverySettings(settings),
            customerNote: settings.customerNote.trim(),
            basePriceVnd: Number(product.priceVnd),
            priceVnd: Number(unitPriceVnd),
            stockMode: product.stockMode,
            warrantyCode: product.warrantyCode,
            warrantyHours: product.warrantyHours,
            ...(checkoutSettings ? { checkout: {
              reserveStock, transferNote: checkoutSettings.transferNote, qrTemplate: checkoutSettings.qrTemplate,
              ...(paymentChannel ? { qrMethod } : {}),
              ...(momoOffsetVnd ? { momoOffsetVnd } : {}),
              ...(binanceSnapshot ? { binance: binanceSnapshot } : {}),
            } } : {}),
          },
          quantity,
          unitPriceVnd,
          totalVnd,
          paymentMethod: binanceSnapshot ? PaymentMethod.BINANCE_USDT
            : paymentChannel ? PaymentMethod.BANK_TRANSFER : params.paymentMethod ?? PaymentMethod.MANUAL_DEV,
          paymentChannelId: params.paymentChannelId,
          source: params.source ?? OrderSource.DIRECT,
          status: OrderStatus.PENDING_PAYMENT,
          reservedUntil,
          idempotencyKey: params.idempotencyKey ?? null,
          ...(product.stockMode === StockMode.SUPPLIER_API ? { supplierPurchase: { create: {
            supplierId: product.supplierId!, sku: product.supplierSku!,
            maxCostVnd: product.supplierMaxCostVnd!, minMinutes: product.supplierMinMinutes,
          } } } : {}),
        },
      });

      if (product.stockMode === StockMode.ACCOUNT_POOL && reserveStock) {
        const picked = await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
          WITH picked AS (
            SELECT id
            FROM product_accounts
            WHERE bot_id = ${params.botId}
              AND product_id = ${product.id}
              AND status = 'AVAILABLE'
              AND order_id IS NULL AND partner_order_id IS NULL AND sold_at IS NULL
              AND replaced_from_id IS NULL AND reserved_until IS NULL
            ORDER BY id ASC
            LIMIT ${quantity}
            FOR UPDATE SKIP LOCKED
          )
          UPDATE product_accounts pa
          SET status = 'RESERVED',
              order_id = ${order.id},
              reserved_until = ${reservedUntil},
              updated_at = NOW()
          FROM picked
          WHERE pa.id = picked.id
          RETURNING pa.id
        `);

        if (picked.length < quantity) {
          throw new ConflictException(
            `Số lượng còn lại không đủ (hiện chỉ giữ được ${picked.length}), vui lòng chọn lại`,
          );
        }
      }

      await queueNewOrderNotice(tx, order, product.name);
      return order;
    });
  }

  /**
   * Atomically deducts customer balance (pointsBalance), marks stock as SOLD,
   * creates a PAID order, and enqueues immediate delivery.
   */
  async createAndPayWithBalance(params: {
    quotedUnitPriceVnd: bigint;
    botId: bigint;
    botUserId: bigint;
    productId: bigint;
    quantity: number;
    source?: OrderSource;
    idempotencyKey?: string;
  }) {
    const quantity = params.quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new BadRequestException('Số lượng mua phải tối thiểu là 1');
    }

    const productWhere: Prisma.ProductWhereInput = {
      id: params.productId, botId: params.botId, isActive: true, isArchived: false,
      OR: [{ categoryId: null }, { category: { isActive: true } }],
    };
    const checked = await this.prisma.product.findFirst({ where: productWhere });
    if (!checked) throw new NotFoundException('Sản phẩm hiện tạm ngưng giao dịch hoặc không tồn tại');
    if (checked.stockMode === StockMode.SUPPLIER_API) {
      if (quantity > checked.maxQuantityPerOrder || await this.availableFromSupplier(checked, quantity) < quantity) {
        throw new ConflictException('Số lượng đặt vượt tồn khả dụng ở shop nguồn.');
      }
    }

    return this.createOrderTransaction(async (tx) => {
      const [bot] = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`
        SELECT payment_settings_json AS settings FROM bots WHERE id = ${params.botId} AND is_active FOR SHARE
      `;
      const checkoutSettings = paymentSettings(bot?.settings ?? null, invoiceDefault(String(this.reserveMinutes)));
      if (!bot || !checkoutSettings.walletEnabled) {
        throw new ConflictException('Thanh toán bằng số dư hiện đang tạm dừng.');
      }

      const [buyer] = await tx.$queryRaw<{ id: bigint; pointsBalance: bigint; groupId: bigint | null }[]>`
        SELECT id, points_balance AS "pointsBalance", group_id AS "groupId" FROM bot_users
        WHERE id = ${params.botUserId} AND bot_id = ${params.botId} AND NOT admin_blocked FOR UPDATE
      `;
      if (!buyer) throw new ConflictException('Tài khoản hiện không thể đặt hàng. Vui lòng liên hệ hỗ trợ.');

      await tx.$queryRaw`SELECT id FROM products WHERE id = ${params.productId} AND bot_id = ${params.botId} FOR UPDATE`;

      if (params.idempotencyKey) {
        const existing = await tx.order.findFirst({
          where: { botId: params.botId, botUserId: params.botUserId, idempotencyKey: { in: checkoutKeys(params.idempotencyKey) } },
        });
        if (existing) {
          verifyCheckoutRetry(existing, params);
          if (existing.paymentMethod !== 'POINTS' || existing.status !== 'PAID') {
            throw new ConflictException('Đơn đã được tạo. Vui lòng kiểm tra lịch sử đơn hàng.');
          }
          return { order: existing, remainingBalance: buyer.pointsBalance };
        }
      }

      const product = await tx.product.findFirst({ where: productWhere });
      if (!product) throw new NotFoundException('Sản phẩm hiện tạm ngưng giao dịch hoặc không tồn tại');
      if (product.stockMode === StockMode.SUPPLIER_API && (
        checked.stockMode !== product.stockMode || checked.supplierId !== product.supplierId || checked.supplierSku !== product.supplierSku
        || checked.supplierMaxCostVnd !== product.supplierMaxCostVnd || checked.supplierMinMinutes !== product.supplierMinMinutes
        || !product.supplierId || !product.supplierSku || !product.supplierMaxCostVnd
      )) throw new ConflictException('Nguồn hàng vừa thay đổi. Vui lòng đặt lại đơn.');

      if (quantity > product.maxQuantityPerOrder) {
        throw new BadRequestException(`Số lượng tối đa mỗi đơn là ${product.maxQuantityPerOrder}`);
      }

      const settings = readProductSettings(product.settingsJson);
      const unitPriceVnd = checkoutPrice(product, buyer.groupId, quantity, params.quotedUnitPriceVnd);
      if (unitPriceVnd <= 0n) {
        throw new ConflictException('Giá đã thay đổi. Vui lòng mở lại sản phẩm để xác nhận giá mới.');
      }
      const totalVnd = unitPriceVnd * BigInt(quantity);
      if (buyer.pointsBalance < totalVnd) {
        throw new ConflictException('Số dư tài khoản không đủ để thanh toán đơn hàng này.');
      }
      if (settings.orderForm && !await consumeFormCapacity(tx, product.id, quantity)) {
        throw new ConflictException('Số lượng muốn mua vượt quá số lượng shop có thể nhận.');
      }
      if (product.stockMode === StockMode.INFINITE && !settings.orderForm && !product.infiniteContentEncrypted) {
        throw new ConflictException('Sản phẩm này chưa có nội dung giao hàng.');
      }

      const now = new Date();
      const orderCode = this.generateOrderCode(params.botId);
      const order = await tx.order.create({
        data: {
          botId: params.botId,
          orderCode,
          botUserId: params.botUserId,
          productId: product.id,
          deliveryContent: product.stockMode === StockMode.INFINITE && product.infiniteContentEncrypted
            ? { create: { encrypted: product.infiniteContentEncrypted } } : undefined,
          productSnapshotJson: {
            name: product.name,
            ...deliverySettings(settings),
            customerNote: settings.customerNote.trim(),
            basePriceVnd: Number(product.priceVnd),
            priceVnd: Number(unitPriceVnd),
            stockMode: product.stockMode,
            warrantyCode: product.warrantyCode,
            warrantyHours: product.warrantyHours,
          },
          quantity,
          unitPriceVnd,
          totalVnd,
          paymentMethod: PaymentMethod.POINTS,
          source: params.source ?? OrderSource.DIRECT,
          status: OrderStatus.PAID,
          paidAt: now,
          reservedUntil: null,
          idempotencyKey: params.idempotencyKey ?? null,
          ...(product.stockMode === StockMode.SUPPLIER_API ? { supplierPurchase: { create: {
            supplierId: product.supplierId!, sku: product.supplierSku!,
            maxCostVnd: product.supplierMaxCostVnd!, minMinutes: product.supplierMinMinutes,
          } } } : {}),
        },
      });

      if (product.stockMode === StockMode.ACCOUNT_POOL) {
        const sold = await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
          WITH picked AS (
            SELECT id FROM product_accounts
            WHERE bot_id = ${params.botId} AND product_id = ${product.id} AND status = 'AVAILABLE'
              AND order_id IS NULL AND partner_order_id IS NULL AND sold_at IS NULL
              AND replaced_from_id IS NULL AND reserved_until IS NULL
            ORDER BY id ASC
            LIMIT ${quantity}
            FOR UPDATE SKIP LOCKED
          )
          UPDATE product_accounts pa
          SET status = 'SOLD', order_id = ${order.id}, sold_at = ${now}, reserved_until = NULL, updated_at = NOW()
          FROM picked
          WHERE pa.id = picked.id AND (SELECT count(*) FROM picked) = ${quantity}
          RETURNING pa.id
        `);
        if (sold.length !== quantity) {
          throw new ConflictException('Số lượng còn lại trong kho không đủ, vui lòng chọn lại.');
        }
      }

      const updatedUser = await tx.botUser.update({
        where: { id: buyer.id },
        data: { pointsBalance: { decrement: totalVnd } },
        select: { pointsBalance: true },
      });
      await postWallet(tx, { botId: params.botId, userId: buyer.id, kind: 'TELEGRAM_PURCHASE',
        delta: -totalVnd, after: updatedUser.pointsBalance, orderId: order.id,
        key: `telegram/${order.id}`, reason: 'Mua hàng Telegram' });

      await queueNewOrderNotice(tx, order, product.name);
      await this.queueFulfillment(tx, order, product.stockMode === StockMode.SUPPLIER_API);

      return { order, remainingBalance: updatedUser.pointsBalance };
    });
  }

  async lockOrderForPayment(tx: Prisma.TransactionClient, orderId: bigint) {
    const locked = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
    if (!locked.length) return null;
    return tx.order.findUnique({
      where: { id: orderId },
      include: {
        product: true,
        deliveryContent: { select: { orderId: true } },
        supplierPurchase: true,
        paymentChannel: { select: { id: true, botId: true, bankBin: true, accountNumber: true } },
      },
    });
  }

  async confirmBinancePayment(orderId: bigint, actorId: bigint, input: string, reviewedOrderCode?: string, senderEvidence?: string) {
    const original = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!original) throw new NotFoundException('Không tìm thấy đơn hàng.');
    await assertBotAccess(this.prisma, actorId, original.botId, accountingRoles);
    const invoice = binanceInvoice(original);
    if (!invoice?.method || original.paymentMethod !== 'BINANCE_USDT' || original.paidAt
      || !['PENDING_PAYMENT', 'EXPIRED'].includes(original.status)
      || !original.reservedUntil || original.reservedUntil <= original.createdAt) {
      throw new ConflictException('Hóa đơn Binance không còn có thể đối soát.');
    }
    const reference = binanceReference(invoice.method, input);
    // External I/O outside the transaction. Recheck the locked order before committing the receipt.
    const bot = await this.prisma.bot.findUniqueOrThrow({ where: { id: original.botId }, select: { paymentSettingsJson: true } });
    const proof = await verifyBinanceReference(original, reference, binanceCredentials(original.botId, bot.paymentSettingsJson, this.crypto));
    const confirmed = await this.prisma.$transaction(async tx => {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order || order.botId !== original.botId || order.paymentMethod !== 'BINANCE_USDT' || order.paidAt
        || !['PENDING_PAYMENT', 'EXPIRED'].includes(order.status) || order.totalVnd !== original.totalVnd
        || !order.reservedUntil || order.reservedUntil.getTime() !== original.reservedUntil!.getTime()
        || proof.occurredAt < order.createdAt || proof.occurredAt > order.reservedUntil
        || JSON.stringify(binanceInvoice(order)) !== JSON.stringify(invoice)) {
        throw new ConflictException('Đơn vừa thay đổi hoặc giao dịch ngoài hạn thanh toán. Vui lòng kiểm tra lại.');
      }
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      const evidence = await checkBinanceClaim(tx, { botId: order.botId, actorId, userId: order.botUserId,
        orderId, orderCode: order.orderCode, invoice, reference, occurredAt: proof.occurredAt,
        senderEvidence, reviewed: reviewedOrderCode });
      if (evidence.pending) return null;
      const transaction = await claimBinanceReceipt(tx, order.botId, order.totalVnd, order.orderCode, invoice, reference, proof);
      const { providerTxId } = transaction;
      await tx.paymentAllocation.create({ data: { orderId, transactionId: transaction.id, allocatedVnd: order.totalVnd } });
      // A verified credit must remain claimed even if the reservation expired or stock ran out.
      // Never place a supplier purchase or reallocate released stock without admin review.
      const expired = order.status === 'EXPIRED' || order.reservedUntil <= new Date();
      const result = expired ? null : await this.fulfillPaidOrder(tx, order, 'Binance ' + providerTxId);
      if (!result) {
        await tx.productAccount.updateMany({
          where: { botId: order.botId, orderId, status: 'RESERVED' },
          data: { status: 'AVAILABLE', orderId: null, reservedUntil: null },
        });
        await tx.order.update({
          where: { id: orderId }, data: {
            status: 'EXCEPTION', adminStatus: null, paidAt: proof.occurredAt, reservedUntil: null, paymentMessageId: null,
          },
        });
        await this.recordUnissuedPool(tx, order);
        await queuePaymentMessageCleanup(tx, order, 'removeOnly');
        await tx.jobOutbox.create({ data: {
          botId: order.botId, jobType: 'PAYMENT_NOTICE',
          payloadJson: {
            botUserId: String(order.botUserId), helpOrderId: String(orderId), kind: 'BINANCE_REVIEW',
            textEn: `We received ${invoice.usdtAmount} USDT for order ${order.orderCode}. Do not pay again. Check My Orders or contact support for an update.`,
            text: `Shop đã nhận ${invoice.usdtAmount} USDT cho đơn ${order.orderCode}. Không chuyển thêm tiền. Xem mục Đơn hàng hoặc liên hệ shop để kiểm tra tiến độ.`,
          },
        } });
        await queueShopNotice(tx, order.botId, 'orders',
          `Đơn ${order.orderCode} đã nhận USDT nhưng ${expired ? 'hết hạn giữ hàng' : 'chưa cấp được hàng'}. Kiểm tra trước khi giao hoặc hoàn tiền.`);
      }
      await tx.auditLog.create({ data: {
        actorId, botId: order.botId, action: 'BINANCE_PAYMENT_CONFIRM', targetType: 'orders', targetId: String(orderId),
        metadataRedacted: {
          providerTxId, verified: true, usdtAmount: invoice.usdtAmount, expired, needsReview: !result, ...evidence,
          ...(reviewedOrderCode ? { reviewedOrderCode } : {}),
        },
      } });
      return result ?? { needsReview: true, deliveredCount: 0 };
    });
    if (!confirmed) throw binancePending();
    return confirmed;
  }

  async confirmManualPayment(orderId: bigint, actorId: bigint, note?: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      if ((order.productSnapshotJson as SaleSnapshot).testOnly) throw new ConflictException('Đơn thử không thể thu tiền hoặc giao hàng.');
      if (order.paymentChannelId) throw new BadRequestException('Hãy đối soát giao dịch của đơn VietQR trong mục Thanh toán nội địa.');
      if (order.paymentMethod === 'BINANCE_USDT' || binanceInvoice(order)) {
        throw new BadRequestException('Hãy đối soát mã giao dịch trong chi tiết đơn Binance.');
      }

      if (order.status !== OrderStatus.PENDING_PAYMENT) {
        throw new BadRequestException(
          `Đơn hàng đang ở trạng thái ${order.status}, không thể xác nhận thanh toán`,
        );
      }

      const result = await this.fulfillPaidOrder(tx, order, note);
      if (!result) throw new ConflictException('Kho hoặc nội dung giao hàng không khớp với đơn.');
      await tx.auditLog.create({ data: {
        actorId, botId: order.botId, action: 'ORDER_CONFIRM_MANUAL', targetType: 'orders', targetId: String(orderId),
        metadataRedacted: { orderCode: order.orderCode, allocatedCount: result.deliveredCount, note: note ?? null },
      } });
      return result;
    });
  }

  // Only called by the payment writer, under the order lock, after the
  // all-or-nothing stock UPDATE failed or the paid reservation expired.
  async recordUnissuedPool(tx: Prisma.TransactionClient, order: Order) {
    if ((order.productSnapshotJson as { stockMode?: string }).stockMode !== 'ACCOUNT_POOL' ||
        order.deliveredAt || await tx.productAccount.count({ where: { orderId: order.id } })) return;
    await tx.auditLog.create({ data: {
      botId: order.botId, action: 'PAID_POOL_NOT_ISSUED', targetType: 'orders', targetId: String(order.id),
      metadataRedacted: { productId: String(order.productId), quantity: order.quantity,
        amountVnd: String(order.totalVnd), previousStatus: order.status },
    } });
  }

  /** Caller holds the order lock and commits the payment record with fulfillment. */
  async fulfillPaidOrder(
    tx: Prisma.TransactionClient,
    order: NonNullable<Awaited<ReturnType<OrdersService['lockOrderForPayment']>>>,
    note?: string,
  ) {
    if ((order.productSnapshotJson as SaleSnapshot).testOnly) throw new ConflictException('Đơn thử không thể giao hàng.');
    const now = new Date();
    const orderId = order.id;
    const snapshot = order.productSnapshotJson as { stockMode?: StockMode; checkout?: { reserveStock: boolean } };
    const stockMode = snapshot.stockMode ?? order.product.stockMode;
    const needsStock = order.status === OrderStatus.EXPIRED || order.status === OrderStatus.CANCELLED || order.status === OrderStatus.EXCEPTION
      || (stockMode === StockMode.ACCOUNT_POOL && snapshot.checkout?.reserveStock === false);
    if (needsStock) {
      const [product] = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM products WHERE id = ${order.productId} AND bot_id = ${order.botId} AND is_active AND NOT is_archived
          AND (${stockMode !== StockMode.ACCOUNT_POOL} OR stock_mode = 'ACCOUNT_POOL')
        FOR UPDATE
      `;
      if (!product) return null;
    }
    let deliveredCount = 0;
    if (!order.supplierPurchase && stockMode === StockMode.ACCOUNT_POOL) {
      const eligible = needsStock
        ? Prisma.sql`status = 'AVAILABLE' AND order_id IS NULL AND reserved_until IS NULL`
        : Prisma.sql`status = 'RESERVED' AND order_id = ${orderId}`;
      const sold = await tx.$queryRaw<{ id: bigint }[]>`
        WITH picked AS (
          SELECT id FROM product_accounts
          WHERE bot_id = ${order.botId} AND product_id = ${order.productId} AND ${eligible}
            AND partner_order_id IS NULL AND sold_at IS NULL AND replaced_from_id IS NULL
          ORDER BY id
          LIMIT ${needsStock ? order.quantity : order.quantity + 1}
          FOR UPDATE ${needsStock ? Prisma.sql`SKIP LOCKED` : Prisma.empty}
        )
        UPDATE product_accounts pa
        SET status = 'SOLD', order_id = ${orderId}, sold_at = ${now}, reserved_until = NULL, updated_at = NOW()
        FROM picked
        WHERE pa.id = picked.id AND (SELECT count(*) FROM picked) = ${order.quantity}
        RETURNING pa.id
      `;
      if (sold.length !== order.quantity) return null;
      deliveredCount = sold.length;
    } else if ((order.productSnapshotJson as SaleSnapshot).orderForm) {
      if (!await consumeFormCapacity(tx, order.productId, order.quantity)) return null;
    } else if (!order.supplierPurchase) {
      if (stockMode !== StockMode.INFINITE || (!order.deliveryContent && !order.product.infiniteContentEncrypted)) return null;
      deliveredCount = 1;
    }

    const updatedOrder = await tx.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.PAID,
        adminStatus: null,
        paidAt: order.paidAt ?? now,
        reservedUntil: null,
        paymentMessageId: null,
        notes: note?.trim() || order.notes,
      },
    });
    // Queued before delivery so the buyer sees the payment receipt before the goods.
    await queuePaymentMessageCleanup(tx, order);
    await this.queueFulfillment(tx, updatedOrder, !!order.supplierPurchase);
    return { order: updatedOrder, deliveredCount, ...(order.supplierPurchase ? { supplierQueued: true } : {}) };
  }

  async retryPaidException(orderId: bigint, actorId: bigint) {
    return this.prisma.$transaction(async tx => {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      if (!order.paidAt || order.status !== OrderStatus.EXCEPTION) {
        throw new ConflictException('Đơn này chưa thể cấp hàng lại.');
      }
      if (order.paymentMethod === 'BINANCE_USDT') {
        const receipt = await tx.paymentAllocation.findFirst({
          where: {
            orderId, allocatedVnd: order.totalVnd,
            transaction: {
              botId: order.botId, provider: 'BINANCE', direction: 'IN', matchStatus: 'MATCHED',
              amountVnd: order.totalVnd, rawPayloadJson: { path: ['verified'], equals: true },
            },
          },
          select: { id: true },
        });
        if (!receipt || !binanceInvoice(order)?.method || (order.supplierPurchase &&
          (order.supplierPurchase.status !== 'QUEUED' || order.supplierPurchase.requestedAt || order.supplierPurchase.upstreamOrderId))) {
          throw new ConflictException('Kiểm tra lại khoản thu Binance và đơn nguồn trước khi cấp hàng.');
        }
      } else {
        if (!order.paymentChannelId || (order.supplierPurchase && (order.supplierPurchase.status !== 'QUEUED'
          || order.supplierPurchase.requestedAt || order.supplierPurchase.upstreamOrderId))) {
          throw new ConflictException('Đơn này chưa thể cấp hàng lại.');
        }
        const paid = await tx.paymentAllocation.aggregate({ where: { orderId,
          transaction: { botId: order.botId, direction: 'IN', provider: { in: [...domesticProviders] } },
        }, _sum: { allocatedVnd: true } });
        if (paid._sum.allocatedVnd !== order.totalVnd) throw new ConflictException('Cần đối soát đủ tiền trước khi cấp hàng lại.');
      }
      const result = await this.fulfillPaidOrder(tx, order);
      if (!result) throw new ConflictException('Sản phẩm chưa có đủ hàng để giao.');
      await tx.auditLog.create({ data: {
        actorId, botId: order.botId, action: 'PAYMENT_RETRY_FULFILLMENT', targetType: 'orders', targetId: String(orderId),
      } });
      return { queued: true };
    });
  }

  async retryDelivery(orderId: bigint, actorId: bigint) {
    return this.prisma.$transaction(async tx => {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      if (order.status !== OrderStatus.PAID) {
        throw new ConflictException('Chỉ có thể gửi lại hàng cho đơn đã thanh toán nhưng chưa giao xong.');
      }
      await assertNotRefunding(tx, orderId);
      if (waitingForAnswer(order)) throw new ConflictException('Đang chờ khách gửi thông tin nhận hàng.');
      if ((order.productSnapshotJson as SaleSnapshot).orderForm) throw new ConflictException('Shop xử lý và xác nhận giao đơn này thủ công.');
      const deliveryTypes = [DELIVER_SUPPLIER_ORDER, 'DELIVER_ORDER'];
      if (await tx.jobOutbox.findFirst({ where: { botId: order.botId, jobType: { in: deliveryTypes },
        lastError: uncertainDelivery, payloadJson: { path: ['orderId'], equals: String(orderId) } }, select: { id: true } })) {
        throw new ConflictException(uncertainDelivery);
      }
      const activeJob = await tx.jobOutbox.findFirst({
        where: {
          botId: order.botId,
          jobType: { in: deliveryTypes },
          status: { in: [OutboxStatus.PENDING, OutboxStatus.PROCESSING] },
          payloadJson: { path: ['orderId'], equals: String(orderId) },
        },
        select: { id: true },
      });
      if (activeJob) {
        throw new ConflictException('Đơn hàng đang nằm trong hàng đợi gửi Telegram.');
      }

      const soldCount = await tx.productAccount.count({
        where: { orderId, status: AccountStatus.SOLD },
      });
      const snapshot = order.productSnapshotJson as { stockMode?: StockMode };
      const stockMode = snapshot.stockMode ?? order.product.stockMode;
      const purchase = order.supplierPurchase;

      let jobType: string;
      let payloadJson: Prisma.InputJsonObject;

      if (purchase) {
        if (purchase.status === 'QUEUED' || !purchase.upstreamOrderId || soldCount !== order.quantity ||
          purchase.issue === DUPLICATE_SUPPLIER_ITEMS || !await safeSupplierDelivery(tx, order.id, order.quantity)) {
          throw new ConflictException('Đơn nguồn API chưa có đủ hàng đã cấp để gửi lại.');
        }
        await tx.supplierPurchase.updateMany({
          where: { orderId, status: { in: ['ACQUIRED', 'REVIEW'] } },
          data: { status: 'ACQUIRED', issue: null },
        });
        jobType = DELIVER_SUPPLIER_ORDER;
        payloadJson = supplierDeliveryPayload(order);
      } else {
        if (stockMode === StockMode.ACCOUNT_POOL) {
          if (soldCount !== order.quantity) {
            throw new ConflictException('Đơn kho nội bộ chưa có đủ tài khoản đã cấp để gửi lại.');
          }
        } else if (stockMode === StockMode.INFINITE) {
          if ((!order.deliveryContent && !order.product.infiniteContentEncrypted)) {
            throw new ConflictException('Sản phẩm chưa có nội dung giao hàng.');
          }
        } else {
          throw new ConflictException('Đơn này không thể gửi lại trực tiếp.');
        }
        const previousJob = await tx.jobOutbox.findFirst({
          where: {
            botId: order.botId,
            jobType: 'DELIVER_ORDER',
            payloadJson: { path: ['orderId'], equals: String(orderId) },
          },
          orderBy: { id: 'desc' },
          select: { payloadJson: true },
        });
        const prev = (previousJob?.payloadJson ?? {}) as { referralId?: unknown; side?: unknown };
        jobType = 'DELIVER_ORDER';
        payloadJson = {
          orderId: String(orderId),
          orderCode: order.orderCode,
          botUserId: String(order.botUserId),
          ...(typeof prev.referralId === 'string' && typeof prev.side === 'string'
            ? { referralId: prev.referralId, side: prev.side }
            : {}),
        };
      }

      await tx.botUser.updateMany({
        where: { id: order.botUserId, botId: order.botId, isBlocked: true },
        data: { isBlocked: false },
      });
      await tx.jobOutbox.create({
        data: {
          botId: order.botId,
          lane: OutboxLane.TRANSACTIONAL,
          jobType,
          payloadJson,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          botId: order.botId,
          action: 'ORDER_RETRY_DELIVERY',
          targetType: 'orders',
          targetId: String(orderId),
          metadataRedacted: { orderCode: order.orderCode, jobType },
        },
      });
      return { queued: true };
    });
  }

  async replaceSupplierItems(orderId: bigint, actorId: bigint, items: string[], expiresAt: Date | null = null) {
    return this.prisma.$transaction(async tx => {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      const purchase = order.supplierPurchase;
      if (order.status !== 'PAID' || !order.paidAt || purchase?.status !== 'REVIEW' || !purchase.upstreamOrderId ||
        purchase.issue !== DUPLICATE_SUPPLIER_ITEMS || waitingForAnswer(order) ||
        !(await this.statusOptions(tx, order, 0n)).includes('REFUNDED')) {
        throw new ConflictException('Chỉ đổi hàng cho đơn trùng đã thanh toán và không còn tác vụ đang chạy.');
      }
      await assertNotRefunding(tx, orderId);
      if (!supplierHasEnoughTime(expiresAt, purchase.minMinutes)) {
        throw new BadRequestException('Hàng đổi chưa có hạn sử dụng hợp lệ hoặc không đủ hạn.');
      }
      // A legacy delivery queued before the guard was deployed can already have SOLD rows.
      const isolated = await tx.productAccount.updateMany({
        where: { orderId, status: 'SOLD' },
        data: { status: 'DEFECTIVE', defectReason: 'Cách ly lô API trùng trước khi đổi hàng.' },
      });
      if (!await saveSupplierItems(tx, this.crypto, order, items)) {
        throw new ConflictException('Cần đúng số lượng tài khoản mới, không trùng trong lô hoặc với kho.');
      }
      await tx.supplierPurchase.update({ where: { orderId }, data: { status: 'ACQUIRED', issue: null, expiresAt } });
      await tx.jobOutbox.create({ data: {
        botId: order.botId, jobType: DELIVER_SUPPLIER_ORDER, payloadJson: supplierDeliveryPayload(order),
      } });
      await tx.auditLog.create({ data: {
        actorId, botId: order.botId, action: 'SUPPLIER_REPLACE_DUPLICATES', targetType: 'orders', targetId: String(orderId),
        metadataRedacted: { quantity: items.length, isolated: isolated.count, previousExpiry: purchase.expiresAt?.toISOString() ?? null,
          expiresAt: expiresAt?.toISOString() ?? null },
      } });
      return { queued: true };
    });
  }

  async retrySupplierOrder(orderId: bigint, actorId: bigint) {
    return this.prisma.$transaction(async tx => {
      const locked = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Không tìm thấy đơn hàng.');
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          supplierPurchase: { include: { supplier: true } },
          _count: { select: { accounts: { where: { status: AccountStatus.SOLD } } } },
        },
      });
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      const purchase = order.supplierPurchase;
      if (order.status !== 'PAID' || purchase?.status !== 'REVIEW') throw new ConflictException('Đơn này chưa thể thử lại.');
      if (purchase.issue === uncertainDelivery) throw new ConflictException(uncertainDelivery);
      await assertNotRefunding(tx, orderId);
      if (purchase.issue === DUPLICATE_SUPPLIER_ITEMS || (order._count.accounts &&
        !await safeSupplierDelivery(tx, order.id, order.quantity))) throw new ConflictException(DUPLICATE_SUPPLIER_ITEMS);
      const canDeliver = Boolean(purchase.upstreamOrderId && order._count.accounts === order.quantity);
      if (purchase.requestedAt && !purchase.upstreamOrderId && requiresOrderLookup(purchase.supplier)) {
        throw new ConflictException('Kiểm tra lịch sử đơn tại shop nguồn trước khi xử lý. Lệnh mua này không thể gửi lại.');
      }
      const canFetchDelivery = !order._count.accounts && supplierFormat(purchase.supplier) === 'ROBOTICVN';
      if (purchase.upstreamOrderId && !canDeliver && !canFetchDelivery) throw new ConflictException('Đối soát với shop nguồn theo mã đơn trước khi xử lý.');
      const activeJob = await tx.jobOutbox.findFirst({
        where: {
          botId: order.botId,
          jobType: { in: [DELIVER_SUPPLIER_ORDER, SUPPLIER_PURCHASE] },
          status: { in: [OutboxStatus.PENDING, OutboxStatus.PROCESSING] },
          payloadJson: { path: ['orderId'], equals: String(orderId) },
        },
        select: { id: true },
      });
      if (activeJob) throw new ConflictException('Đơn đã được đưa vào hàng đợi.');
      const updated = await tx.supplierPurchase.updateMany({
        where: { orderId, status: 'REVIEW' },
        data: { status: canDeliver ? 'ACQUIRED' : 'QUEUED', issue: null },
      });
      if (!updated.count) throw new ConflictException('Đơn đã được đưa vào hàng đợi.');
      if (canDeliver) {
        await tx.botUser.updateMany({
          where: { id: order.botUserId, botId: order.botId, isBlocked: true },
          data: { isBlocked: false },
        });
      }
      await tx.jobOutbox.create({ data: {
        botId: order.botId, jobType: canDeliver ? DELIVER_SUPPLIER_ORDER : SUPPLIER_PURCHASE,
        payloadJson: canDeliver ? supplierDeliveryPayload(order) : { orderId: String(orderId) },
      } });
      return { queued: true };
    });
  }

  /**
   * Cancels a PENDING_PAYMENT order and releases all RESERVED accounts back to AVAILABLE.
   */
  async cancelOrder(orderId: bigint, actorId?: bigint, fromWeb = false) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
        SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE
      `);
      if (locked.length === 0) {
        throw new NotFoundException('Không tìm thấy đơn hàng');
      }

      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
      if (actorId !== undefined) await assertBotAccess(tx, actorId, order.botId, accountingRoles);

      if (order.status !== OrderStatus.PENDING_PAYMENT) {
        throw new BadRequestException(
          `Chỉ có thể huỷ đơn đang ở trạng thái PENDING_PAYMENT (hiện tại: ${order.status})`,
        );
      }
      if (order.paymentChannelId && await tx.paymentAllocation.count({ where: { orderId, allocatedVnd: { gt: 0 } } })) {
        throw new ConflictException('Đơn đã nhận tiền. Vui lòng liên hệ shop để xử lý.');
      }

      const released = await tx.productAccount.updateMany({
        where: { orderId: order.id, status: AccountStatus.RESERVED },
        data: {
          status: AccountStatus.AVAILABLE,
          orderId: null,
          reservedUntil: null,
        },
      });

      const updated = await tx.order.update({
        where: { id: order.id },
        data: { status: OrderStatus.CANCELLED, adminStatus: null, reservedUntil: null, paymentMessageId: null },
      });

      // Use the message ID from the locked row. A concurrent view may have
      // replaced the UID or QR since the Telegram callback read the order.
      if (fromWeb || actorId) await queuePaymentMessageCleanup(tx, order);
      else if (order.paymentMethod === 'BINANCE_USDT') await queuePaymentMessageCleanup(tx, order, 'removeOnly');
      if (actorId) {
        await tx.auditLog.create({
          data: {
            actorId,
            botId: order.botId,
            action: 'ORDER_CANCEL',
            targetType: 'orders',
            targetId: String(order.id),
            metadataRedacted: { releasedAccounts: released.count },
          },
        });
      }

      return { order: updated, releasedAccounts: released.count };
    });
  }

  // Caller holds the order row lock. A late partial receipt can race the
  // SKIP LOCKED sweep and must release its own reservation in that case.
  async expireLockedReservation(tx: Prisma.TransactionClient, order: Pick<Order,
    'id' | 'botId' | 'botUserId' | 'paymentMessageId'> & { paymentMethod: string }) {
    const released = await tx.productAccount.updateMany({
      where: { orderId: order.id, status: AccountStatus.RESERVED },
      data: { status: AccountStatus.AVAILABLE, orderId: null, reservedUntil: null },
    });
    await tx.order.update({
      where: { id: order.id },
      data: { status: OrderStatus.EXPIRED, adminStatus: null, paymentMessageId: null },
    });
    await queuePaymentMessageCleanup(tx, order, 'expiry');
    return released.count;
  }

  /**
   * Periodic sweep: releases RESERVED accounts for expired PENDING_PAYMENT orders.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async releaseExpiredReservations(): Promise<number> {
    const expiredOrders = await this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING_PAYMENT,
        reservedUntil: { lt: new Date() },
      },
      select: { id: true },
      take: 100,
    });

    let releasedTotal = 0;

    for (const item of expiredOrders) {
      await this.prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<
          { id: bigint; botId: bigint; botUserId: bigint; status: string; reservedUntil: Date | null; paymentMessageId: number | null; paymentMethod: string }[]
        >(Prisma.sql`
          SELECT id, bot_id AS "botId", bot_user_id AS "botUserId", status, reserved_until AS "reservedUntil",
            payment_message_id AS "paymentMessageId", payment_method AS "paymentMethod"
          FROM orders WHERE id = ${item.id} FOR UPDATE SKIP LOCKED
        `);
        if (!locked || locked.status !== 'PENDING_PAYMENT' || !locked.reservedUntil || locked.reservedUntil >= new Date()) return;

        releasedTotal += await this.expireLockedReservation(tx, locked);
      });
    }

    if (releasedTotal > 0) {
      this.logger.log(
        `Released ${releasedTotal} reserved account(s) from expired orders`,
      );
    }

    return releasedTotal;
  }
}
