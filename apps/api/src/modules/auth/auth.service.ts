import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(username: string, password: string, ipAddress?: string) {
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

    const accessToken = await this.jwtService.signAsync({
      sub: admin.id.toString(),
      username: admin.username,
      isSuperAdmin: admin.isSuperAdmin,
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
    return {
      id: admin.id,
      username: admin.username,
      isSuperAdmin: admin.isSuperAdmin,
      permissions: admin.permissions.map((p) => ({
        botId: p.botId,
        role: p.role,
      })),
    };
  }
}
