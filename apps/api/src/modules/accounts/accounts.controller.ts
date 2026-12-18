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
import { IsBoolean, IsOptional, IsString, MinLength } from 'class-validator';
import { AccountStatus } from '@prisma/client';
import { Request } from 'express';
import { AccountsService } from './accounts.service';
import { RestockOptionsDto } from '../products/restock-options.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';

class AddSingleAccountDto extends RestockOptionsDto {
  @IsString()
  @MinLength(1)
  credential: string;

  @IsOptional()
  @IsBoolean()
  checkDuplicate?: boolean;
}

class BulkImportAccountsDto extends RestockOptionsDto {
  @IsString()
  @MinLength(1)
  rawText: string;

  @IsOptional()
  @IsBoolean()
  checkDuplicate?: boolean;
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
