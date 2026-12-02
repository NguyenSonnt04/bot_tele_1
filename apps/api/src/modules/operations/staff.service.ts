import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AdminRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { PlanService } from '../../common/plan/plan.service';

export interface BotPermissionInput {
  botId: number;
  role: AdminRole;
}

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
        'Chỉ SuperAdmin mới có quyền quản lý tài khoản nhân sự & phân quyền.',
      );
    }
  }

  async list(actor: { isSuperAdmin: boolean }) {
    this.ensureSuperAdmin(actor);
    const items = await this.prisma.adminUser.findMany({
      orderBy: { id: 'asc' },
      select: {
        id: true,
        username: true,
        isSuperAdmin: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        permissions: {
          include: {
            bot: { select: { id: true, name: true, username: true } },
          },
          orderBy: { botId: 'asc' },
        },
      },
    });
    return items;
  }

  async create(
    actor: { id: bigint; isSuperAdmin: boolean },
    dto: {
      username: string;
      password: string;
      isSuperAdmin?: boolean;
      isActive?: boolean;
      permissions?: BotPermissionInput[];
    },
  ) {
    this.ensureSuperAdmin(actor);
    if (this.planService) {
      await this.planService.assertCanCreateStaff(actor.id);
    }

    const username = dto.username.trim();
    if (!username || username.length < 3) {
      throw new BadRequestException('Tên đăng nhập tối thiểu 3 ký tự');
    }
    if (!dto.password || dto.password.length < 6) {
      throw new BadRequestException('Mật khẩu tối thiểu 6 ký tự');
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
        permissions: {
          create: Array.from(dedupedPerms.entries()).map(([botId, role]) => ({
            botId: BigInt(botId),
            role,
          })),
        },
      },
      select: {
        id: true,
        username: true,
        isSuperAdmin: true,
        isActive: true,
        createdAt: true,
        permissions: {
          include: { bot: { select: { id: true, name: true, username: true } } },
        },
      },
    });

    await this.audit.log({
      actorId: actor.id,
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
      permissions?: BotPermissionInput[];
    },
  ) {
    this.ensureSuperAdmin(actor);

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
      passwordHash = await bcrypt.hash(dto.password.trim(), 10);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.permissions !== undefined) {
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

      return tx.adminUser.update({
        where: { id: staffId },
        data: {
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.isSuperAdmin !== undefined
            ? { isSuperAdmin: dto.isSuperAdmin }
            : {}),
          ...(passwordHash ? { passwordHash } : {}),
        },
        select: {
          id: true,
          username: true,
          isSuperAdmin: true,
          isActive: true,
          updatedAt: true,
          permissions: {
            include: {
              bot: { select: { id: true, name: true, username: true } },
            },
          },
        },
      });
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
        passwordChanged: Boolean(passwordHash),
        botCount: updated.permissions.length,
      },
    });

    return updated;
  }

  async remove(actor: { id: bigint; isSuperAdmin: boolean }, staffId: bigint) {
    this.ensureSuperAdmin(actor);
    if (actor.id === staffId) {
      throw new BadRequestException('Không thể tự xoá tài khoản đang đăng nhập');
    }

    const existing = await this.prisma.adminUser.findUnique({
      where: { id: staffId },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy tài khoản nhân sự');
    }

    await this.prisma.adminUser.delete({ where: { id: staffId } });

    await this.audit.log({
      actorId: actor.id,
      action: 'STAFF_DELETE',
      targetType: 'admin_users',
      targetId: staffId,
      metadataRedacted: { username: existing.username },
    });

    return { deleted: true, id: staffId };
  }
}
