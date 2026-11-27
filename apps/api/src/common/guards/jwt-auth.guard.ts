import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';

export interface JwtAdminPayload {
  sub: string;
  username: string;
  isSuperAdmin: boolean;
}

export interface AuthenticatedRequest extends Request {
  admin: {
    id: bigint;
    username: string;
    isSuperAdmin: boolean;
  };
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Thiếu token xác thực');
    }
    const token = authHeader.slice(7);
    try {
      const payload = await this.jwtService.verifyAsync<JwtAdminPayload>(token);
      req.admin = {
        id: BigInt(payload.sub),
        username: payload.username,
        isSuperAdmin: payload.isSuperAdmin,
      };
      return true;
    } catch {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn');
    }
  }
}
