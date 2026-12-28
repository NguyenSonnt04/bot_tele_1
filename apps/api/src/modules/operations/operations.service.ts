import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertBotAccess } from '../../common/guards/bot-access';
import { publicAuditItem } from '../../common/audit/audit.service';

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  async listAuditLogs(actor: { id: bigint; isSuperAdmin: boolean }, params: {
    botId?: bigint;
    action?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }) {
    let scope: Prisma.AuditLogWhereInput = {};
    if (params.botId !== undefined) {
      await assertBotAccess(this.prisma, actor.id, params.botId, ['OWNER']);
      scope = { botId: params.botId };
    } else if (!actor.isSuperAdmin) {
      const owned = await this.prisma.botPermission.findMany({
        where: { adminUserId: actor.id, role: 'OWNER' },
        select: { botId: true },
      });
      if (!owned.length) throw new ForbiddenException('Bạn không có quyền xem nhật ký bot.');
      scope = { botId: { in: owned.map(({ botId }) => botId) } };
    }
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 30));

    const where: Prisma.AuditLogWhereInput = {
      ...scope,
      ...(params.action ? { action: params.action } : {}),
      ...(params.search?.trim()
        ? {
            OR: [
              {
                action: {
                  contains: params.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                targetType: {
                  contains: params.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                targetId: {
                  contains: params.search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                actor: {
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

    const [total, items, distinctActions] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          actor: { select: { id: true, username: true } },
          bot: { select: { id: true, name: true } },
        },
      }),
      this.prisma.auditLog.findMany({
        where: scope,
        distinct: ['action'],
        select: { action: true },
        orderBy: { action: 'asc' },
      }),
    ]);

    return {
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
      actions: distinctActions.map((a) => a.action),
      items: items.map(publicAuditItem),
    };
  }

  async getBroadcastSummary(botId: bigint, actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId, ['OWNER']);
    const [allActiveCount, blockedCount, buyersCount, campaigns] =
      await Promise.all([
        this.prisma.botUser.count({ where: { botId, isBlocked: false, adminBlocked: false } }),
        this.prisma.botUser.count({ where: { botId, OR: [{ isBlocked: true }, { adminBlocked: true }] } }),
        this.prisma.botUser.count({
          where: {
            botId,
            isBlocked: false, adminBlocked: false,
            orders: { some: { botId, status: OrderStatus.DELIVERED } },
          },
        }),
        this.prisma.$queryRaw<{
          batchId: string; text: string; audience: string; createdAt: Date;
          total: number; done: number; skipped: number; failed: number; pending: number;
        }[]>`
          WITH batches AS (
            SELECT COALESCE(payload_json->>'batchId', 'job-' || id) AS batch,
                   MAX(id) AS latest, COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE status = 'DONE' AND last_error IS NULL)::int AS done,
                   COUNT(*) FILTER (WHERE status = 'DONE' AND last_error IS NOT NULL)::int AS skipped,
                   COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
                   COUNT(*) FILTER (WHERE status IN ('PENDING', 'PROCESSING'))::int AS pending
            FROM job_outbox WHERE bot_id = ${botId} AND job_type = 'BROADCAST_MESSAGE'
            GROUP BY 1 ORDER BY latest DESC LIMIT 15
          )
          SELECT b.batch AS "batchId", LEFT(COALESCE(j.payload_json->>'text',''), 140) AS text,
                 COALESCE(j.payload_json->>'audience', 'ALL_ACTIVE') AS audience, j.created_at AS "createdAt",
                 b.total, b.done, b.skipped, b.failed, b.pending
          FROM batches b JOIN job_outbox j ON j.id = b.latest ORDER BY b.latest DESC
        `,
      ]);

    return {
      recipients: {
        allActiveCount,
        buyersCount,
        blockedCount,
      },
      campaigns,
    };
  }

  async enqueueBroadcast(
    actorId: bigint,
    dto: {
      botId: bigint;
      text: string;
      audience: 'ALL_ACTIVE' | 'BUYERS_ONLY';
      buttonLabel?: string;
      buttonUrl?: string;
    },
  ) {
    await assertBotAccess(this.prisma, actorId, dto.botId, ['OWNER']);
    const text = dto.text.trim();
    if (!text) {
      throw new BadRequestException('Nội dung tin nhắn không được để trống');
    }

    const buttonLabel = dto.buttonLabel?.trim() || undefined;
    const buttonUrl = dto.buttonUrl?.trim() || undefined;
    if (buttonUrl && !/^https?:\/\//i.test(buttonUrl)) {
      throw new BadRequestException(
        'Đường dẫn nút phải bắt đầu bằng https:// hoặc http://',
      );
    }

    if ([...text].length > 4096) throw new BadRequestException('Tin nhắn không được vượt quá 4.096 ký tự.');
    const batchId = 'BC-' + randomUUID();
    const payload = JSON.stringify({ batchId, audience: dto.audience, text,
      ...(buttonLabel && buttonUrl ? { buttonLabel, buttonUrl } : {}) });
    const queuedCount = await this.prisma.$transaction(async tx => {
      const buyers = dto.audience === 'BUYERS_ONLY' ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM orders o WHERE o.bot_id = u.bot_id AND o.bot_user_id = u.id AND o.status = 'DELIVERED'
      )` : Prisma.empty;
      const count = await tx.$executeRaw`
        INSERT INTO job_outbox (bot_id, lane, job_type, payload_json, updated_at)
        SELECT u.bot_id, 'BROADCAST', 'BROADCAST_MESSAGE',
               ${payload}::jsonb || jsonb_build_object('botUserId', u.id::text), NOW() AT TIME ZONE 'UTC'
        FROM bot_users u
        WHERE u.bot_id = ${dto.botId} AND NOT u.is_blocked AND NOT u.admin_blocked ${buyers}
      `;
      if (!count) throw new BadRequestException('Không có khách hàng nào phù hợp đối tượng nhận để gửi tin.');
      await tx.auditLog.create({ data: {
        actorId, botId: dto.botId, action: 'BROADCAST_SEND', targetType: 'job_outbox', targetId: batchId,
        metadataRedacted: { audience: dto.audience, queuedCount: count },
      } });
      return count;
    });

    return {
      batchId,
      queuedCount,
      message: `Đã đưa ${queuedCount} tin nhắn vào hàng đợi Broadcast (tự chống rate-limit Telegram).`,
    };
  }
}
