import { BadRequestException, Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsISO8601, IsUUID, Matches, ValidateIf } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { RefundService } from './refund.service';
import { OrdersService } from '../orders/orders.service';

const raw = () => Transform(({ obj, key }) => obj[key], { toClassOnly: true });
const positive = /^[1-9]\d{0,18}$/;
const note = /^[^\s\p{C}][^\p{C}\p{Zl}\p{Zp}]{1,298}[^\s\p{C}]$/u;
function id(value: string) {
  if (typeof value !== 'string' || !positive.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new BadRequestException('Mã chứng từ không hợp lệ.');
  }
  return BigInt(value);
}

class OrderRequest {
  @raw() @IsUUID('4') requestId!: string;
  @raw() @Matches(positive) amountVnd!: string;
  @raw() @Matches(note) reason!: string;
}

class RequestRefund extends OrderRequest {
  @raw() @ValidateIf((_, v) => v !== null) @Matches(positive) orderId!: string | null;
}

class OrderDecision {
  @raw() @IsIn(['REJECTED', 'COMPLETED']) decision!: 'REJECTED' | 'COMPLETED';
  @raw() @ValidateIf((o, v) => o.decision === 'REJECTED' || v !== undefined) @Matches(note) reason?: string;
  @raw() @ValidateIf((_, v) => v !== undefined) @Matches(/^[a-zA-Z0-9_-]{4,100}$/) payoutRef?: string;
  @raw() @ValidateIf((_, v) => v !== undefined) @Matches(/^\d{1,24}(?:\.\d{1,18})?$/) paidAmountUsdt?: string;
  @raw() @ValidateIf((_, v) => v !== undefined)
  @IsISO8601({ strict: true, strictSeparator: true }) @Matches(/T.*(?:Z|[+-]\d\d:\d\d)$/)
  paidAt?: string;
}

class ReviewRefund {
  @raw() @IsIn(['REJECTED', 'COMPLETED']) decision!: 'REJECTED' | 'COMPLETED';
  @raw() @ValidateIf((o, v) => o.decision === 'COMPLETED' || v !== undefined)
  @Matches(/^[a-zA-Z0-9._/-]{3,100}$/) bankRefCode?: string;
  @raw() @ValidateIf((o, v) => o.decision === 'COMPLETED' || v !== undefined)
  @IsISO8601({ strict: true, strictSeparator: true }) @Matches(/T.*(?:Z|[+-]\d\d:\d\d)$/)
  paidAt?: string;
  @raw() @ValidateIf((o, v) => o.decision === 'COMPLETED' || v !== undefined)
  @Matches(positive) paidAmountVnd?: string;
  @raw() @ValidateIf((o, v) => o.decision === 'REJECTED' || v !== undefined)
  @Matches(note) reason?: string;
}

@Controller('admin/payments/refunds')
@UseGuards(JwtAuthGuard)
export class RefundController {
  constructor(private readonly service: RefundService, private readonly orders: OrdersService) {}

  @Get('wallet/:orderId')
  @Header('Cache-Control', 'no-store')
  wallet(@Query('bot_id') bot: string, @Param('orderId') order: string, @CurrentAdmin() actor: { id: bigint }) {
    return this.service.order(this.orders, id(bot), id(order), actor.id);
  }

  @Post('wallet/:orderId')
  @Header('Cache-Control', 'no-store')
  requestOrder(@Query('bot_id') bot: string, @Param('orderId') order: string, @CurrentAdmin() actor: { id: bigint },
    @Body() body: OrderRequest) {
    return this.service.order(this.orders, id(bot), id(order), actor.id, { ...body, requestId: body.requestId.toLowerCase() });
  }

  @Post('wallet/:orderId/:id/decision')
  @Header('Cache-Control', 'no-store')
  decideOrder(@Query('bot_id') bot: string, @Param('orderId') order: string, @CurrentAdmin() actor: { id: bigint },
    @Param('id') refund: string, @Body() body: OrderDecision) {
    return this.service.order(this.orders, id(bot), id(order), actor.id, { ...body, refundId: id(refund) });
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query('bot_id') bot: string, @Query('transaction_id') receipt: string, @CurrentAdmin() actor: { id: bigint }) {
    return this.service.run(id(bot), id(receipt), actor.id);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  request(@Query('bot_id') bot: string, @Query('transaction_id') receipt: string, @CurrentAdmin() actor: { id: bigint },
    @Body() body: RequestRefund) {
    if (body.orderId !== null) id(body.orderId);
    id(body.amountVnd);
    return this.service.run(id(bot), id(receipt), actor.id, { ...body, requestId: body.requestId.toLowerCase() });
  }

  @Post(':id/decision')
  @Header('Cache-Control', 'no-store')
  review(@Query('bot_id') bot: string, @Query('transaction_id') receipt: string, @CurrentAdmin() actor: { id: bigint },
    @Param('id') refund: string, @Body() body: ReviewRefund) {
    if (body.decision === 'REJECTED' ? [body.bankRefCode, body.paidAt, body.paidAmountVnd].some(v => v !== undefined)
      : body.reason !== undefined) {
      throw new BadRequestException('Kiểm tra chứng từ hoặc lý do từ chối.');
    }
    return this.service.run(id(bot), id(receipt), actor.id, { ...body, refundId: id(refund) });
  }
}
