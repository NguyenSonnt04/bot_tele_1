import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  AccountStatus,
  OrderSource,
  OrderStatus,
  OutboxLane,
  PaymentMethod,
  Prisma,
  StockMode,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  private readonly reserveMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.reserveMinutes = Number(
      config.get<string>('ORDER_RESERVE_MINUTES') ?? '10',
    );
  }

  private generateOrderCode(botId: bigint): string {
    const rand = randomBytes(3).toString('hex').toUpperCase();
    return `NT${botId}${rand}`;
  }

  async list(params: {
    botId: bigint;
    status?: OrderStatus;
    search?: string;
    page?: number;
    pageSize?: number;
  }) {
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
          _count: { select: { accounts: true } },
        },
      }),
    ]);

    return {
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
      items,
    };
  }

  async getById(orderId: bigint) {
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
          select: { id: true, name: true, stockMode: true, warrantyCode: true },
        },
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
    return {
      ...order,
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
    source?: OrderSource;
    idempotencyKey?: string;
  }) {
    const quantity = Math.trunc(params.quantity);
    if (quantity < 1) {
      throw new BadRequestException('Số lượng mua phải tối thiểu là 1');
    }

    if (params.idempotencyKey) {
      const existing = await this.prisma.order.findFirst({
        where: {
          botId: params.botId,
          idempotencyKey: params.idempotencyKey,
        },
      });
      if (existing) {
        return existing;
      }
    }

    const reservedUntil = new Date(
      Date.now() + this.reserveMinutes * 60 * 1000,
    );

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: {
          id: params.productId,
          botId: params.botId,
          isActive: true,
          isArchived: false,
        },
      });
      if (!product) {
        throw new NotFoundException(
          'Sản phẩm hiện tạm ngưng giao dịch hoặc không tồn tại',
        );
      }

      if (quantity > product.maxQuantityPerOrder) {
        throw new BadRequestException(
          `Số lượng tối đa mỗi đơn là ${product.maxQuantityPerOrder}`,
        );
      }

      const unitPriceVnd = product.priceVnd;
      const totalVnd = unitPriceVnd * BigInt(quantity);
      const orderCode = this.generateOrderCode(params.botId);

      const order = await tx.order.create({
        data: {
          botId: params.botId,
          orderCode,
          botUserId: params.botUserId,
          productId: product.id,
          productSnapshotJson: {
            name: product.name,
            priceVnd: Number(product.priceVnd),
            stockMode: product.stockMode,
            warrantyCode: product.warrantyCode,
            warrantyHours: product.warrantyHours,
          },
          quantity,
          unitPriceVnd,
          totalVnd,
          paymentMethod: params.paymentMethod ?? PaymentMethod.MANUAL_DEV,
          source: params.source ?? OrderSource.DIRECT,
          status: OrderStatus.PENDING_PAYMENT,
          reservedUntil,
          idempotencyKey: params.idempotencyKey ?? null,
        },
      });

      if (product.stockMode === StockMode.ACCOUNT_POOL) {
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
   * Manual / Dev confirmation endpoint (used while payment gateway is deferred to Phase 4).
   * Locks the order row, transitions RESERVED -> SOLD, marks DELIVERED, and enqueues delivery outbox.
   */
  async confirmManualPayment(orderId: bigint, actorId: bigint, note?: string) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
        SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE
      `);
      if (locked.length === 0) {
        throw new NotFoundException('Không tìm thấy đơn hàng');
      }

      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { product: true },
      });
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');

      if (order.status !== OrderStatus.PENDING_PAYMENT) {
        throw new BadRequestException(
          `Đơn hàng đang ở trạng thái ${order.status}, không thể xác nhận thanh toán`,
        );
      }

      const now = new Date();
      const snapshot = order.productSnapshotJson as {
        warrantyHours?: number;
        stockMode?: string;
      };
      const warrantyHours = Number(snapshot?.warrantyHours ?? 0);
      const warrantyExpiresAt =
        warrantyHours > 0
          ? new Date(now.getTime() + warrantyHours * 3600 * 1000)
          : null;

      let deliveredCredentials: string[] = [];

      if (order.product.stockMode === StockMode.ACCOUNT_POOL) {
        const reserved = await tx.productAccount.findMany({
          where: {
            orderId: order.id,
            status: AccountStatus.RESERVED,
          },
          orderBy: { id: 'asc' },
        });

        if (reserved.length !== order.quantity) {
          throw new ConflictException(
            `Số tài khoản đang giữ (${reserved.length}) không khớp số lượng đơn (${order.quantity})`,
          );
        }

        await tx.productAccount.updateMany({
          where: {
            id: { in: reserved.map((r) => r.id) },
            status: AccountStatus.RESERVED,
          },
          data: {
            status: AccountStatus.SOLD,
            soldAt: now,
            reservedUntil: null,
          },
        });

        deliveredCredentials = reserved.map((r) =>
          this.crypto.decrypt(r.credentialEncrypted),
        );
      } else if (order.product.infiniteContentEncrypted) {
        deliveredCredentials = [
          this.crypto.decrypt(order.product.infiniteContentEncrypted),
        ];
      }

      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.DELIVERED,
          paidAt: now,
          deliveredAt: now,
          warrantyExpiresAt,
          notes: note?.trim() || order.notes,
        },
      });

      await tx.jobOutbox.create({
        data: {
          botId: order.botId,
          lane: OutboxLane.TRANSACTIONAL,
          jobType: 'DELIVER_ORDER',
          payloadJson: {
            orderId: Number(order.id),
            orderCode: order.orderCode,
            botUserId: Number(order.botUserId),
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId,
          botId: order.botId,
          action: 'ORDER_CONFIRM_MANUAL',
          targetType: 'orders',
          targetId: String(order.id),
          metadataRedacted: {
            orderCode: order.orderCode,
            deliveredCount: deliveredCredentials.length,
            note: note ?? null,
          },
        },
      });

      return {
        order: updatedOrder,
        deliveredCount: deliveredCredentials.length,
      };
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

      if (order.status !== OrderStatus.PENDING_PAYMENT) {
        throw new BadRequestException(
          `Chỉ có thể huỷ đơn đang ở trạng thái PENDING_PAYMENT (hiện tại: ${order.status})`,
        );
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
        data: { status: OrderStatus.CANCELLED },
      });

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
          { id: bigint; status: string }[]
        >(Prisma.sql`
          SELECT id, status FROM orders WHERE id = ${item.id} FOR UPDATE SKIP LOCKED
        `);
        if (!locked || locked.status !== 'PENDING_PAYMENT') return;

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
          data: { status: OrderStatus.EXPIRED },
        });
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
