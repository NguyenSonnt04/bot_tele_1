import {
  BadRequestException, Body, Controller, Delete, Get, Header, Headers, HttpCode, NotFoundException, Param, Patch, Post, Query,
  RawBodyRequest, Req, UnsupportedMediaTypeException, UseGuards,
} from '@nestjs/common';
import { IsArray, IsBoolean, IsISO8601, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { Request } from 'express';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PaymentsService } from './payments.service';
import { ShopService } from './shop.service';
import { domesticProviders, DomesticProvider, PaymentSettings, qrTemplates } from './payment-settings';

function parseId(value: string | undefined) {
  if (!value || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new BadRequestException('Mã định danh không hợp lệ.');
  }
  return BigInt(value);
}

class NewChannelDto {
  @IsOptional() @IsIn(domesticProviders)
  provider?: DomesticProvider;
  @Matches(/^\d{6}$/)
  bankBin: string;

  @Matches(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,49}$/)
  bankCode: string;

  @Matches(/^[A-Za-z0-9]{4,40}$/)
  accountNumber: string;

  @IsString() @Matches(/\S/) @MaxLength(100)
  accountHolder: string;

  @Matches(/^[A-Z]{2,5}$/)
  memoPrefix: string;

  @IsOptional() @Matches(/^\S{16,500}$/)
  webhookSecret?: string;
}

class UpdateChannelDto {
  @IsOptional() @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';

  @IsOptional() @Matches(/^\S{16,500}$/)
  webhookSecret?: string;

  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(100)
  accountHolder?: string;
}

class BankTransferDto {
  @Matches(/^[1-9]\d{0,18}$/)
  channelId: string;

  @Matches(/^[A-Za-z0-9_.-]{3,100}$/)
  reference: string;

  @Matches(/^[1-9]\d{0,14}$/)
  amountVnd: string;

  @IsString() @MaxLength(512)
  content: string;

  @IsISO8601({ strict: true }) @Matches(/(?:Z|[+-]\d\d:\d\d)$/)
  occurredAt: string;
}

class MatchTransferDto {
  @IsOptional() @Matches(/^[1-9]\d{0,18}$/)
  available?: string;

  @IsOptional() @Matches(/^[1-9]\d{0,18}$/)
  due?: string;

  @IsOptional() @IsIn(['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'])
  status?: string;

  @Matches(/^[A-Z0-9]{3,25}$/)
  orderCode: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Matches(/\S/) @MinLength(3) @MaxLength(500)
  reason: string;
}

class CreditReceiptDto {
  @Matches(/^[1-9]\d{0,15}$/)
  telegramUserId: string;

  @Matches(/^[1-9]\d{0,18}$/)
  amountVnd: string;

  @Matches(/^(0|[1-9]\d{0,18})$/)
  expectedBalance: string;

  @Matches(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i)
  requestId: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MinLength(10) @MaxLength(500)
  reason: string;
}

class ReviewTransferDto {
  @IsIn(['INDEPENDENT', 'DUPLICATE'])
  decision: 'INDEPENDENT' | 'DUPLICATE';

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MinLength(10) @MaxLength(500)
  reason: string;
}

class ShopCancelDto {
  @Matches(/^[A-Z0-9]{3,25}$/)
  orderCode: string;
}

class PreorderDto {
  @Matches(/^[1-9]\d{0,18}$/)
  productId: string;

  @IsInt() @Min(0) @Max(2147483647)
  quantity: number;
}

class ShopOrderDto {
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[1-9]\d{0,18}$/)
  quotedUnitPriceVnd?: string;

  @Matches(/^[1-9]\d{0,18}$/)
  productId: string;

  @IsInt() @Min(1) @Max(2147483647)
  quantity: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['BANKING', 'MOMO'])
  qrMethod?: 'BANKING' | 'MOMO';
}

class OrderAnswerDto {
  @IsOptional() @IsInt() @Min(0)
  step?: number;

  @Matches(/^[A-Z0-9]{3,25}$/)
  orderCode: string;

  @IsString() @Matches(/\S/) @MaxLength(1000)
  answer: string;
}

class ConfirmDepositDto {
  @IsOptional() @IsString() @MaxLength(300)
  senderEvidence?: string;

  @IsOptional() @Matches(/^[1-9]\d{0,18}$/)
  reviewedDepositId?: string;

  @Matches(/^[1-9]\d{0,15}$/)
  telegramUserId: string;

  @IsString() @MinLength(4) @MaxLength(100)
  reference: string;
}

class BinanceCredentialsDto {
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_-]{16,256}$/)
  key?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_+\/=-]{16,256}$/)
  secret?: string;
}

class PaymentSettingsDto implements Partial<PaymentSettings> {
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  autoCreditPaused?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  vietQrEnabled?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  walletEnabled?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  binanceEnabled?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  binanceRoutes?: PaymentSettings['binanceRoutes'];

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(80)
  binancePayId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(80)
  binanceAccountName?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(160)
  binanceWalletAddress?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(32)
  binanceNetwork?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(1) @Max(60)
  invoiceMinutes?: number;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  reserveStock?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9 ]{0,28}$/)
  transferNote?: string;

  @IsOptional()
  @IsInt() @Min(1) @Max(1_000_000_000)
  usdtRateVnd?: number | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(qrTemplates)
  qrTemplate?: PaymentSettings['qrTemplate'];
}

@Controller('admin/payments')
@UseGuards(JwtAuthGuard)
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('binance/deposits')
  @Header('Cache-Control', 'no-store')
  deposits(@Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint }, @Query('before') before?: string) {
    return this.payments.pendingBinanceDeposits(parseId(botId), admin.id, before ? parseId(before) : undefined);
  }

  @Post('binance/deposits/:id/confirm')
  @HttpCode(200)
  confirmDeposit(@Query('bot_id') botId: string, @Param('id') id: string, @Body() body: ConfirmDepositDto,
    @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.confirmBinanceDeposit(parseId(botId), admin.id, parseId(id), body.telegramUserId, body.reference,
      body.senderEvidence, body.reviewedDepositId);
  }

  @Post('binance/credentials')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  configureBinance(@Query('bot_id') botId: string, @Body() body: BinanceCredentialsDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.configureBinance(parseId(botId), admin.id, body);
  }

  @Get('settings')
  settings(@Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.settings(parseId(botId), admin.id);
  }

  @Patch('settings')
  saveSettings(@Query('bot_id') botId: string, @Body() body: PaymentSettingsDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.saveSettings(parseId(botId), admin.id, body);
  }

  @Get()
  list(@Query('bot_id') botId: string, @Query('before') before: string | undefined,
    @Query('provider') provider: DomesticProvider | undefined, @CurrentAdmin() admin: { id: bigint },
    @Query('channels_only') channelsOnly?: string, @Query('channel_id') channelId?: string,
    @Query('direction') direction?: 'IN' | 'OUT', @Query('search') search?: string, @Query('limit') limit?: string,
    @Query('review') review?: string) {
    if (provider !== undefined && !domesticProviders.includes(provider)) throw new BadRequestException('Phương thức không hợp lệ.');
    if (direction !== undefined && direction !== 'IN' && direction !== 'OUT') throw new BadRequestException('Loại giao dịch không hợp lệ.');
    if (search !== undefined && (typeof search !== 'string' || search.length > 100)) throw new BadRequestException('Từ khóa không hợp lệ.');
    if (limit !== undefined && (typeof limit !== 'string' || !/^([1-9]|[1-4]\d|50)$/.test(limit))) throw new BadRequestException('Số dòng không hợp lệ.');
    return this.payments.list(parseId(botId), admin.id, before ? parseId(before) : undefined, provider,
      channelsOnly === 'true', channelId === undefined ? undefined : parseId(channelId),
      { direction, search: search?.trim(), limit: limit ? Number(limit) : undefined, review: review === 'true' });
  }

  @Post('channels/:id/check-connection')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  checkConnection(@Param('id') id: string, @Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.checkConnection(parseId(botId), parseId(id), admin.id);
  }

  @Post('channels')
  create(@Query('bot_id') botId: string, @Body() body: NewChannelDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.createChannel(parseId(botId), admin.id, body);
  }

  @Patch('channels/:id')
  update(@Param('id') id: string, @Query('bot_id') botId: string, @Body() body: UpdateChannelDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.updateChannel(parseId(botId), parseId(id), admin.id, {
      isActive: body.status ? body.status === 'active' : undefined, webhookSecret: body.webhookSecret,
      accountHolder: body.accountHolder,
    });
  }

  @Delete('channels/:id')
  remove(@Param('id') id: string, @Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.removeBank(parseId(botId), parseId(id), admin.id);
  }

  @Post('transactions/bank')
  recordBank(@Query('bot_id') botId: string, @Body() body: BankTransferDto, @CurrentAdmin() admin: { id: bigint }) {
    const occurredAt = new Date(body.occurredAt);
    if (!Number.isFinite(occurredAt.getTime()) || occurredAt.getTime() > Date.now() + 300_000) {
      throw new BadRequestException('Ngày giao dịch không hợp lệ.');
    }
    return this.payments.recordBank(parseId(botId), admin.id, parseId(body.channelId), body.reference, BigInt(body.amountVnd),
      body.content.trim(), occurredAt);
  }

  @Get('match-target')
  matchTarget(@Query('bot_id') botId: string, @Query('orderCode') code: string, @CurrentAdmin() admin: { id: bigint }) {
    if (typeof code !== 'string' || !/^[A-Z0-9]{3,25}$/.test(code)) throw new BadRequestException('Mã đơn không hợp lệ.');
    return this.payments.matchTarget(parseId(botId), admin.id, code);
  }

  @Post('transactions/:id/credit-wallet')
  @Header('Cache-Control', 'no-store')
  creditWallet(@Param('id') id: string, @Query('bot_id') botId: string, @Body() body: CreditReceiptDto,
    @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.creditReceipt(parseId(botId), parseId(id), admin.id, body);
  }

  @Post('transactions/:id/match')
  match(@Param('id') id: string, @Query('bot_id') botId: string, @Body() body: MatchTransferDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.match(parseId(botId), parseId(id), admin.id, body.orderCode, body.reason.trim(), body);
  }

  @Post('transactions/:id/review')
  review(@Param('id') id: string, @Query('bot_id') botId: string, @Body() body: ReviewTransferDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.payments.review(parseId(botId), parseId(id), admin.id, body.decision, body.reason);
  }
}

@Controller('payments')
export class PaymentWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':provider/:channelId')
  @HttpCode(200)
  receive(
    @Param('channelId') channelId: string,
    @Param('provider') name: string,
    @Headers('x-sepay-timestamp') timestamp: string | undefined,
    @Headers('x-sepay-signature') signature: string | undefined,
    @Headers('authorization') authorization: string | undefined,
    @Headers('signature') bankSignature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    const provider = domesticProviders.find(value => value.toLowerCase() === name);
    if (!provider || provider === 'BANK') throw new NotFoundException('Không tìm thấy webhook.');
    if (!request.is('application/json')) throw new UnsupportedMediaTypeException('Webhook phải gửi JSON.');
    const token = provider === 'PAY2S' ? /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1] : bankSignature;
    return this.payments.receive(provider, parseId(channelId), { timestamp, signature, token }, request.rawBody);
  }
}

@Controller('shop/:botId')
export class ShopController {
  constructor(private readonly shop: ShopService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  catalog(@Param('botId') botId: string, @Headers('authorization') authorization?: string) {
    return this.shop.catalog(parseId(botId), authorization);
  }

  @Post('session')
  @Header('Cache-Control', 'no-store')
  start(@Param('botId') botId: string) {
    return this.shop.start(parseId(botId));
  }

  @Get('checkout')
  @Header('Cache-Control', 'no-store')
  status(@Param('botId') botId: string, @Headers('authorization') authorization?: string,
    @Query('currentOnly') currentOnly?: string) {
    return this.shop.status(parseId(botId), authorization, currentOnly === '1');
  }

  @Post('checkout')
  @Header('Cache-Control', 'no-store')
  order(@Param('botId') botId: string, @Headers('authorization') authorization: string | undefined, @Body() body: ShopOrderDto) {
    return this.shop.createOrder(parseId(botId), authorization, parseId(body.productId), body.quantity, body.qrMethod,
      body.quotedUnitPriceVnd ? BigInt(body.quotedUnitPriceVnd) : undefined);
  }

  @Post('checkout/cancel')
  cancel(@Param('botId') botId: string, @Headers('authorization') authorization: string | undefined, @Body() body: ShopCancelDto) {
    return this.shop.cancel(parseId(botId), authorization, body.orderCode);
  }

  @Post('preorder')
  preorder(@Param('botId') botId: string, @Headers('authorization') authorization: string | undefined, @Body() body: PreorderDto) {
    return this.shop.preorder(parseId(botId), authorization, parseId(body.productId), body.quantity);
  }

  @Post('checkout/delivery-answer')
  @Header('Cache-Control', 'no-store')
  deliveryAnswer(@Param('botId') botId: string, @Headers('authorization') authorization: string | undefined, @Body() body: OrderAnswerDto) {
    return this.shop.deliveryAnswer(parseId(botId), authorization, body.orderCode, body.answer.trim(), body.step);
  }
}
