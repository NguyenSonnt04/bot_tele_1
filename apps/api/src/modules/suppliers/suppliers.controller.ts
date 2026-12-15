import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { assertBotAccess, inventoryRoles } from '../../common/guards/bot-access';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { isNastele, SupplierApi } from './supplier-api';
import { normalizePublicSupplierEndpoint } from './public-supplier-http';

class EditSupplierDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100)
  name?: string;

  @IsOptional() @IsString() @MinLength(1) @MaxLength(2000)
  apiKey?: string;

  @IsOptional() @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  lowBalanceVnd?: number;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

class CreateSupplierDto extends EditSupplierDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100)
  endpointName?: string;

  @IsOptional() @IsString() @MaxLength(500)
  endpointUrl?: string;
}

const publicFields = {
  id: true, name: true, endpoint: true, lowBalanceVnd: true, isActive: true,
} satisfies Prisma.SupplierConnectionSelect;

function parseId(value: string) {
  if (!/^[1-9]\d{0,17}$/.test(value ?? '')) throw new BadRequestException('Thiếu mã hợp lệ.');
  return BigInt(value);
}

@Controller('admin/suppliers')
@UseGuards(JwtAuthGuard)
export class SuppliersController {
  constructor(
    private readonly db: PrismaService,
    private readonly crypto: CryptoService,
    private readonly api: SupplierApi,
    private readonly audit: AuditService,
  ) {}

  @Get('choices')
  async choices(@Query('bot_id') value: string, @CurrentAdmin() admin: { id: bigint }) {
    const botId = parseId(value);
    await assertBotAccess(this.db, admin.id, botId, inventoryRoles);
    const suppliers = await this.db.supplierConnection.findMany({
      where: { botId }, select: { id: true, name: true, isActive: true, endpoint: true }, orderBy: { name: 'asc' },
    });
    return suppliers.map(({ endpoint, ...supplier }) => ({ ...supplier, activationOnly: isNastele(endpoint) }));
  }

  @Get()
  async list(@Query('bot_id') value: string, @CurrentAdmin() admin: { id: bigint }) {
    const botId = parseId(value);
    await assertBotAccess(this.db, admin.id, botId, ['OWNER']);
    const suppliers = await this.db.supplierConnection.findMany({
      where: { botId }, select: publicFields, orderBy: { name: 'asc' },
    });
    return { suppliers, endpoints: this.api.endpoints() };
  }

  @Post()
  async create(@Query('bot_id') value: string, @Body() dto: CreateSupplierDto, @CurrentAdmin() admin: { id: bigint }) {
    const botId = parseId(value);
    await assertBotAccess(this.db, admin.id, botId, ['OWNER']);
    const name = dto.name?.trim();
    const key = dto.apiKey?.trim();
    const endpoints = this.api.endpoints();
    let endpoint: string;
    if (dto.endpointUrl != null && !dto.endpointName) {
      try { endpoint = normalizePublicSupplierEndpoint(dto.endpointUrl); }
      catch { throw new BadRequestException('Nhập URL gốc HTTPS công khai của API, không kèm thông tin đăng nhập hoặc tham số.'); }
    } else if (dto.endpointName && dto.endpointUrl == null && Object.hasOwn(endpoints, dto.endpointName)) {
      endpoint = endpoints[dto.endpointName];
    } else {
      throw new BadRequestException('Chọn loại kết nối hoặc nhập địa chỉ API của shop.');
    }
    if (!name || !key || /[\r\n]/.test(key)) throw new BadRequestException('Nhập tên shop và API key hợp lệ.');
    const data = {
      botId, name, endpoint, apiKeyEncrypted: this.crypto.encrypt(key),
      lowBalanceVnd: BigInt(dto.lowBalanceVnd ?? 0), isActive: dto.isActive ?? true,
    };
    const wallet = await this.api.wallet(data);
    const record = await this.db.supplierConnection.create({ data: { ...data, walletId: wallet.id }, select: publicFields });
    await this.audit.log({ actorId: admin.id, botId, action: 'SUPPLIER_CREATE', targetType: 'supplier_connections', targetId: record.id });
    return record;
  }

  @Patch(':id')
  async update(@Param('id') value: string, @Body() dto: EditSupplierDto, @CurrentAdmin() admin: { id: bigint }) {
    const record = await this.getOwned(value, admin.id);
    const name = dto.name?.trim();
    const key = dto.apiKey?.trim();
    if ((dto.name != null && !name) || (dto.apiKey != null && (!key || /[\r\n]/.test(key)))) {
      throw new BadRequestException('Nhập tên shop và API key hợp lệ.');
    }
    const apiKeyEncrypted = key ? this.crypto.encrypt(key) : undefined;
    if (key && isNastele(record.endpoint) && key !== this.crypto.decrypt(record.apiKeyEncrypted)) {
      throw new BadRequestException('Tạo kết nối Nastele mới khi đổi API key để các đơn cũ vẫn gắn đúng ví.');
    }
    if (apiKeyEncrypted) await this.api.balance({ ...record, apiKeyEncrypted });
    const updated = await this.db.supplierConnection.update({
      where: { id: record.id },
      data: { name, apiKeyEncrypted, isActive: dto.isActive ?? undefined,
        lowBalanceVnd: dto.lowBalanceVnd == null ? undefined : BigInt(dto.lowBalanceVnd) },
      select: publicFields,
    });
    await this.audit.log({ actorId: admin.id, botId: record.botId, action: 'SUPPLIER_UPDATE', targetType: 'supplier_connections', targetId: record.id });
    return updated;
  }

  @Get(':id/balance')
  async balance(@Param('id') value: string, @CurrentAdmin() admin: { id: bigint }) {
    const record = await this.getOwned(value, admin.id);
    const balanceVnd = await this.api.balance(record);
    return { balanceVnd, low: balanceVnd < record.lowBalanceVnd };
  }

  @Get(':id/products')
  async catalog(@Param('id') value: string, @Query('bot_id') bot: string, @CurrentAdmin() admin: { id: bigint }) {
    const botId = parseId(bot);
    await assertBotAccess(this.db, admin.id, botId, inventoryRoles);
    const record = await this.db.supplierConnection.findFirst({ where: { id: parseId(value), botId } });
    if (!record) throw new NotFoundException('Không tìm thấy shop nguồn.');
    return this.api.catalog(record);
  }

  private async getOwned(value: string, actorId: bigint) {
    const record = await this.db.supplierConnection.findUnique({ where: { id: parseId(value) } });
    if (!record) throw new NotFoundException('Không tìm thấy shop nguồn.');
    await assertBotAccess(this.db, actorId, record.botId, ['OWNER']);
    return record;
  }
}
