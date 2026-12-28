import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { internalAdminUsername } from '../../common/internal-mode';
import { getOperationalPlan } from '../../common/plan/plan.service';
import { isPublishedPassword } from '../../common/admin-security';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(username: string, password: string, ipAddress?: string, userAgent = '') {
    const internalUsername = internalAdminUsername();
    // Match the byte limit enforced at enrollment. bcrypt ignores trailing bytes.
    if (Buffer.byteLength(password) > 72 || isPublishedPassword(password) || (internalUsername && username !== internalUsername)) {
      throw new UnauthorizedException('Sai tài khoản hoặc mật khẩu');
    }
    const admin = await this.prisma.adminUser.findUnique({
      where: { username },
      include: { permissions: true },
    });

    if (!admin || !admin.isActive) {
      throw new UnauthorizedException('Sai tài khoản hoặc mật khẩu');
    }

    const valid = await bcrypt.compare(password, admin.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Sai tài khoản hoặc mật khẩu');
    }

    const sessionId = randomUUID();
    const accessToken = await this.jwtService.signAsync({
      sid: sessionId,
      sub: admin.id.toString(),
      username: admin.username,
      isSuperAdmin: admin.isSuperAdmin,
    });

    const { exp } = this.jwtService.decode<{ exp: number }>(accessToken);
    await this.prisma.$transaction(async tx => {
      // A password reset must invalidate logins already comparing the old hash.
      const [current] = await tx.$queryRaw<{ passwordHash: string }[]>`
        SELECT password_hash AS "passwordHash" FROM admin_users WHERE id = ${admin.id} AND is_active FOR SHARE
      `;
      if (current?.passwordHash !== admin.passwordHash) throw new UnauthorizedException('Vui lòng đăng nhập lại.');
      await tx.adminSession.create({
        data: { id: sessionId, adminUserId: admin.id, userAgent: userAgent.slice(0, 512), expiresAt: new Date(exp * 1000) },
      });
    });
    await this.audit.log({
      actorId: admin.id,
      action: 'ADMIN_LOGIN',
      targetType: 'admin_users',
      targetId: admin.id,
      ipAddress,
    });

    return {
      accessToken,
      admin: {
        id: admin.id,
        username: admin.username,
        isSuperAdmin: admin.isSuperAdmin,
        permissions: admin.permissions.map((p) => ({
          botId: p.botId,
          role: p.role,
        })),
      },
    };
  }

  async me(adminId: bigint) {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
      include: { permissions: true },
    });
    if (!admin || !admin.isActive) {
      throw new UnauthorizedException('Tài khoản không tồn tại hoặc đã bị khoá');
    }
    const plan = getOperationalPlan(admin.planCode);
    return {
      id: admin.id,
      username: admin.username,
      fullName: admin.fullName,
      email: admin.email,
      internalMode: Boolean(internalAdminUsername()),
      planCode: plan.code,
      planEntitlements: plan.entitlements,
      isSuperAdmin: admin.isSuperAdmin,
      permissions: admin.permissions.map((p) => ({
        botId: p.botId,
        role: p.role,
      })),
    };
  }

  async sessions(adminId: bigint, currentId: string) {
    const sessions = await this.prisma.adminSession.findMany({
      where: { adminUserId: adminId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, userAgent: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return sessions.map(session => ({ ...session, current: session.id === currentId }));
  }

  async logout(adminId: bigint, sessionId: string) {
    await this.prisma.adminSession.updateMany({
      where: { id: sessionId, adminUserId: adminId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async logoutAll(adminId: bigint) {
    await this.prisma.adminSession.updateMany({
      where: { adminUserId: adminId, revokedAt: null }, data: { revokedAt: new Date() },
    });
  }
}
