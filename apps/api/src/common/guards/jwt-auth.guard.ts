import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { internalAdminUsername } from '../internal-mode';

export interface JwtAdminPayload {
  sid?: string;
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
    const adminUserId = BigInt(payload.sub);
    const sessionId = payload.sid ?? createHash('sha256').update(token).digest('hex');
    const internalUsername = internalAdminUsername();
    const adminWhere = { isActive: true, ...(internalUsername ? { username: internalUsername } : {}) };
    const sessionWhere = {
      id: sessionId, adminUserId, revokedAt: null, expiresAt: { gt: new Date() },
      admin: { ...adminWhere, ...(payload.sid ? {} : { legacySessionsDisabled: false }) },
    };
    const readSession = () => this.prisma.adminSession.findFirst({
      where: sessionWhere,
      select: { admin: { select: { id: true, username: true, isSuperAdmin: true } } },
    });
    let session = await readSession();
    if (!session && !payload.sid) {
      // Register a pre-session JWT on first use. Its digest is never a bearer credential.
      const admin = await this.prisma.adminUser.findUnique({
        where: { id: adminUserId, ...adminWhere, legacySessionsDisabled: false },
        select: { id: true },
      });
      if (!admin) throw new UnauthorizedException();
      await this.prisma.adminSession.upsert({
        where: { id: sessionId }, update: { id: sessionId },
        create: {
          id: sessionId, adminUserId, userAgent: (req.get('user-agent') ?? '').slice(0, 512),
          createdAt: new Date(payload.iat * 1000), expiresAt: new Date(payload.exp * 1000),
        },
      });
      session = await readSession();
    }
    if (!session) throw new UnauthorizedException('Phiên đăng nhập đã kết thúc');
    req.admin = { ...session.admin, sessionId };
    return true;
  }
}
