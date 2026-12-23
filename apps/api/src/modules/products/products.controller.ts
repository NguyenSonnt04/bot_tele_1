import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsObject,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { ProductSettings } from '@bot/shared';
import { StockMode } from '@prisma/client';
import { ProductsService } from './products.service';
import { ProductNoticeDto } from './restock-options.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class SupplierMappingDto {
  @IsOptional() @IsInt() @Min(1)
  supplierId?: number | null;

  @IsOptional() @IsString() @MaxLength(150)
  supplierSku?: string | null;

  @IsOptional() @IsInt() @Min(0) @Max(5256000)
  supplierMinMinutes?: number;

  @IsOptional() @IsInt() @Min(1) @Max(1000000000)
  supplierMaxCostVnd?: number | null;
}

class CreateProductDto extends SupplierMappingDto {
  @IsInt()
  botId: number;

  @IsOptional()
  @IsInt()
  categoryId?: number | null;

  @IsString()
  @MinLength(1)
  name: string;

  @IsOptional()
  @IsObject()
  settingsJson?: ProductSettings;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsInt()
  @Min(1)
  priceVnd: number;

  @IsOptional()
  @IsEnum(StockMode)
  stockMode?: StockMode;

  @IsOptional()
  @IsString()
  infiniteContent?: string | null;

  @IsOptional()
  @IsString()
  warrantyCode?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  warrantyHours?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxQuantityPerOrder?: number;

  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

class UpdateProductDto extends SupplierMappingDto {
  @IsOptional() @IsInt() @Min(0)
  previousFormRemaining?: number | null;

  @IsOptional()
  @IsInt()
  categoryId?: number | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsObject()
  settingsJson?: ProductSettings;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  priceVnd?: number;

  @IsOptional()
  @IsEnum(StockMode)
  stockMode?: StockMode;

  @IsOptional()
  @IsString()
  infiniteContent?: string | null;

  @IsOptional()
  @IsString()
  warrantyCode?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  warrantyHours?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxQuantityPerOrder?: number;

  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

class ReorderProductsDto {
  @IsInt()
  botId: number;

  @IsArray()
  @IsInt({ each: true })
  orderedIds: number[];
}

@Controller('admin/products')
@UseGuards(JwtAuthGuard)
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  list(
    @CurrentAdmin() admin: { id: bigint },
    @Query('bot_id') botIdRaw?: string,
    @Query('category_id') categoryIdRaw?: string,
    @Query('is_active') isActiveRaw?: string,
    @Query('search') search?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.productsService.list(admin.id, {
      botId: BigInt(botIdRaw),
      categoryId: categoryIdRaw ? BigInt(categoryIdRaw) : undefined,
      isActive:
        isActiveRaw === 'true'
          ? true
          : isActiveRaw === 'false'
            ? false
            : undefined,
      search,
    });
  }

  @Get('price-groups')
  priceGroups(@Query('bot_id') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    if (!botId) throw new BadRequestException('Thiếu bot_id');
    return this.productsService.priceGroups(BigInt(botId), admin.id);
  }

  @Get(':id')
  getById(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.productsService.getById(BigInt(id), admin.id);
  }

  @Post()
  create(
    @Body() dto: CreateProductDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.productsService.create(dto, admin.id);
  }

  @Post('reorder')
  reorder(@Body() dto: ReorderProductsDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.productsService.reorder(BigInt(dto.botId), dto.orderedIds, admin.id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.productsService.update(BigInt(id), dto, admin.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.productsService.remove(BigInt(id), admin.id);
  }

  @Get(':id/restock-options')
  restockOptions(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.productsService.restockOptions(BigInt(id), admin.id);
  }

  @Post(':id/notify-restock')
  notifyRestock(
    @Param('id') id: string,
    @CurrentAdmin() admin: { id: bigint },
    @Body() dto: ProductNoticeDto,
  ) {
    return this.productsService.notifyRestock(BigInt(id), admin.id, dto);
  }
}
