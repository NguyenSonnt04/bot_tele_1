import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsObject, IsOptional, IsString, MinLength } from 'class-validator';
import { BotsService } from './bots.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class CreateBotDto {
  @IsString()
  @MinLength(2)
  name: string;

  @IsString()
  @MinLength(10)
  token: string;

  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsObject()
  uiConfigJson?: Record<string, unknown>;
}

class UpdateBotDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  token?: string;

  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsObject()
  uiConfigJson?: Record<string, unknown>;
}

@Controller('admin/bots')
@UseGuards(JwtAuthGuard)
export class BotsController {
  constructor(private readonly botsService: BotsService) {}

  @Get()
  list(@CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean }) {
    return this.botsService.list(admin);
  }

  @Get(':id/custom-emojis')
  listCustomEmojis(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.listCustomEmojis(BigInt(id), admin.id);
  }

  @Get(':id')
  getById(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.getById(BigInt(id), admin.id);
  }

  @Post()
  create(@Body() dto: CreateBotDto, @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.create(dto, admin.id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBotDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.botsService.update(BigInt(id), dto, admin.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.remove(BigInt(id), admin.id);
  }
}
