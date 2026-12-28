import { customerOrders } from '../orders/sales-filter';
import { assertNotRefunding } from '../orders/pending-refund';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  OutboxLane,
  Prisma,
  StockMode,
  TicketSenderType,
  TicketStatus,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertBotAccess, supportRoles } from '../../common/guards/bot-access';
import { CryptoService } from '../../common/crypto/crypto.service';

@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async list(actorId: bigint, params: {
    botId: bigint;
    status?: TicketStatus;
    isUrgent?: boolean;
    unread?: boolean;
    page?: number;
    pageSize?: number;
  }) {
    await assertBotAccess(this.prisma, actorId, params.botId, supportRoles);
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 30));

    const where: Prisma.TicketWhereInput = {
      botId: params.botId,
      ...(params.status ? { status: params.status } : {}),
      ...(params.isUrgent !== undefined
        ? { isUrgent: params.isUrgent, status: { not: TicketStatus.CLOSED } }
        : {}),
      ...(params.unread !== undefined
        ? {
            hasUnreadCustomerMsg: params.unread,
            status: { not: TicketStatus.CLOSED },
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.ticket.count({ where }),
      this.prisma.ticket.findMany({
        where,
        orderBy: [{ isUrgent: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }],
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
          order: {
            select: {
              id: true,
              orderCode: true,
              warrantyExpiresAt: true,
              product: { select: { id: true, name: true, warrantyCode: true } },
            },
          },
          _count: { select: { messages: true } },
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
      items: items.map((t) => ({
        ...t,
        botUser: {
          ...t.botUser,
          telegramUserId: t.botUser.telegramUserId.toString(),
        },
      })),
    };
  }

  async listNotifications(actorId: bigint, botId: bigint, unreadOnly: boolean) {
    await assertBotAccess(this.prisma, actorId, botId, supportRoles);

    return this.prisma.$transaction(async (tx) => {
      const recentTickets = await tx.ticketMessage.groupBy({
        by: ['ticketId'],
        where: {
          senderType: TicketSenderType.CUSTOMER,
          ticket: {
            botId,
            ...(unreadOnly && {
              hasUnreadCustomerMsg: true,
              status: { not: TicketStatus.CLOSED },
            }),
          },
        },
        orderBy: [{ _max: { createdAt: 'desc' } }, { ticketId: 'desc' }],
        take: 20,
      });
      if (!recentTickets.length) return { items: [] };

      const tickets = await tx.ticket.findMany({
        where: { id: { in: recentTickets.map(({ ticketId }) => ticketId) } },
        select: {
          id: true,
          hasUnreadCustomerMsg: true,
          status: true,
          botUser: { select: { firstName: true, username: true } },
          order: { select: { orderCode: true } },
          messages: {
            where: { senderType: TicketSenderType.CUSTOMER },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 2,
            select: { content: true, createdAt: true },
          },
        },
      });
      const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));

      return {
        items: recentTickets.flatMap(({ ticketId }) => {
          const ticket = byId.get(ticketId);
          const message = ticket?.messages[0];
          if (!ticket || !message) return [];

          return [{
            ticketId: ticket.id.toString(),
            orderCode: ticket.order.orderCode,
            customerName: ticket.botUser.firstName?.trim()
              || (ticket.botUser.username ? `@${ticket.botUser.username}` : 'Khách hàng'),
            kind: ticket.messages.length > 1 ? 'CUSTOMER_MESSAGE' : 'NEW_REQUEST',
            preview: message.content.trim().replace(/\s+/g, ' ').slice(0, 180),
            sentAt: message.createdAt,
            unread: ticket.hasUnreadCustomerMsg && ticket.status !== TicketStatus.CLOSED,
          }];
        }),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async getById(ticketId: bigint, actorId: bigint, botId?: bigint) {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId, botId },
      include: {
        botUser: {
          select: {
            id: true,
            telegramUserId: true,
            username: true,
            firstName: true,
          },
        },
        order: {
          select: {
            id: true,
            orderCode: true,
            status: true,
            warrantyExpiresAt: true,
            product: {
              select: {
                id: true,
                name: true,
                stockMode: true,
                warrantyCode: true,
                availableCount: true,
              },
            },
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
          },
        },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            senderAdmin: { select: { id: true, username: true } },
          },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Không tìm thấy ticket');
    await assertBotAccess(this.prisma, actorId, ticket.botId, supportRoles);

    const deliveries = await this.warrantyDeliveries(this.prisma, ticket.botId, ticket.orderId);
    if (ticket.hasUnreadCustomerMsg) {
      await this.prisma.ticket.updateMany({
        where: { id: ticketId, updatedAt: ticket.updatedAt },
        data: { hasUnreadCustomerMsg: false },
      });
    }

    return {
      ...ticket,
      hasUnreadCustomerMsg: false,
      botUser: {
        ...ticket.botUser,
        telegramUserId: ticket.botUser.telegramUserId.toString(),
      },
      order: {
        ...ticket.order,
        accounts: ticket.order.accounts.map((a) => ({
          id: a.id,
          status: a.status,
          warrantyDelivery: deliveries.get(String(a.id)) ?? null,
          maskedCredential: this.crypto.maskCredential(
            this.crypto.decrypt(a.credentialEncrypted),
          ),
          defectReason: a.defectReason,
          replacedFromId: a.replacedFromId,
          soldAt: a.soldAt,
        })),
      },
    };
  }

  async createCustomerTicket(params: {
    botId: bigint;
    botUserId: bigint;
    orderId: bigint;
    subject: string;
    message: string;
  }) {
    const order = await this.prisma.order.findFirst({
      where: {
        ...customerOrders,
        id: params.orderId,
        botId: params.botId,
        botUserId: params.botUserId,
      },
    });
    if (!order) {
      throw new NotFoundException('Không tìm thấy đơn hàng của bạn');
    }

    return this.prisma.ticket.create({
      data: {
        botId: params.botId,
        orderId: order.id,
        botUserId: params.botUserId,
        subject: params.subject.trim(),
        status: TicketStatus.NEED_REPLY,
        hasUnreadCustomerMsg: true,
        messages: {
          create: {
            senderType: TicketSenderType.CUSTOMER,
            content: params.message.trim(),
          },
        },
      },
    });
  }

  async replyAsAdmin(ticketId: bigint, actorId: bigint, content: string, requestId?: string, botId?: bigint) {
    const trimmed = content.trim();
    if (!trimmed) throw new BadRequestException('Nội dung phản hồi không được rỗng');

    return this.prisma.$transaction(async (tx) => {
      if (requestId) {
        await tx.$queryRaw`SELECT 1::int FROM pg_advisory_xact_lock(hashtextextended(${'ticket-reply/' + requestId}, 0))`;
      }
      const ticket = await tx.ticket.findUnique({ where: { id: ticketId, botId } });
      if (!ticket) throw new NotFoundException('Không tìm thấy ticket');
      await assertBotAccess(tx, actorId, ticket.botId, supportRoles);
      if (requestId) {
        const replay = await tx.auditLog.findFirst({
          where: { botId: ticket.botId, action: 'TICKET_ADMIN_REPLY', targetType: 'ticket_messages',
            metadataRedacted: { path: ['requestId'], equals: requestId } },
          select: { targetId: true },
        });
        if (replay) {
          const message = replay.targetId && await tx.ticketMessage.findUnique({
            where: { id: BigInt(replay.targetId), ticketId, senderAdminId: actorId, senderType: TicketSenderType.ADMIN },
          });
          if (!message || message.content !== trimmed) {
            throw new ConflictException('Mã yêu cầu đã được dùng cho phản hồi khác.');
          }
          return { ticket, message };
        }
      }
      const msg = await tx.ticketMessage.create({
        data: {
          ticketId,
          senderType: TicketSenderType.ADMIN,
          senderAdminId: actorId,
          content: trimmed,
        },
      });

      const updated = await tx.ticket.update({
        where: { id: ticketId },
        data: {
          status: TicketStatus.WAITING_CUSTOMER,
          closedAt: null,
          hasUnreadCustomerMsg: false,
        },
      });

      await tx.jobOutbox.create({
        data: {
          botId: ticket.botId,
          lane: OutboxLane.TRANSACTIONAL,
          jobType: 'TICKET_ADMIN_REPLY',
          payloadJson: {
            ticketId: String(ticket.id),
            messageId: String(msg.id),
            botUserId: String(ticket.botUserId),
            content: trimmed,
          },
        },
      });

      if (requestId) {
        await tx.auditLog.create({ data: {
          botId: ticket.botId, actorId, action: 'TICKET_ADMIN_REPLY', targetType: 'ticket_messages',
          targetId: String(msg.id), metadataRedacted: { ticketId: String(ticketId), requestId },
        } });
      }
      return { ticket: updated, message: msg };
    });
  }

  async updateTicket(
    ticketId: bigint,
    dto: { status?: TicketStatus; isUrgent?: boolean },
    actorId: bigint,
  ) {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
    });
    if (!ticket) throw new NotFoundException('Không tìm thấy ticket');

    await assertBotAccess(this.prisma, actorId, ticket.botId, supportRoles);
    return this.prisma.ticket.update({
      where: { id: ticketId },
      data: {
        ...(dto.status !== undefined
          ? {
              status: dto.status,
              closedAt: dto.status === TicketStatus.CLOSED ? new Date() : null,
            }
          : {}),
        ...(dto.isUrgent !== undefined ? { isUrgent: dto.isUrgent } : {}),
      },
    });
  }

  private async warrantyDeliveries(db: Prisma.TransactionClient, botId: bigint, orderId: bigint) {
    const jobs = await db.jobOutbox.findMany({
      where: {
        botId, jobType: 'DELIVER_WARRANTY_SWAP',
        OR: [
          { payloadJson: { path: ['orderId'], equals: String(orderId) } },
          { payloadJson: { path: ['orderId'], equals: Number(orderId) } },
        ],
      },
      orderBy: { id: 'desc' },
      select: { id: true, status: true, payloadJson: true },
    });
    const latest = new Map<string, { jobId: string; ticketId: string; status: string }>();
    for (const job of jobs) {
      const data = job.payloadJson as Prisma.JsonObject;
      const account = String(data.newAccountId);
      // Any live send takes precedence over historical failures.
      if (!latest.has(account) || job.status === 'PENDING' || job.status === 'PROCESSING') {
        latest.set(account, { jobId: String(job.id), ticketId: String(data.ticketId), status: job.status });
      }
    }
    return latest;
  }

  private async lockWarrantyTicket(tx: Prisma.TransactionClient, ticketId: bigint, actorId: bigint) {
    // Serialize refunds, replacements on different tickets and delivery retries.
    await tx.$queryRaw`
      SELECT o.id FROM orders o JOIN tickets t ON t.order_id = o.id
      WHERE t.id = ${ticketId} FOR UPDATE OF o, t
    `;
    const ticket = await tx.ticket.findUnique({
      where: { id: ticketId },
      include: { order: { include: { product: { select: { stockMode: true } } } } },
    });
    if (!ticket) throw new NotFoundException('Không tìm thấy ticket');
    await assertBotAccess(tx, actorId, ticket.botId, supportRoles);
    if (ticket.status === TicketStatus.CLOSED) throw new ConflictException('Yêu cầu đã đóng.');
    if (ticket.order.botId !== ticket.botId || ticket.order.botUserId !== ticket.botUserId) {
      throw new ConflictException('Đơn hàng không khớp với yêu cầu.');
    }
    if (ticket.order.status !== 'DELIVERED') throw new BadRequestException('Đơn hàng chưa giao thành công.');
    await assertNotRefunding(tx, ticket.orderId);
    const snapshot = ticket.order.productSnapshotJson as { stockMode?: StockMode };
    if ((snapshot.stockMode ?? ticket.order.product.stockMode) !== StockMode.ACCOUNT_POOL) {
      throw new BadRequestException('Chỉ tài khoản kho nội bộ mới có thể đổi 1-1.');
    }
    return ticket;
  }

  async retryWarranty(ticketId: bigint, jobId: bigint, actorId: bigint) {
    return this.prisma.$transaction(async tx => {
      const ticket = await this.lockWarrantyTicket(tx, ticketId, actorId);
      const { botId, botUserId, orderId, order } = ticket;
      const deliveries = await this.warrantyDeliveries(tx, botId, orderId);
      const accountId = [...deliveries].find(([, delivery]) =>
        delivery.ticketId === String(ticketId) && delivery.jobId === String(jobId) && delivery.status === 'FAILED',
      )?.[0];
      if (!accountId || !/^[1-9]\d{0,18}$/.test(accountId) || !await tx.productAccount.findFirst({
        where: { id: BigInt(accountId), botId, orderId, productId: order.productId, status: 'WARRANTY_REPLACED' },
        select: { id: true },
      })) throw new ConflictException('Lần gửi đã được xử lý hoặc tài khoản không còn thuộc đơn.');
      // The original swap already established entitlement, even if the warranty has since expired.
      await tx.botUser.updateMany({ where: { id: botUserId, botId, isBlocked: true }, data: { isBlocked: false } });
      const job = await tx.jobOutbox.create({ data: {
        botId, jobType: 'DELIVER_WARRANTY_SWAP', lane: OutboxLane.TRANSACTIONAL,
        payloadJson: {
          ticketId: String(ticketId), orderId: String(orderId), orderCode: order.orderCode,
          botUserId: String(botUserId), newAccountId: accountId,
        },
      } });
      await tx.ticketMessage.create({ data: {
        ticketId, senderType: 'SYSTEM', senderAdminId: actorId,
        content: `Đã yêu cầu gửi lại tài khoản bảo hành #${accountId} qua Telegram.`,
      } });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'WARRANTY_RETRY_DELIVERY', targetType: 'tickets', targetId: String(ticketId),
        metadataRedacted: { orderId: String(orderId), accountId, failedJobId: String(jobId), jobId: String(job.id) },
      } });
      return { queued: true };
    });
  }

  /**
   * 1-1 Warranty Replacement:
   * Marks old SOLD/WARRANTY_REPLACED account as DEFECTIVE, picks 1 AVAILABLE account via SKIP LOCKED
   * as WARRANTY_REPLACED linked to the same order, logs audit & enqueues Telegram delivery.
   */
  async swapWarrantyAccount(
    ticketId: bigint,
    oldAccountId: bigint,
    reason: string,
    actorId: bigint,
  ) {
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      throw new BadRequestException('Bắt buộc nhập lý do lỗi khi đổi bảo hành');
    }

    return this.prisma.$transaction(async (tx) => {
      const ticket = await this.lockWarrantyTicket(tx, ticketId, actorId);
      // The snapshot establishes entitlement. Only the current private pool can supply a replacement.
      const pool = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM products WHERE id = ${ticket.order.productId}
          AND bot_id = ${ticket.botId} AND stock_mode = 'ACCOUNT_POOL' FOR UPDATE
      `;
      if (!pool.length) throw new ConflictException('Sản phẩm đã đổi loại kho. Hãy kiểm tra nguồn tài khoản bảo hành.');
      const oldAccount = await tx.productAccount.findFirst({
        where: {
          id: oldAccountId,
          botId: ticket.botId,
          productId: ticket.order.productId,
          orderId: ticket.orderId,
          status: { in: [AccountStatus.SOLD, AccountStatus.WARRANTY_REPLACED] },
        },
        select: { id: true, status: true, soldAt: true },
      });
      if (!oldAccount) {
        throw new BadRequestException(
          'Tài khoản cũ không thuộc đơn này hoặc đã được cách ly trước đó',
        );
      }

      const { warrantyExpiresAt, deliveredAt } = ticket.order;
      if (warrantyExpiresAt && warrantyExpiresAt <= new Date()) {
        // A timely claim survives a delay by support. A payment inquiry before
        // delivery or a claim for a previous replacement cannot extend coverage.
        const start = new Date(Math.max(deliveredAt?.getTime() ?? 0, oldAccount.soldAt?.getTime() ?? 0));
        const claim = await tx.ticketMessage.findFirst({
          where: {
            ticketId, senderType: TicketSenderType.CUSTOMER,
            createdAt: { gte: start, lt: warrantyExpiresAt },
          },
          select: { id: true },
        });
        if (!claim) throw new ConflictException('Đã hết hạn bảo hành và không có yêu cầu trong hạn cho tài khoản này.');
      }
      if (oldAccount.status === AccountStatus.WARRANTY_REPLACED) {
        const delivery = (await this.warrantyDeliveries(tx, ticket.botId, ticket.orderId)).get(String(oldAccountId));
        if (delivery?.status === 'FAILED') {
          throw new ConflictException('Lần gửi trước thất bại. Hãy gửi lại tài khoản đã cấp từ ticket #' + delivery.ticketId + '.');
        }
        if (delivery && delivery.status !== 'DONE') throw new ConflictException('Tài khoản đổi đang được gửi cho khách.');
        if (!oldAccount.soldAt || !await tx.ticketMessage.findFirst({
          where: { ticketId, senderType: 'CUSTOMER', createdAt: { gt: oldAccount.soldAt } }, select: { id: true },
        })) throw new ConflictException('Cần phản hồi mới của khách về tài khoản vừa đổi.');
      }
      const claimed = await tx.productAccount.updateMany({
        where: { id: oldAccountId, orderId: ticket.orderId, status: oldAccount.status },
        data: { status: AccountStatus.DEFECTIVE, defectReason: trimmedReason },
      });
      if (!claimed.count) throw new ConflictException('Tài khoản đã được thay đổi.');

      const picked = await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
        WITH picked AS (
          SELECT id
          FROM product_accounts
          WHERE bot_id = ${ticket.botId}
            AND product_id = ${ticket.order.productId}
            AND status = 'AVAILABLE'
            AND order_id IS NULL AND partner_order_id IS NULL AND sold_at IS NULL
            AND replaced_from_id IS NULL AND reserved_until IS NULL
          ORDER BY id ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE product_accounts pa
        SET status = 'WARRANTY_REPLACED',
            order_id = ${ticket.orderId},
            replaced_from_id = ${oldAccount.id},
            sold_at = NOW(),
            updated_at = NOW()
        FROM picked
        WHERE pa.id = picked.id
        RETURNING pa.id
      `);

      if (picked.length === 0) {
        throw new ConflictException(
          'Kho sản phẩm hiện đã hết tài khoản AVAILABLE để cấp đổi bảo hành',
        );
      }

      const newAccountId = picked[0].id;

      await tx.ticketMessage.create({
        data: {
          ticketId: ticket.id,
          senderType: TicketSenderType.SYSTEM,
          senderAdminId: actorId,
          content: `Đã đổi bảo hành 1-1: cách ly tài khoản #${oldAccount.id} (Lý do: ${trimmedReason}) → cấp tài khoản mới #${newAccountId}.`,
        },
      });

      await tx.ticket.update({
        where: { id: ticket.id },
        data: {
          status: TicketStatus.WAITING_CUSTOMER,
          hasUnreadCustomerMsg: false,
        },
      });

      await tx.jobOutbox.create({
        data: {
          botId: ticket.botId,
          lane: OutboxLane.TRANSACTIONAL,
          jobType: 'DELIVER_WARRANTY_SWAP',
          payloadJson: {
            ticketId: String(ticket.id),
            orderId: String(ticket.orderId),
            orderCode: ticket.order.orderCode,
            botUserId: String(ticket.botUserId),
            newAccountId: String(newAccountId),
          },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId,
          botId: ticket.botId,
          action: 'WARRANTY_SWAP_ACCOUNT',
          targetType: 'tickets',
          targetId: String(ticket.id),
          metadataRedacted: {
            orderId: String(ticket.orderId),
            oldAccountId: String(oldAccount.id),
            newAccountId: String(newAccountId),
            reason: trimmedReason,
          },
        },
      });

      return {
        swapped: true,
        oldAccountId: oldAccount.id,
        newAccountId,
      };
    });
  }
}
