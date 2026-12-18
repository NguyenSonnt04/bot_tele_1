import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { internalAdminUsername } from '../internal-mode';

export interface JwtAdminPayload {
  sid: string;
  exp: number;
  iat: number;
  sub: string;
  username: string;
  isSuperAdmin: boolean;
}

export interface AuthenticatedRequest extends Request {
  admin: {
    sessionId: string;
    id: bigint;
    username: string;
    isSuperAdmin: boolean;
  };
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Thiếu token xác thực');
    }
    const token = authHeader.slice(7);
    let payload: JwtAdminPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtAdminPayload>(token);
    } catch {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn');
    }
    if (typeof payload.sub !== 'string' || !/^[1-9]\d{0,18}$/.test(payload.sub) ||
        BigInt(payload.sub) > 9223372036854775807n || !Number.isSafeInteger(payload.exp) ||
        typeof payload.sid !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(payload.sid)) {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ.');
    }
    const adminUserId = BigInt(payload.sub);
    const sessionId = payload.sid;
    const internalUsername = internalAdminUsername();
    const adminWhere = { isActive: true, ...(internalUsername ? { username: internalUsername } : {}) };
    const sessionWhere = {
      id: sessionId, adminUserId, revokedAt: null, expiresAt: { gt: new Date() },
      admin: adminWhere,
    };
    const session = await this.prisma.adminSession.findFirst({
      where: sessionWhere,
      select: { admin: { select: { id: true, username: true, isSuperAdmin: true } } },
    });
    if (!session) throw new UnauthorizedException('Phiên đăng nhập đã kết thúc');
    req.admin = { ...session.admin, sessionId };
    return true;
  }
}
