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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
} from 'class-validator';
import { CategoriesService } from './categories.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class CategoryDescriptionDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  descriptionEn?: string | null;
}

class CreateCategoryDto extends CategoryDescriptionDto {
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

class UpdateCategoryDto extends CategoryDescriptionDto {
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

  @Post('banner')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  uploadBanner(
    @CurrentAdmin() admin: { id: bigint },
    @Query('bot_id') botIdRaw?: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.categoriesService.uploadBanner(BigInt(botIdRaw), admin.id, file?.buffer);
  }

  @Get()
  list(@CurrentAdmin() admin: { id: bigint }, @Query('bot_id') botIdRaw?: string) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.categoriesService.list(BigInt(botIdRaw), admin.id);
  }

  @Post()
  create(
    @Body() dto: CreateCategoryDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.categoriesService.create(dto, admin.id);
  }

  @Post('reorder')
  reorder(@Body() dto: ReorderCategoriesDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.categoriesService.reorder(BigInt(dto.botId), dto.orderedIds, admin.id);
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
