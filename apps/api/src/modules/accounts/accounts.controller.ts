import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsString, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { duplicateActions, duplicateCriteria, duplicateScopes, type DuplicateOptions } from '@bot/shared';
import { AccountStatus } from '@prisma/client';
import { Request } from 'express';
import { AccountsService } from './accounts.service';
import { RestockOptionsDto } from '../products/restock-options.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

export class AccountImportDto extends RestockOptionsDto implements Partial<DuplicateOptions> {
  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  checkDuplicate?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(duplicateCriteria)
  duplicateCriterion?: DuplicateOptions['duplicateCriterion'];

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(duplicateScopes)
  duplicateScope?: DuplicateOptions['duplicateScope'];

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  duplicateCaseSensitive?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(duplicateActions)
  duplicateAction?: DuplicateOptions['duplicateAction'];

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(32)
  duplicateDelimiter?: string;

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(1000)
  duplicateFieldIndex?: number;

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(128)
  duplicateJsonKey?: string;

  @Type(() => Object)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(256)
  duplicatePattern?: string;
}

class AddSingleAccountDto extends AccountImportDto {
  @IsString()
  @MinLength(1)
  credential: string;
}

class BulkImportAccountsDto extends AccountImportDto {
  @IsString()
  @MinLength(1)
  rawText: string;
}

class AccountSelectionDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(Number.MAX_SAFE_INTEGER, { each: true })
  ids: number[];
}

class UpdateAccountDto {
  @IsString()
  @MinLength(1)
  credential: string;
}

@Controller('admin')
@UseGuards(JwtAuthGuard)
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get('products/:productId/accounts')
  listForProduct(
    @CurrentAdmin() admin: { id: bigint },
    @Param('productId') productId: string,
    @Query('status') status?: AccountStatus,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.accountsService.listForProduct(admin.id, {
      productId: BigInt(productId),
      status,
      search,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 50,
    });
  }

  @Post('products/:productId/accounts')
  addSingle(
    @Param('productId') productId: string,
    @Body() dto: AddSingleAccountDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.accountsService.addSingle(BigInt(productId), dto, admin.id);
  }

  @Post('products/:productId/accounts/bulk')
  addBulk(
    @Param('productId') productId: string,
    @Body() dto: BulkImportAccountsDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.accountsService.addBulk(BigInt(productId), dto, admin.id);
  }

  @Post('products/:productId/accounts/bulk-delete')
  removeMany(
    @Param('productId') productId: string,
    @Body() dto: AccountSelectionDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.accountsService.removeMany(BigInt(productId), dto.ids.map(id => BigInt(id)), admin.id);
  }

  @Post('products/:productId/accounts/bulk-reveal')
  @Header('Cache-Control', 'no-store')
  revealMany(
    @Param('productId') productId: string,
    @Body() dto: AccountSelectionDto,
    @CurrentAdmin() admin: { id: bigint },
    @Req() req: Request,
  ) {
    return this.accountsService.revealMany(BigInt(productId), dto.ids.map(id => BigInt(id)), admin.id, req.ip);
  }

  @Get('accounts/:id/reveal')
  @Header('Cache-Control', 'no-store')
  reveal(
    @Param('id') id: string,
    @CurrentAdmin() admin: { id: bigint },
    @Req() req: Request,
  ) {
    return this.accountsService.reveal(BigInt(id), admin.id, req.ip);
  }

  @Patch('accounts/:id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateAccountDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.accountsService.updateCredential(
      BigInt(id),
      dto.credential,
      admin.id,
    );
  }

  @Delete('accounts/:id')
  remove(@Param('id') id: string, @CurrentAdmin() admin: { id: bigint }) {
    return this.accountsService.remove(BigInt(id), admin.id);
  }
}
