import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsInt, IsOptional, IsString } from 'class-validator';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

class CreateDemoUserDto {
  @IsInt()
  botId: number;

  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsString()
  firstName?: string;
}

@Controller('admin/users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  list(
    @Query('bot_id') botIdRaw?: string,
    @Query('search') search?: string,
    @Query('is_blocked') isBlockedRaw?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.usersService.list({
      botId: BigInt(botIdRaw),
      search,
      isBlocked:
        isBlockedRaw === 'true'
          ? true
          : isBlockedRaw === 'false'
            ? false
            : undefined,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 30,
    });
  }

  @Get(':id')
  getById(@Param('id') id: string) {
    return this.usersService.getById(BigInt(id));
  }

  @Post('demo')
  createDemo(@Body() dto: CreateDemoUserDto) {
    return this.usersService.createDemoUser(
      BigInt(dto.botId),
      dto.username,
      dto.firstName,
    );
  }
}
