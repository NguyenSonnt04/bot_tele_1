import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AdminRole, Prisma } from '@prisma/client';
import { normalizeBillingCycle, PlanCode } from '@bot/shared';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { PlanService } from '../../common/plan/plan.service';
import { assertBotAccess } from '../../common/guards/bot-access';
import { isPublishedPassword } from '../../common/admin-security';

export interface BotPermissionInput {
  botId: number;
  role: AdminRole;
}

function staffPermission(botId: bigint): Prisma.BotPermissionWhereInput {
  return { botId, role: { not: 'OWNER' }, adminUser: { isSuperAdmin: false } };
}

const staffSelect = (botId?: bigint) => ({
  id: true,
  username: true,
  isSuperAdmin: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  ...(botId === undefined ? { canOwnBots: true, planCode: true } : {}),
  permissions: {
    where: botId === undefined ? undefined : staffPermission(botId),
    include: { bot: { select: { id: true, name: true, username: true } } },
    orderBy: { botId: 'asc' as const },
  },
}) satisfies Prisma.AdminUserSelect;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly planService?: PlanService,
  ) {}

  private ensureSuperAdmin(admin: { isSuperAdmin: boolean }) {
    if (!admin.isSuperAdmin) {
      throw new ForbiddenException(
        'Chỉ Super Admin mới có quyền quản lý tài khoản toàn hệ thống.',
      );
    }
  }

  private async authorize(actor: { id: bigint; isSuperAdmin: boolean }, botId?: bigint) {
    if (botId === undefined) return this.ensureSuperAdmin(actor);
    await assertBotAccess(this.prisma, actor.id, botId, ['OWNER']);
  }

  private scopedRole(botId: bigint, permissions?: BotPermissionInput[]) {
    const permission = permissions?.[0];
    if (permissions?.length !== 1 || !permission ||
        BigInt(permission.botId) !== botId || permission.role === 'OWNER') {
      throw new ForbiddenException('Chỉ được cấp một vai trò nhân viên trên bot đang quản lý.');
    }
    return permission.role;
  }

  async list(actor: { id: bigint; isSuperAdmin: boolean }, botId?: bigint) {
    await this.authorize(actor, botId);
    return this.prisma.adminUser.findMany({
      where: botId === undefined ? undefined : { permissions: { some: staffPermission(botId) } },
      orderBy: { id: 'asc' },
      select: staffSelect(botId),
    });
  }

  async grant(actor: { id: bigint; isSuperAdmin: boolean }, botId: bigint, username: string, role: AdminRole) {
    await this.authorize(actor, botId);
    if (role === 'OWNER') throw new ForbiddenException('Chỉ được cấp vai trò nhân viên.');
    const staff = await this.prisma.adminUser.findFirst({
      where: {
        username: username.trim(), isActive: true, isSuperAdmin: false, canOwnBots: false,
        permissions: { none: { role: 'OWNER' } },
      },
      select: { id: true },
    });
    if (!staff) throw new NotFoundException('Không tìm thấy tài khoản nhân viên đang hoạt động.');
    if (!actor.isSuperAdmin) await this.planService?.assertCanCreateStaff(actor.id, staff.id);
    const result = await this.prisma.botPermission.createMany({
      data: { botId, adminUserId: staff.id, role },
      skipDuplicates: true,
    });
    if (!result.count) throw new ConflictException('Nhân viên đã có quyền trên bot này.');
    await this.audit.log({
      actorId: actor.id, botId, action: 'STAFF_GRANT', targetType: 'admin_users',
      targetId: staff.id, metadataRedacted: { role },
    });
    return { id: staff.id, botId, role };
  }

  async create(
    actor: { id: bigint; isSuperAdmin: boolean },
    dto: {
      username: string;
      password: string;
      isSuperAdmin?: boolean;
      isActive?: boolean;
      canOwnBots?: boolean;
      planCode?: PlanCode;
      permissions?: BotPermissionInput[];
    },
    botId?: bigint,
  ) {
    await this.authorize(actor, botId);
    if (botId !== undefined) {
      if (dto.isSuperAdmin !== undefined || dto.isActive !== undefined ||
          dto.canOwnBots !== undefined || dto.planCode !== undefined) {
        throw new ForbiddenException('Cài đặt tài khoản toàn hệ thống cần quyền Super Admin.');
      }
      this.scopedRole(botId, dto.permissions);
    }
    if (!actor.isSuperAdmin) await this.planService?.assertCanCreateStaff(actor.id);

    const username = dto.username.trim();
    if (!username || username.length < 3) {
      throw new BadRequestException('Tên đăng nhập tối thiểu 3 ký tự');
    }
    if (!dto.password || dto.password.length < 6) {
      throw new BadRequestException('Mật khẩu tối thiểu 6 ký tự');
    }

    if (isPublishedPassword(dto.password.trim()) || Buffer.byteLength(dto.password) > 72) {
      throw new BadRequestException('Chọn mật khẩu riêng, tối đa 72 byte.');
    }
    const exists = await this.prisma.adminUser.findUnique({
      where: { username },
    });
    if (exists) {
      throw new ConflictException(`Tài khoản "${username}" đã tồn tại`);
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const dedupedPerms = new Map<number, AdminRole>();
    for (const p of dto.permissions ?? []) {
      dedupedPerms.set(Number(p.botId), p.role);
    }

    const created = await this.prisma.adminUser.create({
      data: {
        username,
        passwordHash,
        isSuperAdmin: Boolean(dto.isSuperAdmin),
        isActive: dto.isActive ?? true,
        canOwnBots: dto.canOwnBots ?? false,
        planCode: dto.planCode ?? undefined,
        permissions: {
          create: Array.from(dedupedPerms.entries()).map(([botId, role]) => ({
            botId: BigInt(botId),
            role,
          })),
        },
      },
      select: staffSelect(botId),
    });

    await this.audit.log({
      actorId: actor.id,
      botId,
      action: 'STAFF_CREATE',
      targetType: 'admin_users',
      targetId: created.id,
      metadataRedacted: {
        username: created.username,
        isSuperAdmin: created.isSuperAdmin,
        botCount: created.permissions.length,
      },
    });

    return created;
  }

  async update(
    actor: { id: bigint; isSuperAdmin: boolean },
    staffId: bigint,
    dto: {
      password?: string;
      isSuperAdmin?: boolean;
      isActive?: boolean;
      canOwnBots?: boolean;
      planCode?: PlanCode;
      permissions?: BotPermissionInput[];
    },
    botId?: bigint,
  ) {
    await this.authorize(actor, botId);
    if (botId !== undefined) {
      if (dto.password !== undefined || dto.isSuperAdmin !== undefined ||
          dto.isActive !== undefined || dto.canOwnBots !== undefined || dto.planCode !== undefined) {
        throw new ForbiddenException('Chủ bot chỉ được đổi vai trò nhân viên trên bot đang quản lý.');
      }
      const role = this.scopedRole(botId, dto.permissions);
      const result = await this.prisma.botPermission.updateMany({
        where: { ...staffPermission(botId), adminUserId: staffId },
        data: { role },
      });
      if (!result.count) throw new ForbiddenException('Nhân viên nằm ngoài phạm vi bot.');
      await this.audit.log({
        actorId: actor.id, botId, action: 'STAFF_UPDATE', targetType: 'admin_users',
        targetId: staffId, metadataRedacted: { role },
      });
      return { id: staffId, botId, role };
    }

    const existing = await this.prisma.adminUser.findUnique({
      where: { id: staffId },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy tài khoản nhân sự');
    }

    if (existing.id === actor.id) {
      if (dto.isActive === false) {
        throw new BadRequestException('Không thể tự khoá tài khoản đang đăng nhập');
      }
      if (dto.isSuperAdmin === false) {
        throw new BadRequestException(
          'Không thể tự hạ quyền SuperAdmin của chính mình',
        );
      }
    }

    let passwordHash: string | undefined;
    if (dto.password && dto.password.trim().length > 0) {
      if (dto.password.trim().length < 6) {
        throw new BadRequestException('Mật khẩu mới tối thiểu 6 ký tự');
      }
      if (isPublishedPassword(dto.password.trim()) || Buffer.byteLength(dto.password.trim()) > 72) {
        throw new BadRequestException('Chọn mật khẩu riêng, tối đa 72 byte.');
      }
      passwordHash = await bcrypt.hash(dto.password.trim(), 10);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.permissions != null) {
        await tx.botPermission.deleteMany({ where: { adminUserId: staffId } });
        const deduped = new Map<number, AdminRole>();
        for (const p of dto.permissions) {
          deduped.set(Number(p.botId), p.role);
        }
        if (deduped.size > 0) {
          await tx.botPermission.createMany({
            data: Array.from(deduped.entries()).map(([botId, role]) => ({
              adminUserId: staffId,
              botId: BigInt(botId),
              role,
            })),
          });
        }
      }

      const staff = await tx.adminUser.update({
        where: { id: staffId },
        data: {
          ...(dto.isActive != null ? { isActive: dto.isActive } : {}),
          ...(dto.isSuperAdmin != null
            ? { isSuperAdmin: dto.isSuperAdmin }
            : {}),
          ...(dto.canOwnBots != null ? { canOwnBots: dto.canOwnBots } : {}),
          ...(dto.planCode ? {
            planCode: dto.planCode,
            planBillingCycle: normalizeBillingCycle(existing.planBillingCycle, dto.planCode),
          } : {}),
          ...(passwordHash ? { passwordHash } : {}),
        },
        select: staffSelect(),
      });
      if (passwordHash || dto.isActive === false) {
        await tx.adminSession.updateMany({
          where: { adminUserId: staffId, revokedAt: null }, data: { revokedAt: new Date() },
        });
      }
      return staff;
    });

    await this.audit.log({
      actorId: actor.id,
      action: 'STAFF_UPDATE',
      targetType: 'admin_users',
      targetId: staffId,
      metadataRedacted: {
        username: updated.username,
        isSuperAdmin: updated.isSuperAdmin,
        isActive: updated.isActive,
        ...(dto.planCode ? { fromPlan: existing.planCode, toPlan: dto.planCode } : {}),
        passwordChanged: Boolean(passwordHash),
        botCount: updated.permissions.length,
      },
    });

    return updated;
  }

  async remove(actor: { id: bigint; isSuperAdmin: boolean }, staffId: bigint, botId?: bigint) {
    await this.authorize(actor, botId);
    if (botId !== undefined) {
      const result = await this.prisma.botPermission.deleteMany({
        where: { ...staffPermission(botId), adminUserId: staffId },
      });
      if (!result.count) throw new ForbiddenException('Nhân viên nằm ngoài phạm vi bot.');
      await this.audit.log({
        actorId: actor.id, botId, action: 'STAFF_REVOKE', targetType: 'admin_users', targetId: staffId,
      });
      return { deleted: true, id: staffId };
    }
    if (actor.id === staffId) {
      throw new BadRequestException('Không thể tự xoá tài khoản đang đăng nhập');
    }

    await this.prisma.$transaction(async tx => {
      // Serialize with FK checks from concurrent approvals. The legacy FK
      // would otherwise replace the approver with NULL on a completed refund.
      const [staff] = await tx.$queryRaw<{ username: string }[]>`
        SELECT username FROM admin_users WHERE id = ${staffId} FOR UPDATE`;
      if (!staff) throw new NotFoundException('Không tìm thấy tài khoản nhân sự');
      const history = await tx.adminUser.findFirst({
        where: { id: staffId, OR: [
          { requestedRefunds: { some: {} } }, { approvedRefunds: { some: {} } },
          { reconciliationClosures: { some: {} } },
          { auditLogs: { some: { botId: { not: null } } } },
        ] },
        select: { id: true },
      });
      if (history) throw new ConflictException('Tài khoản có lịch sử thao tác trên bot. Hãy khóa tài khoản để bảo toàn chứng từ.');
      await tx.adminUser.delete({ where: { id: staffId } });
      await tx.auditLog.create({ data: {
        actorId: actor.id, action: 'STAFF_DELETE', targetType: 'admin_users',
        targetId: String(staffId), metadataRedacted: { username: staff.username },
      } });
    });

    return { deleted: true, id: staffId };
  }
}
