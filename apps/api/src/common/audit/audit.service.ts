import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// General audit feeds must not expose encrypted snapshots or legacy references
// that predate the bot-scoped candidate filter. Keep the stored evidence intact.
export function publicAuditItem<T extends { action: string; metadataRedacted: Prisma.JsonValue }>(item: T) {
  const metadata = item.metadataRedacted;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return item;
  const { templateEncrypted: _private, ...visible } = metadata;
  if (item.action === 'BANK_TRANSFER_REVIEW') delete visible.candidateIds;
  return { ...item, metadataRedacted: visible };
}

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
