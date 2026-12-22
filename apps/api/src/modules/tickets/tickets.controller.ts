import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { TicketStatus } from '@prisma/client';
import { TicketsService } from './tickets.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class ReplyTicketDto {
  @IsString()
  @MinLength(1)
  content: string;
}

class UpdateTicketDto {
  @IsOptional()
  @IsEnum(TicketStatus)
  status?: TicketStatus;

  @IsOptional()
  @IsBoolean()
  isUrgent?: boolean;
}

class SwapAccountDto {
  @IsInt()
  oldAccountId: number;

  @IsString()
  @MinLength(2)
  reason: string;
}

@Controller('admin/tickets')
@UseGuards(JwtAuthGuard)
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @Get()
  list(
    @CurrentAdmin() admin: { id: bigint },
    @Query('bot_id') botIdRaw?: string,
    @Query('status') status?: TicketStatus,
    @Query('is_urgent') isUrgentRaw?: string,
    @Query('unread') unreadRaw?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.ticketsService.list(admin.id, {
      botId: BigInt(botIdRaw),
      status,
      isUrgent: isUrgentRaw === 'true' ? true : undefined,
      unread: unreadRaw === 'true' ? true : undefined,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 30,
    });
  }

  @Get('notifications')
  listNotifications(
    @CurrentAdmin() admin: { id: bigint },
    @Query('bot_id') botIdRaw?: string,
    @Query('unread') unreadRaw?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.ticketsService.listNotifications(admin.id, BigInt(botIdRaw), unreadRaw === 'true');
  }

  @Get(':id')
  getById(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }, @Query('bot_id') botId?: string) {
    return this.ticketsService.getById(BigInt(id), admin.id, botId ? BigInt(botId) : undefined);
  }

  @Post(':id/reply')
  reply(
    @Param('id') id: string,
    @Body() dto: ReplyTicketDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.ticketsService.replyAsAdmin(BigInt(id), admin.id, dto.content);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTicketDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.ticketsService.updateTicket(BigInt(id), dto, admin.id);
  }

  @Post(':id/swap-account')
  swapAccount(
    @Param('id') id: string,
    @Body() dto: SwapAccountDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.ticketsService.swapWarrantyAccount(
      BigInt(id),
      BigInt(dto.oldAccountId),
      dto.reason,
      admin.id,
    );
  }

  @Post(':id/retry-warranty/:jobId')
  retryWarranty(@Param('id') id: string, @Param('jobId') jobId: string, @CurrentAdmin() admin: { id: bigint }) {
    if (![id, jobId].every(value => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n)) {
      throw new BadRequestException('Mã yêu cầu hoặc mã lần gửi không hợp lệ.');
    }
    return this.ticketsService.retryWarranty(BigInt(id), BigInt(jobId), admin.id);
  }
}
