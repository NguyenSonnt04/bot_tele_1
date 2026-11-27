import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditInput {
  actorId?: bigint | null;
  botId?: bigint | null;
  action: string;
  targetType: string;
  targetId?: string | number | bigint | null;
  metadataRedacted?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(input: AuditInput): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        botId: input.botId ?? null,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId != null ? String(input.targetId) : null,
        metadataRedacted: input.metadataRedacted,
        ipAddress: input.ipAddress ?? null,
      },
    });
  }
}
