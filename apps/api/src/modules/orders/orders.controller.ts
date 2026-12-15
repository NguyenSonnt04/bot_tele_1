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
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { OrderStatus } from '@prisma/client';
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
    @Query('status') status?: OrderStatus,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.ordersService.list(admin.id, {
      botId: BigInt(botIdRaw),
      status,
      search,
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

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.ordersService.cancelOrder(BigInt(id), admin.id);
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
