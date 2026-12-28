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
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { TicketStatus } from '@prisma/client';
import { TicketsService } from './tickets.service';
import { parseId } from './ticket-id';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class ReplyTicketDto {
  @Transform(({ obj }) => obj.content)
  @IsString()
  @MinLength(1)
  content: string;

  @Transform(({ obj }) => obj.requestId)
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID('4')
  requestId?: string;
}

class UpdateTicketDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(TicketStatus)
  status?: TicketStatus;

  @Transform(({ obj }) => obj.isUrgent)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isUrgent?: boolean;
}

class SwapAccountDto {
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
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
    if ((status !== undefined && !Object.values(TicketStatus).includes(status)) ||
        [page, pageSize].some(value => value !== undefined && (typeof value !== 'string' || !/^[1-9]\d{0,7}$/.test(value))) ||
        (Number(page ?? 1) - 1) * Math.min(Number(pageSize ?? 30), 100) > 2147483647) {
      throw new BadRequestException('Trạng thái hoặc số trang không hợp lệ.');
    }
    return this.ticketsService.list(admin.id, {
      botId: parseId(botIdRaw),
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
    return this.ticketsService.listNotifications(admin.id, parseId(botIdRaw), unreadRaw === 'true');
  }

  @Get(':id')
  getById(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }, @Query('bot_id') botId?: string) {
    return this.ticketsService.getById(parseId(id), admin.id, botId === undefined ? undefined : parseId(botId));
  }

  @Post(':id/reply')
  reply(
    @Param('id') id: string,
    @Body() dto: ReplyTicketDto,
    @CurrentAdmin() admin: { id: bigint },
    @Query('bot_id') botId?: string,
  ) {
    return this.ticketsService.replyAsAdmin(parseId(id), admin.id, dto.content,
      dto.requestId?.toLowerCase(), botId === undefined ? undefined : parseId(botId));
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTicketDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.ticketsService.updateTicket(parseId(id), dto, admin.id);
  }

  @Post(':id/swap-account')
  swapAccount(
    @Param('id') id: string,
    @Body() dto: SwapAccountDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.ticketsService.swapWarrantyAccount(
      parseId(id),
      BigInt(dto.oldAccountId),
      dto.reason,
      admin.id,
    );
  }

  @Post(':id/retry-warranty/:jobId')
  retryWarranty(@Param('id') id: string, @Param('jobId') jobId: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.ticketsService.retryWarranty(parseId(id), parseId(jobId), admin.id);
  }
}
