import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Response } from 'express';
import { partnerDocsHtml, partnerOpenApiSpec } from './partner-docs';
import { partnerBasePath, partnerLinks } from './partner-links';
import { partnerDashboard, partnerHistory } from './partner-report';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { assertBotAccess } from '../../common/guards/bot-access';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PartnerService } from './partner.service';

// Preserve JSON values before implicit conversion (e.g. true must never become 1 VND).
const RawJsonValue = () => Transform(({ obj, key }) => obj[key], { toClassOnly: true });

class CreatePartnerDto {
  @IsString() @MinLength(1) @MaxLength(100)
  name!: string;

  @RawJsonValue() @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  initialBalanceVnd?: number;
}

class TopUpDto {
  @RawJsonValue() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  expectedBalanceVnd!: number;

  @RawJsonValue() @IsString() @MinLength(3) @MaxLength(100)
  evidence!: string;

  @RawJsonValue() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER)
  amountVnd!: number;

  @RawJsonValue() @IsOptional() @IsUUID('4')
  requestId?: string;

  @RawJsonValue() @IsString() @MinLength(1) @MaxLength(200)
  note!: string;
}

class WalletAdjustmentDto {
  @RawJsonValue() @IsString() @MinLength(3) @MaxLength(100)
  evidence!: string;

  @RawJsonValue() @IsOptional() @IsIn(['ADJUSTMENT', 'GIFT'])
  kind?: 'ADJUSTMENT' | 'GIFT';

  @RawJsonValue()
  @IsIn(['CREDIT', 'DEBIT'])
  direction!: 'CREDIT' | 'DEBIT';

  @RawJsonValue()
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER)
  amountVnd!: number;

  @RawJsonValue()
  @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  expectedBalanceVnd!: number;

  @RawJsonValue()
  @IsUUID('4')
  requestId!: string;

  @RawJsonValue()
  @IsString() @MinLength(1) @MaxLength(200)
  note!: string;
}

class ActiveDto {
  @RawJsonValue() @IsBoolean()
  isActive!: boolean;
}

function parseId(value: string, label = 'Mã') {
  if (!/^[1-9]\d{0,17}$/.test(value ?? '')) throw new BadRequestException(`${label} không hợp lệ.`);
  return BigInt(value);
}

function pageNumber(page = '1') {
  if (typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page)) throw new BadRequestException('Trang không hợp lệ.');
  return Number(page);
}

@Controller(['v2', 'partner'])
export class PartnerController {
  constructor(private readonly partners: PartnerService) {}

  @Get('openapi.json')
  openApi() {
    return partnerOpenApiSpec();
  }

  @Get('docs')
  @Header('Content-Type', 'text/html; charset=utf-8')
  docs() {
    return partnerDocsHtml();
  }

  @Get('docs/swagger-ui.css')
  docsCss(@Res() response: Response) {
    response.sendFile(require.resolve('swagger-ui-dist/swagger-ui.css'));
  }

  @Get('docs/swagger-ui-bundle.js')
  docsScript(@Res() response: Response) {
    response.sendFile(require.resolve('swagger-ui-dist/swagger-ui-bundle.js'));
  }

  private async principal(authorization?: string, apiKey?: string) {
    return this.partners.authenticate(authorization, apiKey);
  }

  @Get('balance')
  @Header('Cache-Control', 'private, no-store')
  async balance(@Headers('authorization') authorization?: string, @Headers('x-api-key') apiKey?: string) {
    return this.partners.balance(await this.principal(authorization, apiKey));
  }

  @Get('products')
  @Header('Cache-Control', 'private, no-store')
  async products(@Headers('authorization') authorization?: string, @Headers('x-api-key') apiKey?: string) {
    return this.partners.products(await this.principal(authorization, apiKey));
  }

  @Get('products/:sku')
  @Header('Cache-Control', 'private, no-store')
  async product(@Param('sku') sku: string, @Headers('authorization') authorization?: string, @Headers('x-api-key') apiKey?: string) {
    return this.partners.product(await this.principal(authorization, apiKey), sku);
  }

  @Get('stock')
  @Header('Cache-Control', 'private, no-store')
  async stock(@Query('sku') sku: string, @Headers('authorization') authorization?: string, @Headers('x-api-key') apiKey?: string) {
    return this.partners.stock(await this.principal(authorization, apiKey), sku);
  }

  @Post('orders')
  @Header('Cache-Control', 'private, no-store')
  async order(@Body() body: Record<string, unknown>, @Headers('authorization') authorization?: string, @Headers('x-api-key') apiKey?: string) {
    return this.partners.order(await this.principal(authorization, apiKey), body);
  }

  @Get('orders/by-key/:idempotencyKey')
  @Header('Cache-Control', 'private, no-store')
  async orderByKey(@Param('idempotencyKey') key: string, @Headers('authorization') authorization?: string, @Headers('x-api-key') apiKey?: string) {
    return this.partners.getOrderByKey(await this.principal(authorization, apiKey), key);
  }

  @Get('orders/:orderCode')
  @Header('Cache-Control', 'private, no-store')
  async orderStatus(@Param('orderCode') orderCode: string, @Headers('authorization') authorization?: string, @Headers('x-api-key') apiKey?: string) {
    return this.partners.getOrder(await this.principal(authorization, apiKey), orderCode);
  }
}

@Controller('admin/partner-api')
@UseGuards(JwtAuthGuard)
export class PartnerAdminController {
  constructor(
    private readonly db: PrismaService,
    private readonly partners: PartnerService,
  ) {}

  @Get()
  async list(@Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    const id = parseId(botId, 'bot_id');
    await assertBotAccess(this.db, admin.id, id, ['OWNER']);
    const { endpoint, docsUrl } = partnerLinks();
    return { endpoint: endpoint ?? partnerBasePath, docsUrl: docsUrl ?? partnerBasePath + '/docs', partners: await this.partners.listPartners(id) };
  }

  @Post()
  async create(@Query('bot_id') botId: string, @Body() body: CreatePartnerDto, @CurrentAdmin() admin: { id: bigint }) {
    const id = parseId(botId, 'bot_id');
    await assertBotAccess(this.db, admin.id, id, ['OWNER']);
    return this.partners.createPartner(id, body.name, admin.id, BigInt(body.initialBalanceVnd ?? 0));
  }

  @Get('dashboard')
  @Header('Cache-Control', 'private, no-store')
  async dashboard(@Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint },
    @Query('page') page?: string, @Query('search') search = '', @Query('status') status = 'all', @Query('wallet') wallet = 'all') {
    const scope = parseId(botId, 'bot_id');
    await assertBotAccess(this.db, admin.id, scope, ['OWNER']);
    if (typeof search !== 'string' || search.length > 100 || !['all', 'telegram', 'manual'].includes(wallet) ||
      !['all', 'active', 'disabled', 'blocked', 'paused', 'no_key'].includes(status)) {
      throw new BadRequestException('Bộ lọc đối tác không hợp lệ.');
    }
    const { endpoint, docsUrl } = partnerLinks();
    return { endpoint: endpoint ?? partnerBasePath, docsUrl: docsUrl ?? partnerBasePath + '/docs',
      ...await partnerDashboard(this.db, scope, { page: pageNumber(page), search, status, wallet }) };
  }

  @Get(':id/history')
  @Header('Cache-Control', 'private, no-store')
  async history(@Param('id') id: string, @Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint },
    @Query('tab') tab: string, @Query('page') page?: string) {
    const scope = parseId(botId, 'bot_id');
    await assertBotAccess(this.db, admin.id, scope, ['OWNER']);
    if (tab !== 'orders' && tab !== 'transactions') throw new BadRequestException('Loại lịch sử không hợp lệ.');
    return partnerHistory(this.db, scope, parseId(id), tab, pageNumber(page));
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  async detail(@Param('id') id: string, @Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    const scope = parseId(botId, 'bot_id');
    await assertBotAccess(this.db, admin.id, scope, ['OWNER']);
    return this.partners.partnerDetail(scope, parseId(id));
  }

  @Post(':id/topup')
  async topup(@Param('id') id: string, @Body() body: TopUpDto, @CurrentAdmin() admin: { id: bigint },
    @Headers('idempotency-key') headerKey?: string) {
    // Older integrations can add a stable key without changing the JSON payload.
    const requestId = body.requestId ?? headerKey;
    if (!requestId || body.requestId === null) {
      throw new BadRequestException('Cần requestId hoặc Idempotency-Key là UUID v4. Dùng lại cùng mã khi thử lại khoản nạp.');
    }
    if (headerKey !== undefined && headerKey.toLowerCase() !== requestId.toLowerCase()) {
      throw new BadRequestException('Idempotency-Key và requestId phải trùng nhau.');
    }
    const amount = BigInt(body.amountVnd);
    const row = await this.db.partnerAccount.findUnique({ where: { id: parseId(id) }, select: { botId: true } });
    if (!row) throw new BadRequestException('Không tìm thấy đối tác.');
    await assertBotAccess(this.db, admin.id, row.botId, ['OWNER']);
    return this.partners.topUp(parseId(id), admin.id, amount, body.note, requestId, BigInt(body.expectedBalanceVnd), body.evidence);
  }

  @Get(':id/orders')
  async orders(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    const row = await this.db.partnerAccount.findUnique({ where: { id: parseId(id) }, select: { botId: true } });
    if (!row) throw new BadRequestException('Không tìm thấy đối tác.');
    await assertBotAccess(this.db, admin.id, row.botId, ['OWNER']);
    return this.partners.listOrders(parseId(id));
  }

  @Post(':id/wallet-adjustments')
  async adjustWallet(@Param('id') id: string, @Body() body: WalletAdjustmentDto, @CurrentAdmin() admin: { id: bigint }) {
    const partnerId = parseId(id);
    const row = await this.db.partnerAccount.findUnique({ where: { id: partnerId }, select: { botId: true } });
    if (!row) throw new BadRequestException('Không tìm thấy đối tác.');
    await assertBotAccess(this.db, admin.id, row.botId, ['OWNER']);
    return this.partners.adjustWallet(partnerId, admin.id, {
      direction: body.direction, amountVnd: BigInt(body.amountVnd), note: body.note,
      evidence: body.evidence, kind: body.kind,
      expectedBalanceVnd: BigInt(body.expectedBalanceVnd), requestId: body.requestId.toLowerCase(),
    });
  }

  @Post(':id/rotate-token')
  async rotate(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    const row = await this.db.partnerAccount.findUnique({ where: { id: parseId(id) }, select: { botId: true } });
    if (!row) throw new BadRequestException('Không tìm thấy đối tác.');
    await assertBotAccess(this.db, admin.id, row.botId, ['OWNER']);
    return this.partners.rotateToken(parseId(id), admin.id);
  }

  @Patch(':id')
  async active(@Param('id') id: string, @Body() body: ActiveDto, @CurrentAdmin() admin: { id: bigint }) {
    const row = await this.db.partnerAccount.findUnique({ where: { id: parseId(id) }, select: { botId: true } });
    if (!row) throw new BadRequestException('Không tìm thấy đối tác.');
    await assertBotAccess(this.db, admin.id, row.botId, ['OWNER']);
    return this.partners.setActive(parseId(id), admin.id, body.isActive);
  }
}
