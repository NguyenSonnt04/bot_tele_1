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
  IsString,
  Min,
  MinLength,
} from 'class-validator';
import { StockMode } from '@prisma/client';
import { ProductsService } from './products.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class CreateProductDto {
  @IsInt()
  botId: number;

  @IsInt()
  categoryId: number;

  @IsString()
  @MinLength(1)
  name: string;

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

class UpdateProductDto {
  @IsOptional()
  @IsInt()
  categoryId?: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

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
    @Query('bot_id') botIdRaw?: string,
    @Query('category_id') categoryIdRaw?: string,
    @Query('is_active') isActiveRaw?: string,
    @Query('search') search?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.productsService.list({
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

  @Get(':id')
  getById(@Param('id') id: string) {
    return this.productsService.getById(BigInt(id));
  }

  @Post()
  create(
    @Body() dto: CreateProductDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.productsService.create(dto, admin.id);
  }

  @Post('reorder')
  reorder(@Body() dto: ReorderProductsDto) {
    return this.productsService.reorder(BigInt(dto.botId), dto.orderedIds);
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

  @Post(':id/notify-restock')
  notifyRestock(
    @Param('id') id: string,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.productsService.notifyRestock(BigInt(id), admin.id);
  }
}
