import { Body, Controller, Get, HttpException, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { IsString, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class LoginDto {
  @Transform(({ obj, key }) => obj[key], { toClassOnly: true })
  @IsString()
  @MinLength(2)
  username: string;

  @Transform(({ obj, key }) => obj[key], { toClassOnly: true })
  @IsString()
  @MinLength(4)
  password: string;
}

@Controller('auth')
export class AuthController {
  private readonly failures = new Map<string, { count: number; until: number }>();

  constructor(private readonly authService: AuthService) {}

  // Count concurrent attempts before bcrypt starts. Successful logins release their slot.
  private reserveLogin(ip: string, username: string) {
    const now = Date.now();
    const scopes = [['ip:' + ip, 100], ['login:' + ip + '/' + username.slice(0, 128), 10]] as const;
    const slots = scopes.map(([key, limit]) => {
      let slot = this.failures.get(key);
      if (!slot || slot.until <= now) {
        this.failures.delete(key);
        if (this.failures.size >= 20_000) this.failures.delete(this.failures.keys().next().value!);
        slot = { count: 0, until: now + 60_000 };
        this.failures.set(key, slot);
      }
      if (slot.count >= limit) {
        throw new HttpException('Đăng nhập quá nhiều lần. Vui lòng thử lại sau một phút.', HttpStatus.TOO_MANY_REQUESTS);
      }
      return slot;
    });
    for (const slot of slots) slot.count++;
    return () => { for (const slot of slots) slot.count--; };
  }

  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    const release = this.reserveLogin(req.ip ?? 'unknown', dto.username);
    const session = await this.authService.login(dto.username, dto.password, req.ip, req.get('user-agent'));
    release();
    return session;
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentAdmin() admin: { id: bigint }) {
    return this.authService.me(admin.id);
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  sessions(@CurrentAdmin() admin: { id: bigint; sessionId: string }) {
    return this.authService.sessions(admin.id, admin.sessionId);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  logout(@CurrentAdmin() admin: { id: bigint; sessionId: string }) {
    return this.authService.logout(admin.id, admin.sessionId);
  }

  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  logoutAll(@CurrentAdmin() admin: { id: bigint }) {
    return this.authService.logoutAll(admin.id);
  }
}
