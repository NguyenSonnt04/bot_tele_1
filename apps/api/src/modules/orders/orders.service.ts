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
  AccountStatus,
  OrderSource,
  OrderStatus,
  OutboxLane,
  OutboxStatus,
  PaymentMethod,
  Prisma,
  StockMode,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { readProductSettings } from '@bot/shared';
import { queueShopNotice } from '../telegram/shop-notices';
import { queuePaymentMessageCleanup } from '../telegram/payment-message';
import { acbBankBin, BinanceCheckoutSnapshot, domesticProviders, formatUsdtAmount, invoiceDefault, isBinanceReady, paymentSettings, PaymentSettings, thueApiBankAcbPolling, thueApiBankEnvSecret } from '../payments/payment-settings';
import { PrismaService } from '../../common/prisma/prisma.service';
import { accountingRoles, assertBotAccess, customerReadRoles } from '../../common/guards/bot-access';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { isNastele, SupplierApi } from '../suppliers/supplier-api';
import { DELIVER_SUPPLIER_ORDER, SUPPLIER_PURCHASE, supplierDeliveryPayload } from '../suppliers/supplier-fulfillment';

const supplierDetails = {
  status: true, requestedAt: true, upstreamOrderId: true, costVnd: true, expiresAt: true, issue: true, sku: true,
  supplier: { select: { name: true, endpoint: true } },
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

  async submitDeliveryAnswer(botId: bigint, botUserId: bigint, orderCode: string, answer: string) {
    return this.prisma.$transaction(async tx => {
      const order = await tx.order.findFirst({ where: { botId, botUserId, orderCode } });
      if (!order || !(order.productSnapshotJson as { deliveryPrompt?: string }).deliveryPrompt) return false;
      const result = await tx.order.updateMany({ where: {
        id: order.id, deliveryAnswer: null, status: { in: ['PENDING_PAYMENT', 'PAID', 'DELIVERED'] },
      }, data: { deliveryAnswer: answer } });
      if (!result.count) return false;
      await queueShopNotice(tx, botId, 'forms', 'Khách đã gửi thông tin nhận hàng cho đơn ' + orderCode + '. Xem nội dung trong chi tiết đơn hàng.');
      return true;
    });
  }

  private generateOrderCode(botId: bigint): string {
    const rand = randomBytes(3).toString('hex').toUpperCase();
    return `NT${botId}${rand}`;
  }

  async list(actorId: bigint, params: {
    botId: bigint;
    status?: OrderStatus;
    search?: string;
    page?: number;
    pageSize?: number;
  }) {
    await assertBotAccess(this.prisma, actorId, params.botId, customerReadRoles);
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 30));

    const where: Prisma.OrderWhereInput = {
      botId: params.botId,
      ...(params.status ? { status: params.status } : {}),
      ...(params.search
        ? {
            OR: [
              {
                orderCode: {
                  contains: params.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                botUser: {
                  username: {
                    contains: params.search.trim(),
                    mode: 'insensitive',
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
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
        product: {
          select: { id: true, name: true, stockMode: true, warrantyCode: true, infiniteContentEncrypted: true },
        },
        supplierPurchase: { select: supplierDetails },
        accounts: {
          orderBy: { id: 'asc' },
          select: {
            id: true,
            status: true,
            searchHint: true,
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
      ? Boolean(purchase.status !== 'QUEUED' && purchase.upstreamOrderId && soldCount === order.quantity)
      : stockMode === StockMode.ACCOUNT_POOL
        ? soldCount === order.quantity
        : stockMode === StockMode.INFINITE && Boolean(order.product.infiniteContentEncrypted);
    const hasActiveDelivery = latestDeliveryJob?.status === OutboxStatus.PENDING
      || latestDeliveryJob?.status === OutboxStatus.PROCESSING;
    const { infiniteContentEncrypted: _hidden, ...publicProduct } = order.product;
    return {
      ...order,
      product: publicProduct,
      deliveryJob: latestDeliveryJob,
      canRetryDelivery: order.status === OrderStatus.PAID && hasAllocatedGoods && !hasActiveDelivery,
      supplierPurchase: purchase && {
        ...purchase, needsReconciliation: Boolean(purchase.requestedAt && !purchase.upstreamOrderId && isNastele(purchase.supplier.endpoint)),
      },
      botUser: {
        ...order.botUser,
        telegramUserId: order.botUser.telegramUserId.toString(),
      },
      accounts: order.accounts.map((a) => ({
        id: a.id,
        status: a.status,
        searchHint: a.searchHint,
        maskedCredential: this.crypto.maskCredential(
          this.crypto.decrypt(a.credentialEncrypted),
        ),
        defectReason: a.defectReason,
        replacedFromId: a.replacedFromId,
        soldAt: a.soldAt,
      })),
    };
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
    paymentMethod?: PaymentMethod;
    paymentChannelId?: bigint;
    binance?: boolean;
    source?: OrderSource;
    idempotencyKey?: string;
  }, adminId?: bigint) {
    if (adminId !== undefined) await assertBotAccess(this.prisma, adminId, params.botId, accountingRoles);
    const buyer = await this.prisma.botUser.findUnique({
      where: { id_botId: { id: params.botUserId, botId: params.botId } }, select: { id: true },
    });
    if (!buyer) throw new NotFoundException('Không tìm thấy khách hàng của bot này');
    const quantity = Math.trunc(params.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new BadRequestException('Số lượng mua phải tối thiểu là 1');
    }

    if (params.idempotencyKey) {
      const existing = await this.prisma.order.findFirst({
        where: {
          botId: params.botId,
          idempotencyKey: params.idempotencyKey,
          botUserId: params.botUserId,
        },
      });
      if (existing) {
        return existing;
      }
    }

    const productWhere: Prisma.ProductWhereInput = {
      id: params.productId, botId: params.botId, isActive: true, isArchived: false,
      ...(params.paymentChannelId ? { OR: [{ categoryId: null }, { category: { isActive: true } }] } : {}),
    };
    const checked = await this.prisma.product.findFirst({ where: productWhere });
    if (!checked) throw new NotFoundException('Sản phẩm hiện tạm ngưng giao dịch hoặc không tồn tại');
    if (checked.stockMode === StockMode.SUPPLIER_API) {
      if (adminId !== undefined) throw new BadRequestException('Đơn test chỉ hỗ trợ kho nội bộ.');
      if (quantity > checked.maxQuantityPerOrder || await this.availableFromSupplier(checked, quantity) < quantity) {
        throw new ConflictException('Số lượng đặt vượt tồn khả dụng ở shop nguồn.');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      let paymentChannel: { memoPrefix: string } | undefined;
      let checkoutSettings: PaymentSettings | undefined;
      if (params.paymentChannelId !== undefined || params.binance) {
        const [bot] = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`
          SELECT payment_settings_json AS settings FROM bots WHERE id = ${params.botId} AND is_active FOR SHARE
        `;
        checkoutSettings = paymentSettings(bot?.settings ?? null, invoiceDefault(String(this.reserveMinutes)));
        if (params.binance) {
          if (!bot || !isBinanceReady(checkoutSettings)) {
            throw new ConflictException('Thanh toán Binance / USDT hiện chưa sẵn sàng.');
          }
        } else {
          if (!bot || !checkoutSettings.vietQrEnabled) throw new ConflictException('Thanh toán VietQR đang tạm dừng.');
          const hasThueApiBankEnvSecret = Boolean(thueApiBankEnvSecret(params.paymentChannelId!));
          const pollsAcb = thueApiBankAcbPolling()?.id === params.paymentChannelId;
          const [channel] = await tx.$queryRaw<{ memoPrefix: string }[]>`
            SELECT memo_prefix AS "memoPrefix" FROM payment_channels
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
        await tx.$queryRaw`SELECT id FROM bot_users WHERE id = ${params.botUserId} FOR UPDATE`;
      }
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${params.productId} AND bot_id = ${params.botId} FOR UPDATE`;
      if (params.idempotencyKey) {
        const existing = await tx.order.findFirst({ where: {
          botId: params.botId, botUserId: params.botUserId, idempotencyKey: params.idempotencyKey,
        } });
        if (existing) return existing;
      }
      if (paymentChannel && await tx.order.findFirst({
        where: {
          botId: params.botId, botUserId: params.botUserId, paymentChannelId: { not: null },
          status: OrderStatus.PENDING_PAYMENT, reservedUntil: { gt: new Date() },
        },
        select: { id: true },
      })) throw new ConflictException('Bạn đang có đơn chờ thanh toán. Hãy hoàn tất đơn đó hoặc đợi hết hạn giữ hàng.');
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

      const unitPriceVnd = product.priceVnd;
      const totalVnd = unitPriceVnd * BigInt(quantity);
      if (paymentChannel && (totalVnd <= 0n ||
        (product.stockMode === StockMode.INFINITE && !product.infiniteContentEncrypted))) {
        throw new ConflictException('Sản phẩm này chưa thể thanh toán trực tuyến.');
      }
      const orderCode = paymentChannel
        ? paymentChannel.memoPrefix + randomBytes(7).toString('hex').toUpperCase()
        : this.generateOrderCode(params.botId);
      const reservedUntil = new Date(Date.now() + (checkoutSettings?.invoiceMinutes ?? this.reserveMinutes) * 60_000);
      const reserveStock = checkoutSettings?.reserveStock ?? true;
      if (!reserveStock && product.stockMode === StockMode.ACCOUNT_POOL && product.availableCount < quantity) {
        throw new ConflictException('Số lượng muốn mua vượt quá tồn kho hiện tại.');
      }

      const binanceSnapshot: BinanceCheckoutSnapshot | undefined = params.binance && checkoutSettings?.usdtRateVnd
        ? {
          usdtAmount: formatUsdtAmount(totalVnd, checkoutSettings.usdtRateVnd),
          usdtRateVnd: checkoutSettings.usdtRateVnd,
          payId: checkoutSettings.binancePayId,
          accountName: checkoutSettings.binanceAccountName,
          walletAddress: checkoutSettings.binanceWalletAddress,
          network: checkoutSettings.binanceNetwork || 'TRC20',
        }
        : undefined;

      const order = await tx.order.create({
        data: {
          botId: params.botId,
          orderCode,
          botUserId: params.botUserId,
          productId: product.id,
          productSnapshotJson: {
            name: product.name,
            deliveryPrompt: readProductSettings(product.settingsJson).deliveryPrompt,
            priceVnd: Number(product.priceVnd),
            stockMode: product.stockMode,
            warrantyCode: product.warrantyCode,
            warrantyHours: product.warrantyHours,
            ...(checkoutSettings ? { checkout: {
              reserveStock, transferNote: checkoutSettings.transferNote, qrTemplate: checkoutSettings.qrTemplate,
              ...(binanceSnapshot ? { binance: binanceSnapshot } : {}),
            } } : {}),
          },
          quantity,
          unitPriceVnd,
          totalVnd,
          paymentMethod: paymentChannel ? PaymentMethod.BANK_TRANSFER : params.paymentMethod ?? PaymentMethod.MANUAL_DEV,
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

      return order;
    });
  }

  /**
   * Atomically deducts customer balance (pointsBalance), marks stock as SOLD,
   * creates a PAID order, and enqueues immediate delivery.
   */
  async createAndPayWithBalance(params: {
    botId: bigint;
    botUserId: bigint;
    productId: bigint;
    quantity: number;
    source?: OrderSource;
    idempotencyKey?: string;
  }) {
    const quantity = Math.trunc(params.quantity);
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

    return this.prisma.$transaction(async (tx) => {
      const [bot] = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`
        SELECT payment_settings_json AS settings FROM bots WHERE id = ${params.botId} AND is_active FOR SHARE
      `;
      const checkoutSettings = paymentSettings(bot?.settings ?? null, invoiceDefault(String(this.reserveMinutes)));
      if (!bot || !checkoutSettings.walletEnabled) {
        throw new ConflictException('Thanh toán bằng số dư hiện đang tạm dừng.');
      }

      const [buyer] = await tx.$queryRaw<{ id: bigint; pointsBalance: bigint }[]>`
        SELECT id, points_balance AS "pointsBalance" FROM bot_users
        WHERE id = ${params.botUserId} AND bot_id = ${params.botId} FOR UPDATE
      `;
      if (!buyer) throw new NotFoundException('Không tìm thấy khách hàng của bot này');

      await tx.$queryRaw`SELECT id FROM products WHERE id = ${params.productId} AND bot_id = ${params.botId} FOR UPDATE`;

      if (params.idempotencyKey) {
        const existing = await tx.order.findFirst({
          where: { botId: params.botId, botUserId: params.botUserId, idempotencyKey: params.idempotencyKey },
        });
        if (existing) return { order: existing, remainingBalance: buyer.pointsBalance };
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

      const unitPriceVnd = product.priceVnd;
      const totalVnd = unitPriceVnd * BigInt(quantity);
      if (buyer.pointsBalance < totalVnd) {
        throw new ConflictException('Số dư tài khoản không đủ để thanh toán đơn hàng này.');
      }
      if (product.stockMode === StockMode.INFINITE && !product.infiniteContentEncrypted) {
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
          productSnapshotJson: {
            name: product.name,
            deliveryPrompt: readProductSettings(product.settingsJson).deliveryPrompt,
            priceVnd: Number(product.priceVnd),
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

      const isSupplier = product.stockMode === StockMode.SUPPLIER_API;
      await tx.jobOutbox.create({
        data: {
          botId: params.botId,
          lane: OutboxLane.TRANSACTIONAL,
          jobType: isSupplier ? SUPPLIER_PURCHASE : 'DELIVER_ORDER',
          payloadJson: isSupplier
            ? { orderId: String(order.id) }
            : { orderId: String(order.id), orderCode: order.orderCode, botUserId: String(order.botUserId) },
        },
      });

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
        supplierPurchase: true,
        paymentChannel: { select: { id: true, botId: true, bankBin: true, accountNumber: true } },
      },
    });
  }

  async confirmManualPayment(orderId: bigint, actorId: bigint, note?: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      if (order.paymentChannelId) throw new BadRequestException('Hãy đối soát giao dịch của đơn VietQR trong mục Thanh toán nội địa.');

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

  /** Caller holds the order lock and commits the payment record with fulfillment. */
  async fulfillPaidOrder(
    tx: Prisma.TransactionClient,
    order: NonNullable<Awaited<ReturnType<OrdersService['lockOrderForPayment']>>>,
    note?: string,
  ) {
    const now = new Date();
    const orderId = order.id;
    const snapshot = order.productSnapshotJson as { stockMode?: StockMode; checkout?: { reserveStock: boolean } };
    const stockMode = snapshot.stockMode ?? order.product.stockMode;
    const needsStock = order.status === OrderStatus.EXPIRED || order.status === OrderStatus.CANCELLED || order.status === OrderStatus.EXCEPTION
      || (stockMode === StockMode.ACCOUNT_POOL && snapshot.checkout?.reserveStock === false);
    if (needsStock) {
      const [product] = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM products WHERE id = ${order.productId} AND is_active AND NOT is_archived FOR UPDATE
      `;
      if (!product) return null;
    }
    let deliveredCount = 0;
    if (!order.supplierPurchase && stockMode === StockMode.ACCOUNT_POOL) {
      const eligible = needsStock
        ? Prisma.sql`status = 'AVAILABLE' AND order_id IS NULL`
        : Prisma.sql`status = 'RESERVED' AND order_id = ${orderId}`;
      const sold = await tx.$queryRaw<{ id: bigint }[]>`
        WITH picked AS (
          SELECT id FROM product_accounts
          WHERE bot_id = ${order.botId} AND product_id = ${order.productId} AND ${eligible}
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
    } else if (!order.supplierPurchase) {
      if (stockMode !== StockMode.INFINITE || !order.product.infiniteContentEncrypted) return null;
      deliveredCount = 1;
    }

    const updatedOrder = await tx.order.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.PAID,
        paidAt: order.paidAt ?? now,
        reservedUntil: null,
        paymentMessageId: null,
        notes: note?.trim() || order.notes,
      },
    });
    // Queued before delivery so the buyer sees the payment receipt before the goods.
    await queuePaymentMessageCleanup(tx, order);
    const payload = { orderId: String(orderId) };
    await tx.jobOutbox.create({
      data: {
        botId: order.botId,
        lane: OutboxLane.TRANSACTIONAL,
        jobType: order.supplierPurchase ? SUPPLIER_PURCHASE : 'DELIVER_ORDER',
        payloadJson: order.supplierPurchase ? payload : {
          ...payload, orderCode: order.orderCode, botUserId: String(order.botUserId),
        },
      },
    });
    return { order: updatedOrder, deliveredCount, ...(order.supplierPurchase ? { supplierQueued: true } : {}) };
  }

  async retryPaidException(orderId: bigint, actorId: bigint) {
    return this.prisma.$transaction(async tx => {
      const order = await this.lockOrderForPayment(tx, orderId);
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
      await assertBotAccess(tx, actorId, order.botId, accountingRoles);
      if (!order.paymentChannelId || !order.paidAt || order.status !== OrderStatus.EXCEPTION) {
        throw new ConflictException('Đơn này chưa thể cấp hàng lại.');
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
      const deliveryTypes = [DELIVER_SUPPLIER_ORDER, 'DELIVER_ORDER'];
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
        if (purchase.status === 'QUEUED' || !purchase.upstreamOrderId || soldCount !== order.quantity) {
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
          if (!order.product.infiniteContentEncrypted) {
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
      const canDeliver = Boolean(purchase.upstreamOrderId && order._count.accounts === order.quantity);
      if (purchase.requestedAt && !purchase.upstreamOrderId && isNastele(purchase.supplier.endpoint)) {
        throw new ConflictException('Kiểm tra lịch sử đơn Nastele trước khi xử lý. Lệnh mua này không thể gửi lại.');
      }
      if (purchase.upstreamOrderId && !canDeliver) throw new ConflictException('Đối soát với shop nguồn theo mã đơn trước khi xử lý.');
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
  async cancelOrder(orderId: bigint, actorId?: bigint) {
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
        data: { status: OrderStatus.CANCELLED, reservedUntil: null, paymentMessageId: null },
      });

      if (actorId) {
        // Buyer-initiated cancels update the Telegram message in place.
        await queuePaymentMessageCleanup(tx, order);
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
          { id: bigint; botId: bigint; botUserId: bigint; status: string; reservedUntil: Date | null; paymentMessageId: number | null }[]
        >(Prisma.sql`
          SELECT id, bot_id AS "botId", bot_user_id AS "botUserId", status, reserved_until AS "reservedUntil",
            payment_message_id AS "paymentMessageId"
          FROM orders WHERE id = ${item.id} FOR UPDATE SKIP LOCKED
        `);
        if (!locked || locked.status !== 'PENDING_PAYMENT' || !locked.reservedUntil || locked.reservedUntil >= new Date()) return;

        const res = await tx.productAccount.updateMany({
          where: { orderId: item.id, status: AccountStatus.RESERVED },
          data: {
            status: AccountStatus.AVAILABLE,
            orderId: null,
            reservedUntil: null,
          },
        });

        await tx.order.update({
          where: { id: item.id },
          data: { status: OrderStatus.EXPIRED, paymentMessageId: null },
        });
        await queuePaymentMessageCleanup(tx, locked);
        releasedTotal += res.count;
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
