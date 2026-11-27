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
  IsInt,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { CategoriesService } from './categories.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class CreateCategoryDto {
  @IsInt()
  botId: number;

  @IsOptional()
  @IsInt()
  parentId?: number | null;

  @IsString()
  @MinLength(1)
  name: string;

  @IsOptional()
  @IsString()
  imageUrl?: string | null;

  @IsOptional()
  @IsString()
  iconEmoji?: string | null;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class UpdateCategoryDto {
  @IsOptional()
  @IsInt()
  parentId?: number | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsString()
  imageUrl?: string | null;

  @IsOptional()
  @IsString()
  iconEmoji?: string | null;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class ReorderCategoriesDto {
  @IsInt()
  botId: number;

  @IsArray()
  @IsInt({ each: true })
  orderedIds: number[];
}

@Controller('admin/categories')
@UseGuards(JwtAuthGuard)
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  list(@Query('bot_id') botIdRaw?: string) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.categoriesService.list(BigInt(botIdRaw));
  }

  @Post()
  create(
    @Body() dto: CreateCategoryDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.categoriesService.create(dto, admin.id);
  }

  @Post('reorder')
  reorder(@Body() dto: ReorderCategoriesDto) {
    return this.categoriesService.reorder(BigInt(dto.botId), dto.orderedIds);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCategoryDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.categoriesService.update(BigInt(id), dto, admin.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.categoriesService.remove(BigInt(id), admin.id);
  }
}
