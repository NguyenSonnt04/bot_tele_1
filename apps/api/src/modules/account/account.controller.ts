import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HostedModeGuard } from '../../common/guards/hosted-mode.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { BillingCycle, PlanCode } from '@bot/shared';
import { AccountService } from './account.service';

class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fullName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  telegramHandle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  bio?: string;
}

class ChangePasswordDto {
  @IsString()
  @MinLength(4)
  currentPassword: string;

  @IsString()
  @MinLength(6)
  @MaxLength(128)
  newPassword: string;
}

class UpdateSubscriptionDto {
  @IsOptional()
  @IsIn(['LITE', 'BASIC', 'PREMIUM'])
  planCode?: PlanCode;

  @IsOptional()
  @IsIn(['MONTHLY', 'QUARTERLY', 'YEARLY'])
  billingCycle?: BillingCycle;

  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  couponCode?: string;

  @IsOptional()
  @IsIn(['VIETQR', 'USDT_BINANCE', 'WALLET_BALANCE'])
  paymentMethod?: 'VIETQR' | 'USDT_BINANCE' | 'WALLET_BALANCE';
}

class ValidateCouponDto {
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  code: string;

  @IsIn(['LITE', 'BASIC', 'PREMIUM'])
  planCode: PlanCode;

  @IsIn(['MONTHLY', 'QUARTERLY', 'YEARLY'])
  billingCycle: BillingCycle;
}

@Controller('admin/account')
@UseGuards(JwtAuthGuard)
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Get('profile')
  getProfile(@CurrentAdmin() admin: { id: bigint }) {
    return this.accountService.getProfile(admin.id);
  }

  @Patch('profile')
  updateProfile(
    @CurrentAdmin() admin: { id: bigint },
    @Body() dto: UpdateProfileDto,
    @Req() req: Request,
  ) {
    return this.accountService.updateProfile(admin.id, dto, req.ip);
  }

  @Post('password')
  changePassword(
    @CurrentAdmin() admin: { id: bigint; sessionId: string },
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.accountService.changePassword(admin.id, dto, req.ip, admin.sessionId);
  }

  @Get('subscription')
  @UseGuards(HostedModeGuard)
  getSubscription(
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
  ) {
    return this.accountService.getSubscription(admin.id, admin.isSuperAdmin);
  }

  @Patch('subscription')
  @UseGuards(HostedModeGuard)
  updateSubscription(
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
    @Body() dto: UpdateSubscriptionDto,
    @Req() req: Request,
  ) {
    return this.accountService.updateSubscription(
      admin.id,
      admin.isSuperAdmin,
      dto,
      req.ip,
    );
  }

  @Post('subscription/validate-coupon')
  @UseGuards(HostedModeGuard)
  validateCoupon(@Body() dto: ValidateCouponDto) {
    return this.accountService.validateCoupon(dto);
  }

  @Get('subscription/coupons')
  @UseGuards(HostedModeGuard)
  listActiveCoupons(
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
  ) {
    if (!admin.isSuperAdmin) {
      throw new ForbiddenException('Chỉ SuperAdmin mới có quyền xem danh sách mã giảm giá');
    }
    return this.accountService.listActiveCoupons();
  }

  @Get('activity')
  listActivity(
    @CurrentAdmin() admin: { id: bigint },
    @Query('category') category?: string,
    @Query('action') action?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.accountService.listActivity(admin.id, {
      category: category || undefined,
      action: action || undefined,
      search,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 25,
    });
  }
}
