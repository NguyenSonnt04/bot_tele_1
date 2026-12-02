import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { IsString, MinLength } from 'class-validator';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class LoginDto {
  @IsString()
  @MinLength(2)
  username: string;

  @IsString()
  @MinLength(4)
  password: string;
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto.username, dto.password, req.ip, req.get('user-agent'));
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
