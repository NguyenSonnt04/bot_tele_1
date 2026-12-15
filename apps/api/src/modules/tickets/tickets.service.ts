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
        orderBy: [{ isUrgent: 'desc' }, { updatedAt: 'desc' }],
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

  async getById(ticketId: bigint, actorId: bigint) {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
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
          include: {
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
                searchHint: true,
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

    if (ticket.hasUnreadCustomerMsg) {
      await this.prisma.ticket.update({
        where: { id: ticketId },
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
          searchHint: a.searchHint,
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

  async replyAsAdmin(ticketId: bigint, actorId: bigint, content: string) {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
    });
    if (!ticket) throw new NotFoundException('Không tìm thấy ticket');

    await assertBotAccess(this.prisma, actorId, ticket.botId, supportRoles);
    const trimmed = content.trim();
    if (!trimmed) throw new BadRequestException('Nội dung phản hồi không được rỗng');

    return this.prisma.$transaction(async (tx) => {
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
          hasUnreadCustomerMsg: false,
        },
      });

      await tx.jobOutbox.create({
        data: {
          botId: ticket.botId,
          lane: OutboxLane.TRANSACTIONAL,
          jobType: 'TICKET_ADMIN_REPLY',
          payloadJson: {
            ticketId: Number(ticket.id),
            botUserId: Number(ticket.botUserId),
            content: trimmed,
          },
        },
      });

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
      const ticket = await tx.ticket.findUnique({
        where: { id: ticketId },
        include: { order: { include: { product: true } } },
      });
      if (!ticket) throw new NotFoundException('Không tìm thấy ticket');

      await assertBotAccess(tx, actorId, ticket.botId, supportRoles);
      if (ticket.order.status !== 'DELIVERED') throw new BadRequestException('Đơn hàng chưa giao thành công.');
      if (ticket.order.product.stockMode !== StockMode.ACCOUNT_POOL) {
        throw new BadRequestException('Sản phẩm kho vô hạn không dùng đổi tài khoản 1-1');
      }

      const oldAccount = await tx.productAccount.findFirst({
        where: {
          id: oldAccountId,
          orderId: ticket.orderId,
          status: { in: [AccountStatus.SOLD, AccountStatus.WARRANTY_REPLACED] },
        },
      });
      if (!oldAccount) {
        throw new BadRequestException(
          'Tài khoản cũ không thuộc đơn này hoặc đã được cách ly trước đó',
        );
      }

      const picked = await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
        WITH picked AS (
          SELECT id
          FROM product_accounts
          WHERE bot_id = ${ticket.botId}
            AND product_id = ${ticket.order.productId}
            AND status = 'AVAILABLE'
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

      await tx.productAccount.update({
        where: { id: oldAccount.id },
        data: {
          status: AccountStatus.DEFECTIVE,
          defectReason: trimmedReason,
        },
      });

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
            ticketId: Number(ticket.id),
            orderId: Number(ticket.orderId),
            orderCode: ticket.order.orderCode,
            botUserId: Number(ticket.botUserId),
            newAccountId: Number(newAccountId),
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
            orderId: Number(ticket.orderId),
            oldAccountId: Number(oldAccount.id),
            newAccountId: Number(newAccountId),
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
