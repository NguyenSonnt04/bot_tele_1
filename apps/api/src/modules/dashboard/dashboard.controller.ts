import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

@Controller('admin/dashboard')
@UseGuards(JwtAuthGuard)
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  summary(@CurrentAdmin() admin: { id: bigint }, @Query('bot_id') botIdRaw?: string) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.dashboardService.getSummary(BigInt(botIdRaw), admin.id);
  }
}
