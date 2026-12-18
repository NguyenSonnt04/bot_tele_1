import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { OrderStatus, OutboxLane, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { assertBotAccess } from '../../common/guards/bot-access';

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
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
      items,
    };
  }

  async getBroadcastSummary(botId: bigint, actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId, ['OWNER']);
    const [allActiveCount, blockedCount, buyersCount, recentJobs] =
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
        this.prisma.jobOutbox.findMany({
          where: { botId, jobType: 'BROADCAST_MESSAGE' },
          orderBy: { id: 'desc' },
          take: 500,
          select: {
            id: true,
            status: true,
            payloadJson: true,
            createdAt: true,
          },
        }),
      ]);

    const batchMap = new Map<
      string,
      {
        batchId: string;
        text: string;
        audience: string;
        createdAt: Date;
        total: number;
        done: number;
        pending: number;
        failed: number;
      }
    >();

    for (const job of recentJobs) {
      const p = (job.payloadJson ?? {}) as Record<string, unknown>;
      const batchId = String(p.batchId ?? `job-${job.id}`);
      const existing = batchMap.get(batchId) ?? {
        batchId,
        text: String(p.text ?? '').slice(0, 140),
        audience: String(p.audience ?? 'ALL_ACTIVE'),
        createdAt: job.createdAt,
        total: 0,
        done: 0,
        pending: 0,
        failed: 0,
      };
      existing.total += 1;
      if (job.status === 'DONE') existing.done += 1;
      else if (job.status === 'FAILED') existing.failed += 1;
      else existing.pending += 1;
      batchMap.set(batchId, existing);
    }

    return {
      recipients: {
        allActiveCount,
        buyersCount,
        blockedCount,
      },
      campaigns: Array.from(batchMap.values()).slice(0, 15),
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

    const targets = await this.prisma.botUser.findMany({
      where: {
        botId: dto.botId,
        isBlocked: false, adminBlocked: false,
        ...(dto.audience === 'BUYERS_ONLY'
        ? { orders: { some: { botId: dto.botId, status: OrderStatus.DELIVERED } } }
          : {}),
      },
      select: { id: true },
    });

    if (targets.length === 0) {
      throw new BadRequestException(
        'Không có khách hàng nào phù hợp đối tượng nhận để gửi tin.',
      );
    }

    const batchId = `BC-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`;

    await this.prisma.jobOutbox.createMany({
      data: targets.map((u) => ({
        botId: dto.botId,
        lane: OutboxLane.BROADCAST,
        jobType: 'BROADCAST_MESSAGE',
        payloadJson: {
          batchId,
          audience: dto.audience,
          botUserId: Number(u.id),
          text,
          ...(buttonLabel && buttonUrl ? { buttonLabel, buttonUrl } : {}),
        },
      })),
    });

    await this.audit.log({
      actorId,
      botId: dto.botId,
      action: 'BROADCAST_SEND',
      targetType: 'job_outbox',
      targetId: batchId,
      metadataRedacted: {
        audience: dto.audience,
        queuedCount: targets.length,
        preview: text.slice(0, 80),
      },
    });

    return {
      batchId,
      queuedCount: targets.length,
      message: `Đã đưa ${targets.length} tin nhắn vào hàng đợi Broadcast (tự chống rate-limit Telegram).`,
    };
  }
}
