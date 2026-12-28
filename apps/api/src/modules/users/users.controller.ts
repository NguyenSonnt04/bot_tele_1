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
  Max, MaxLength,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ImportUserEntry, UsersService } from './users.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class UpdateUserDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MaxLength(64)
  groupName?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean()
  isBlocked?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key])
  @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  pointsBalance?: number;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key])
  @IsInt() @Min(0) @Max(Number.MAX_SAFE_INTEGER)
  expectedBalance?: number;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key]) @IsString()
  requestId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key]) @IsString()
  kind?: 'ADJUSTMENT' | 'GIFT';

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key]) @IsString()
  reason?: string;

  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ obj, key }) => obj[key]) @IsString()
  evidence?: string;
}

class ImportUsersJsonDto {
  @IsInt()
  botId: number;

  @IsArray()
  users: ImportUserEntry[];
}

class BulkDeleteUsersDto {
  @IsInt()
  botId: number;

  @IsArray()
  @IsInt({ each: true })
  ids: number[];
}

@Controller('admin/users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  list(
    @CurrentAdmin() admin: { id: bigint },
    @Query('bot_id') botIdRaw?: string,
    @Query('search') search?: string,
    @Query('telegram_id') telegramId?: string,
    @Query('name') name?: string,
    @Query('username') username?: string,
    @Query('is_blocked') isBlockedRaw?: string,
    @Query('sort_balance') sortBalance?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.usersService.list(admin.id, {
      botId: BigInt(botIdRaw),
      search,
      telegramId,
      name,
      username,
      isBlocked:
        isBlockedRaw === 'true'
          ? true
          : isBlockedRaw === 'false'
            ? false
            : undefined,
      sortBalance:
        sortBalance === 'asc' || sortBalance === 'desc'
          ? sortBalance
          : undefined,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 30,
    });
  }

  @Get(':id')
  getById(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.usersService.getById(BigInt(id), admin.id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.usersService.update(BigInt(id), dto, admin.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.usersService.remove(BigInt(id), admin.id);
  }

  @Post('bulk-delete')
  bulkRemove(
    @Body() dto: BulkDeleteUsersDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.usersService.bulkRemove(BigInt(dto.botId), dto.ids, admin.id);
  }

  @Post('import-json')
  importJson(
    @Body() dto: ImportUsersJsonDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.usersService.importJson(
      BigInt(dto.botId),
      dto.users,
      admin.id,
    );
  }
}
