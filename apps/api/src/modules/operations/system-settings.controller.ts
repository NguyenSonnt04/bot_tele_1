import { Body, Controller, ForbiddenException, Get, Patch, UseGuards } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../common/prisma/prisma.service';

class LanguageDto {
  @IsIn(['vi', 'en'])
  language: string;
}

@Controller('admin/system-settings')
@UseGuards(JwtAuthGuard)
export class SystemSettingsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async read() {
    const settings = await this.prisma.systemSettings.findUnique({ where: { id: 1 } });
    return { language: settings?.language ?? 'vi' };
  }

  @Patch()
  update(@CurrentAdmin() admin: { isSuperAdmin: boolean }, @Body() dto: LanguageDto) {
    if (!admin.isSuperAdmin) throw new ForbiddenException('Chỉ quản trị viên được đổi ngôn ngữ hệ thống.');
    return this.prisma.systemSettings.upsert({
      where: { id: 1 }, update: { language: dto.language }, create: { id: 1, language: dto.language },
      select: { language: true },
    });
  }
}
