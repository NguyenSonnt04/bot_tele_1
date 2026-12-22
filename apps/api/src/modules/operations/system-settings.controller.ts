import { Body, Controller, ForbiddenException, Get, Patch, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../common/prisma/prisma.service';

class SystemSettingsDto {
  @IsOptional()
  @IsIn(['vi', 'en'])
  language: string;

  @IsOptional()
  @IsIn(['Asia/Ho_Chi_Minh', 'Asia/Bangkok', 'Asia/Singapore', 'UTC'])
  timezone: string;

  @IsOptional()
  @IsIn(['VND', 'USD'])
  currency: string;

  @IsOptional()
  @IsIn(['/admin/dashboard', '/admin/orders', '/admin/products'])
  defaultLandingPage: string;
}

@Controller('admin/system-settings')
@UseGuards(JwtAuthGuard)
export class SystemSettingsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async read() {
    const settings = await this.prisma.systemSettings.findUnique({ where: { id: 1 } });
    return {
      language: settings?.language ?? 'vi',
      timezone: settings?.timezone ?? 'Asia/Ho_Chi_Minh',
      currency: settings?.currency ?? 'VND',
      defaultLandingPage: settings?.defaultLandingPage ?? '/admin/dashboard',
    };
  }

  @Patch()
  update(@CurrentAdmin() admin: { isSuperAdmin: boolean }, @Body() dto: SystemSettingsDto) {
    if (!admin.isSuperAdmin) throw new ForbiddenException('Chỉ quản trị viên được đổi cài đặt hệ thống.');
    const data = {
      ...(dto.language === undefined ? {} : { language: dto.language }),
      ...(dto.timezone === undefined ? {} : { timezone: dto.timezone }),
      ...(dto.currency === undefined ? {} : { currency: dto.currency }),
      ...(dto.defaultLandingPage === undefined ? {} : { defaultLandingPage: dto.defaultLandingPage }),
    };
    return this.prisma.systemSettings.upsert({
      where: { id: 1 },
      update: data,
      create: {
        id: 1,
        language: dto.language ?? 'vi',
        timezone: dto.timezone ?? 'Asia/Ho_Chi_Minh',
        currency: dto.currency ?? 'VND',
        defaultLandingPage: dto.defaultLandingPage ?? '/admin/dashboard',
      },
      select: { language: true, timezone: true, currency: true, defaultLandingPage: true },
    });
  }
}
