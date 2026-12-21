import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ArrayNotEmpty, IsArray, IsEnum, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';
import { OrderStatus } from '@prisma/client';
import { AdminOrderStatus } from '@bot/shared';
import { editableStatuses, visibleStatuses } from './admin-status';
import { OrdersService } from './orders.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class CreateTestOrderDto {
  @IsInt()
  botId: number;

  @IsInt()
  botUserId: number;

  @IsInt()
  productId: number;

  @IsInt()
  @Min(1)
  quantity: number;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

class ReplaceSupplierItemsDto {
  @IsArray() @ArrayNotEmpty() @IsString({ each: true }) @MaxLength(8000, { each: true })
  items: string[];

  @IsOptional() @IsISO8601({ strict: true })
  expiresAt?: string;
}

class RecordStatusDto {
  @IsEnum(OrderStatus)
  previousStatus: OrderStatus;

  @IsIn(['DELIVERED', 'REFUNDED'])
  status: 'DELIVERED' | 'REFUNDED';

  @IsOptional() @Matches(/^[1-9]\d{0,18}$/)
  expectedRefundVnd?: string;
}

class AdminStatusDto {
  @IsEnum(OrderStatus)
  previousStatus: OrderStatus;

  @IsIn(visibleStatuses)
  previousDisplay: string;

  @IsIn(editableStatuses)
  status: AdminOrderStatus;
}

class ConfirmBinanceDto {
  @Matches(/^[A-Za-z0-9_-]{4,100}$/)
  reference: string;

  @IsOptional() @Matches(/^[A-Z0-9]{3,25}$/)
  reviewedOrderCode?: string;
}

class ConfirmManualDto {
  @IsOptional()
  @IsString()
  note?: string;
}

@Controller('admin/orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  list(
    @CurrentAdmin() admin: { id: bigint },
    @Query('bot_id') botIdRaw?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('method') method?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.ordersService.list(admin.id, {
      botId: BigInt(botIdRaw),
      status,
      search, from, to, method,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 30,
    });
  }

  @Get(':id')
  getById(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.getById(BigInt(id), admin.id);
  }

  @Post('test-create')
  createTestOrder(@Body() dto: CreateTestOrderDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.createAndReserve({
      botId: BigInt(dto.botId),
      botUserId: BigInt(dto.botUserId),
      productId: BigInt(dto.productId),
      quantity: dto.quantity,
      idempotencyKey: dto.idempotencyKey,
    }, admin.id);
  }

  @Post(':id/confirm-binance')
  confirmBinance(@Param('id') id: string, @Body() dto: ConfirmBinanceDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.confirmBinancePayment(BigInt(id), admin.id, dto.reference, dto.reviewedOrderCode);
  }

  @Post(':id/confirm-manual')
  confirmManual(
    @Param('id') id: string,
    @Body() dto: ConfirmManualDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.ordersService.confirmManualPayment(
      BigInt(id),
      admin.id,
      dto.note,
    );
  }

  @Post(':id/admin-status')
  adminStatus(@Param('id') id: string, @Body() dto: AdminStatusDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.setAdminStatus(BigInt(id), admin.id, dto);
  }

  @Post(':id/status')
  recordStatus(@Param('id') id: string, @Body() dto: RecordStatusDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.recordStatus(BigInt(id), admin.id, dto.previousStatus, dto.status, dto.expectedRefundVnd);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.cancelOrder(BigInt(id), admin.id);
  }

  @Post(':id/replace-supplier-items')
  replaceSupplierItems(@Param('id') id: string, @Body() dto: ReplaceSupplierItemsDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.replaceSupplierItems(BigInt(id), admin.id, dto.items, dto.expiresAt ? new Date(dto.expiresAt) : null);
  }

  @Post(':id/retry-supplier')
  retrySupplier(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.retrySupplierOrder(BigInt(id), admin.id);
  }

  @Post(':id/retry-payment-delivery')
  retryPaidException(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.retryPaidException(BigInt(id), admin.id);
  }

  @Post(':id/retry-delivery')
  retryDelivery(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.retryDelivery(BigInt(id), admin.id);
  }
}
