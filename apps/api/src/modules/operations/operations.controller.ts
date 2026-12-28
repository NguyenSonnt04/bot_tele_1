import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  ValidateIf,
  IsString,
  ValidateNested,
} from 'class-validator';
import { AdminRole } from '@prisma/client';
import { salesFilter } from '../orders/admin-status';
import { Response } from 'express';
import type { PlanCode } from '@bot/shared';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { HostedModeGuard } from '../../common/guards/hosted-mode.guard';
import { accountingRoles, assertBotAccess } from '../../common/guards/bot-access';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { buildSafeCsv } from '../../common/csv.util';
import { StaffService } from './staff.service';
import { OperationsService } from './operations.service';

// Reject JSON strings such as "false" before implicit conversion to true.
const rawInput = () => Transform(({ obj, key }) => obj[key], { toClassOnly: true });

class PermissionItemDto {
  @IsInt()
  botId: number;

  @IsEnum(AdminRole)
  role: AdminRole;
}

class CreateStaffDto {
  @rawInput()
  @IsString()
  username: string;

  @rawInput()
  @IsString()
  password: string;

  @rawInput()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isSuperAdmin?: boolean;

  @rawInput()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;

  @rawInput()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  canOwnBots?: boolean;

  @IsOptional()
  @IsIn(['LITE', 'BASIC', 'PREMIUM'])
  planCode?: PlanCode;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PermissionItemDto)
  permissions?: PermissionItemDto[];
}

class UpdateStaffDto {
  @rawInput()
  @IsOptional()
  @IsString()
  password?: string;

  @rawInput()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isSuperAdmin?: boolean;

  @rawInput()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;

  @rawInput()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  canOwnBots?: boolean;

  @IsOptional()
  @IsIn(['LITE', 'BASIC', 'PREMIUM'])
  planCode?: PlanCode;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PermissionItemDto)
  permissions?: PermissionItemDto[];
}

class GrantStaffDto {
  @IsString()
  username: string;

  @IsIn(['INVENTORY', 'SUPPORT', 'ACCOUNTANT'])
  role: AdminRole;
}

class EnqueueBroadcastDto {
  @IsInt()
  botId: number;

  @IsString()
  text: string;

  @IsIn(['ALL_ACTIVE', 'BUYERS_ONLY'])
  audience: 'ALL_ACTIVE' | 'BUYERS_ONLY';

  @IsOptional()
  @IsString()
  buttonLabel?: string;

  @IsOptional()
  @IsString()
  buttonUrl?: string;
}

@Controller('admin/staff')
@UseGuards(JwtAuthGuard, HostedModeGuard)
export class StaffController {
  constructor(private readonly staffService: StaffService) {}

  @Get()
  list(
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
    @Query('bot_id') botId?: string,
  ) {
    return this.staffService.list(admin, botId === undefined ? undefined : BigInt(botId));
  }

  @Post()
  create(
    @Body() dto: CreateStaffDto,
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
    @Query('bot_id') botId?: string,
  ) {
    return this.staffService.create(admin, dto, botId === undefined ? undefined : BigInt(botId));
  }

  @Post('grants')
  grant(
    @Body() dto: GrantStaffDto,
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
    @Query('bot_id') botId?: string,
  ) {
    if (!botId) throw new BadRequestException('Thiếu tham số bot_id');
    return this.staffService.grant(admin, BigInt(botId), dto.username, dto.role);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateStaffDto,
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
    @Query('bot_id') botId?: string,
  ) {
    return this.staffService.update(admin, BigInt(id), dto, botId === undefined ? undefined : BigInt(botId));
  }

  @Delete(':id')
  remove(
    @Param('id') id: string,
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
    @Query('bot_id') botId?: string,
  ) {
    return this.staffService.remove(admin, BigInt(id), botId === undefined ? undefined : BigInt(botId));
  }
}

@Controller('admin/audit-logs')
@UseGuards(JwtAuthGuard)
export class AuditController {
  constructor(private readonly operationsService: OperationsService) {}

  @Get()
  list(
    @CurrentAdmin() admin: { id: bigint; isSuperAdmin: boolean },
    @Query('bot_id') botIdRaw?: string,
    @Query('action') action?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.operationsService.listAuditLogs(admin, {
      botId: botIdRaw && botIdRaw !== 'all' ? BigInt(botIdRaw) : undefined,
      action: action || undefined,
      search,
      page: page ? Number(page) : 1,
      pageSize: pageSize ? Number(pageSize) : 30,
    });
  }
}

@Controller('admin/broadcast')
@UseGuards(JwtAuthGuard)
export class BroadcastController {
  constructor(private readonly operationsService: OperationsService) {}

  @Get('summary')
  summary(@CurrentAdmin() admin: { id: bigint }, @Query('bot_id') botIdRaw?: string) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    return this.operationsService.getBroadcastSummary(BigInt(botIdRaw), admin.id);
  }

  @Post()
  enqueue(
    @Body() dto: EnqueueBroadcastDto,
    @CurrentAdmin() admin: { id: bigint },
  ) {
    return this.operationsService.enqueueBroadcast(admin.id, {
      botId: BigInt(dto.botId),
      text: dto.text,
      audience: dto.audience,
      buttonLabel: dto.buttonLabel,
      buttonUrl: dto.buttonUrl,
    });
  }
}

@Controller('admin/exports')
@UseGuards(JwtAuthGuard)
export class ExportsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('orders.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportOrdersCsv(
    @Query('bot_id') botIdRaw: string | undefined,
    @Query('status') status: string | undefined,
    @CurrentAdmin() admin: { id: bigint },
    @Res() res: Response,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('method') method?: string,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    const botId = BigInt(botIdRaw);
    await assertBotAccess(this.prisma, admin.id, botId, accountingRoles);

    const orders = await this.prisma.order.findMany({
      where: {
        botId,
        botUser: { botId },
        product: { botId },
        ...salesFilter({ status, search, from, to, method }),
      },
      orderBy: { id: 'desc' },
      take: 5000,
      include: {
        botUser: {
          select: { telegramUserId: true, username: true, firstName: true },
        },
        product: { select: { name: true } },
      },
    });

    const csv = buildSafeCsv(
      [
        'Mã đơn',
        'Telegram ID',
        'Username',
        'Tên khách',
        'Sản phẩm',
        'Số lượng',
        'Đơn giá (VND)',
        'Tổng tiền (VND)',
        'Trạng thái',
        'Phương thức',
        'Ngày tạo',
        'Ngày thanh toán',
      ],
      orders.map((o) => {
        const snap = o.productSnapshotJson as { name?: string };
        return [
          o.orderCode,
          o.botUser.telegramUserId.toString(),
          o.botUser.username ? `@${o.botUser.username}` : '',
          o.botUser.firstName ?? '',
          snap?.name ?? o.product.name,
          o.quantity,
          o.unitPriceVnd.toString(),
          o.totalVnd.toString(),
          o.adminStatus ?? o.status,
          o.paymentMethod,
          o.createdAt.toISOString(),
          o.paidAt ? o.paidAt.toISOString() : '',
        ];
      }),
    );

    await this.audit.log({
      actorId: admin.id,
      botId,
      action: 'EXPORT_ORDERS_CSV',
      targetType: 'orders',
      metadataRedacted: { rowCount: orders.length, status: status ?? 'ALL' },
    });

    const filename = `orders-bot-${botId}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Get('users.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportUsersCsv(
    @Query('bot_id') botIdRaw: string | undefined,
    @CurrentAdmin() admin: { id: bigint },
    @Res() res: Response,
  ) {
    if (!botIdRaw) throw new BadRequestException('Thiếu tham số bot_id');
    const botId = BigInt(botIdRaw);
    await assertBotAccess(this.prisma, admin.id, botId, accountingRoles);

    const users = await this.prisma.botUser.findMany({
      where: { botId },
      orderBy: { id: 'desc' },
      take: 10000,
      include: { _count: { select: { orders: { where: { botId } } } } },
    });

    const csv = buildSafeCsv(
      [
        'ID',
        'Telegram ID',
        'Tên hiển thị',
        'Username',
        'Số dư (VND)',
        'Số đơn',
        'Trạng thái',
        'Ngày tham gia',
      ],
      users.map((u) => [
        u.id.toString(),
        u.telegramUserId.toString(),
        [u.firstName, u.lastName].filter(Boolean).join(' '),
        u.username ? `@${u.username}` : '',
        u.pointsBalance.toString(),
        u._count.orders,
        u.adminBlocked ? 'Đã chặn' : u.isBlocked ? 'Không nhận được tin Telegram' : 'Hoạt động',
        u.firstSeenAt.toISOString(),
      ]),
    );

    await this.audit.log({
      actorId: admin.id,
      botId,
      action: 'EXPORT_USERS_CSV',
      targetType: 'bot_users',
      metadataRedacted: { rowCount: users.length },
    });

    const filename = `users-bot-${botId}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }
}
