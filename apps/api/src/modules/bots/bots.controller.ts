import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsObject, IsOptional, IsString, Matches, MinLength, ValidateIf } from 'class-validator';
import { BotsService } from './bots.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

function parseId(raw: string) {
  if (!/^[1-9]\d{0,18}$/.test(raw) || BigInt(raw) > 9223372036854775807n) {
    throw new BadRequestException('Mã không hợp lệ.');
  }
  return BigInt(raw);
}

class RestoreDto {
  @Transform(({ obj, key }) => obj[key], { toClassOnly: true })
  @Matches(/^[a-f0-9]{64}$/)
  version!: string;
}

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

  @Transform(({ obj, key }) => obj[key], { toClassOnly: true })
  @ValidateIf((_, value) => value !== undefined)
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

  @Transform(({ obj, key }) => obj[key], { toClassOnly: true })
  @ValidateIf((_, value) => value !== undefined)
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

  @Get(':id/template-versions')
  @Header('Cache-Control', 'no-store')
  history(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.templateHistory(parseId(id), admin.id);
  }

  @Post(':id/template-versions/:versionId/restore')
  @Header('Cache-Control', 'no-store')
  restore(@Param('id') id: string, @Param('versionId') versionId: string, @Body() body: RestoreDto,
    @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.restoreTemplates(parseId(id), admin.id, parseId(versionId), body.version);
  }

  @Get(':id/custom-emojis')
  listCustomEmojis(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.listCustomEmojis(parseId(id), admin.id);
  }

  @Get(':id')
  getById(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.getById(parseId(id), admin.id);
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
    return this.botsService.update(parseId(id), dto, admin.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.botsService.remove(parseId(id), admin.id);
  }
}
