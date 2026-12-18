import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import {
  BillingCycle,
  getPlanCyclePricing,
  getSubscriptionPlan,
  normalizeBillingCycle,
  normalizePlanCode,
  PlanCode,
  SUBSCRIPTION_PLANS,
} from '@bot/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { managedStaffWhere } from '../../common/guards/bot-access';
import { passwordChangeError } from '../../common/admin-security';

export type { BillingCycle, PlanCode };

interface CouponRow {
  id: bigint;
  code: string;
  description: string | null;
  discount_type: 'PERCENT' | 'FIXED_VND';
  discount_value: number;
  max_discount_vnd: number | null;
  min_order_vnd: number;
  applicable_plans: string[];
  max_uses: number | null;
  used_count: number;
  expires_at: Date | null;
  is_active: boolean;
}

const DEFAULT_COUPONS = [
  {
    code: 'WELCOME10',
    description: 'Giảm 10% (tối đa 100.000đ) cho mọi gói đăng ký',
    discountType: 'PERCENT' as const,
    discountValue: 10,
    maxDiscountVnd: 100000,
    minOrderVnd: 0,
    applicablePlans: [] as string[],
  },
  {
    code: 'PRO20',
    description: 'Giảm 20% (tối đa 250.000đ) cho gói Basic & Premium',
    discountType: 'PERCENT' as const,
    discountValue: 20,
    maxDiscountVnd: 250000,
    minOrderVnd: 100000,
    applicablePlans: ['BASIC', 'PREMIUM'],
  },
  {
    code: 'GIAM50K',
    description: 'Giảm trực tiếp 50.000đ cho đơn từ 100.000đ',
    discountType: 'FIXED_VND' as const,
    discountValue: 50000,
    maxDiscountVnd: null as number | null,
    minOrderVnd: 100000,
    applicablePlans: [] as string[],
  },
];

const CATEGORY_PREFIXES: Record<string, string[]> = {
  security: ['ADMIN_LOGIN', 'ACCOUNT_PASSWORD', 'REVEAL', 'EXPORT_'],
  account: ['ACCOUNT_'],
  store: ['BOT_', 'CATEGORY_', 'PRODUCT_', 'ACCOUNT_IMPORT'],
  operations: ['ORDER_', 'TICKET_', 'BROADCAST_', 'USER_', 'STAFF_'],
};

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getProfile(adminId: bigint) {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
      include: {
        permissions: {
          include: {
            bot: {
              select: { id: true, name: true, username: true, isActive: true },
            },
          },
          orderBy: { botId: 'asc' },
        },
      },
    });

    if (!admin || !admin.isActive) {
      throw new UnauthorizedException(
        'Tài khoản không tồn tại hoặc đã bị khoá',
      );
    }

    const [totalActions, lastLogin, totalBotsCount] = await Promise.all([
      this.prisma.auditLog.count({ where: { actorId: adminId } }),
      this.prisma.auditLog.findFirst({
        where: { actorId: adminId, action: 'ADMIN_LOGIN' },
        orderBy: { id: 'desc' },
        select: { createdAt: true, ipAddress: true },
      }),
      admin.isSuperAdmin
        ? this.prisma.bot.count()
        : Promise.resolve(admin.permissions.length),
    ]);

    const normalizedPlanCode = normalizePlanCode(admin.planCode);
    const normalizedBillingCycle = normalizeBillingCycle(
      admin.planBillingCycle,
      normalizedPlanCode,
    );

    return {
      id: admin.id,
      username: admin.username,
      fullName: admin.fullName,
      email: admin.email,
      phone: admin.phone,
      telegramHandle: admin.telegramHandle,
      bio: admin.bio,
      planCode: normalizedPlanCode,
      planBillingCycle: normalizedBillingCycle,
      planExpiresAt: admin.planExpiresAt,
      isSuperAdmin: admin.isSuperAdmin,
      isActive: admin.isActive,
      createdAt: admin.createdAt,
      updatedAt: admin.updatedAt,
      permissions: admin.permissions.map((p) => ({
        botId: p.botId,
        role: p.role,
        bot: p.bot,
      })),
      stats: {
        totalActions,
        botsManaged: totalBotsCount,
        lastLoginAt: lastLogin?.createdAt ?? null,
        lastLoginIp: lastLogin?.ipAddress ?? null,
      },
    };
  }

  async updateProfile(
    adminId: bigint,
    dto: {
      fullName?: string;
      email?: string;
      phone?: string;
      telegramHandle?: string;
      bio?: string;
    },
    ipAddress?: string,
  ) {
    const clean = (val?: string) => {
      if (val === undefined) return undefined;
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : null;
    };

    const email = clean(dto.email);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Địa chỉ email không đúng định dạng');
    }

    let telegramHandle = clean(dto.telegramHandle);
    if (telegramHandle && !telegramHandle.startsWith('@')) {
      telegramHandle = `@${telegramHandle}`;
    }

    await this.prisma.adminUser.update({
      where: { id: adminId },
      data: {
        ...(dto.fullName !== undefined ? { fullName: clean(dto.fullName) } : {}),
        ...(dto.email !== undefined ? { email } : {}),
        ...(dto.phone !== undefined ? { phone: clean(dto.phone) } : {}),
        ...(dto.telegramHandle !== undefined ? { telegramHandle } : {}),
        ...(dto.bio !== undefined ? { bio: clean(dto.bio) } : {}),
      },
    });

    await this.audit.log({
      actorId: adminId,
      action: 'ACCOUNT_PROFILE_UPDATE',
      targetType: 'admin_users',
      targetId: adminId,
      ipAddress,
      metadataRedacted: {
        updatedFields: Object.keys(dto).filter(
          (k) => dto[k as keyof typeof dto] !== undefined,
        ),
      },
    });

    return this.getProfile(adminId);
  }

  async changePassword(
    adminId: bigint,
    dto: { currentPassword: string; newPassword: string },
    ipAddress?: string,
    sessionId?: string,
  ) {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
    });
    if (!admin || !admin.isActive) {
      throw new UnauthorizedException('Tài khoản không tồn tại hoặc đã bị khoá');
    }

    const matches = await bcrypt.compare(
      dto.currentPassword,
      admin.passwordHash,
    );
    if (!matches) {
      throw new BadRequestException('Mật khẩu hiện tại không chính xác');
    }

    const nextPwd = dto.newPassword.trim();
    const validationError = passwordChangeError(nextPwd);
    if (validationError) throw new BadRequestException(validationError);
    if (nextPwd === dto.currentPassword) {
      throw new BadRequestException(
        'Mật khẩu mới phải khác với mật khẩu hiện tại',
      );
    }

    const passwordHash = await bcrypt.hash(nextPwd, 10);
    await this.prisma.$transaction(async tx => {
      const updated = await tx.adminUser.updateMany({
        where: { id: adminId, passwordHash: admin.passwordHash, isActive: true },
        data: { passwordHash },
      });
      if (!updated.count) throw new UnauthorizedException('Vui lòng đăng nhập lại.');
      await tx.adminSession.updateMany({
        where: { adminUserId: adminId, revokedAt: null, ...(sessionId ? { id: { not: sessionId } } : {}) },
        data: { revokedAt: new Date() },
      });
    });

    await this.audit.log({
      actorId: adminId,
      action: 'ACCOUNT_PASSWORD_CHANGE',
      targetType: 'admin_users',
      targetId: adminId,
      ipAddress,
      metadataRedacted: { changedAt: new Date().toISOString() },
    });

    return {
      updated: true,
      message: 'Đã đổi mật khẩu thành công.',
    };
  }

  async getSubscription(adminId: bigint, isSuperAdmin: boolean) {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
      include: { permissions: { where: { role: 'OWNER' }, select: { botId: true } } },
    });
    if (!admin || !admin.isActive) {
      throw new UnauthorizedException('Tài khoản không tồn tại hoặc đã bị khoá');
    }

    const planCode = normalizePlanCode(admin.planCode);
    const currentPlan = getSubscriptionPlan(planCode);
    const billingCycle = normalizeBillingCycle(
      admin.planBillingCycle,
      planCode,
    );
    const cyclePricing = getPlanCyclePricing(currentPlan, billingCycle);

    const allowedBotIds = admin.permissions.map(p => p.botId);
    const botWhere: Prisma.BotWhereInput = isSuperAdmin
      ? {}
      : { id: { in: allowedBotIds.length > 0 ? allowedBotIds : [-1n] } };

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const [botsCount, productsCount, staffCount, ordersThisMonth, history] =
      await Promise.all([
        this.prisma.bot.count({ where: botWhere }),
        this.prisma.product.count({
          where: {
            isArchived: false,
            ...(isSuperAdmin
              ? {}
              : {
                  botId: {
                    in: allowedBotIds.length > 0 ? allowedBotIds : [-1n],
                  },
                }),
          },
        }),
        this.prisma.adminUser.count({ where: isSuperAdmin ? { isActive: true } : managedStaffWhere(adminId) }),
        this.prisma.order.count({
          where: {
            createdAt: { gte: monthStart },
            ...(isSuperAdmin
              ? {}
              : {
                  botId: {
                    in: allowedBotIds.length > 0 ? allowedBotIds : [-1n],
                  },
                }),
          },
        }),
        this.prisma.auditLog.findMany({
          where: {
            actorId: adminId,
            action: {
              in: ['ACCOUNT_PLAN_CHANGE', 'ACCOUNT_SUBSCRIPTION_UPDATE'],
            },
          },
          orderBy: { id: 'desc' },
          take: 12,
          select: {
            id: true,
            action: true,
            metadataRedacted: true,
            createdAt: true,
          },
        }),
      ]);

    const defaultExpiry =
      admin.planExpiresAt ??
      new Date(
        admin.createdAt.getTime() +
          cyclePricing.durationDays * 24 * 60 * 60 * 1000,
      );

    return {
      current: {
        planCode,
        planName: currentPlan.name,
        billingCycle,
        durationDays: cyclePricing.durationDays,
        priceVnd: cyclePricing.priceVnd,
        status:
          defaultExpiry && defaultExpiry.getTime() < Date.now()
            ? 'EXPIRED'
            : 'ACTIVE',
        startedAt: admin.createdAt,
        expiresAt: defaultExpiry,
        autoRenew: admin.planAutoRenew,
        limits: currentPlan.limits,
        entitlements: currentPlan.entitlements,
      },
      usage: {
        botsCount,
        productsCount,
        staffCount,
        ordersThisMonth,
      },
      plans: SUBSCRIPTION_PLANS,
      history,
    };
  }

  private couponsBootstrapped = false;

  private async ensureDefaultCoupons() {
    if (this.couponsBootstrapped) return;
    const countRows = await this.prisma.$queryRaw<{ cnt: bigint }[]>`
      SELECT COUNT(*)::bigint AS cnt FROM subscription_coupons
    `;
    const total = Number(countRows[0]?.cnt ?? 0n);
    if (total === 0) {
      for (const c of DEFAULT_COUPONS) {
        await this.prisma.$executeRaw`
          INSERT INTO subscription_coupons (
            code, description, discount_type, discount_value, max_discount_vnd, min_order_vnd, applicable_plans, is_active, updated_at
          )
          VALUES (
            ${c.code},
            ${c.description},
            ${c.discountType}::"DiscountType",
            ${c.discountValue},
            ${c.maxDiscountVnd},
            ${c.minOrderVnd},
            ${c.applicablePlans}::text[],
            true,
            NOW()
          )
          ON CONFLICT (code) DO NOTHING
        `;
      }
    }
    this.couponsBootstrapped = true;
  }

  async listActiveCoupons() {
    await this.ensureDefaultCoupons();
    const rows = await this.prisma.$queryRaw<CouponRow[]>`
      SELECT id, code, description, discount_type::text AS discount_type,
             discount_value, max_discount_vnd, min_order_vnd, applicable_plans,
             max_uses, used_count, expires_at, is_active
      FROM subscription_coupons
      WHERE is_active = true
        AND (expires_at IS NULL OR expires_at > NOW())
        AND (max_uses IS NULL OR used_count < max_uses)
      ORDER BY id ASC
    `;

    return rows.map((r) => ({
      code: r.code,
      description: r.description,
      discountType: r.discount_type,
      discountValue: r.discount_value,
      maxDiscountVnd: r.max_discount_vnd,
      minOrderVnd: r.min_order_vnd,
      applicablePlans: r.applicable_plans ?? [],
      expiresAt: r.expires_at,
    }));
  }

  async validateCoupon(dto: {
    code: string;
    planCode: PlanCode;
    billingCycle: BillingCycle;
  }) {
    await this.ensureDefaultCoupons();
    const normalizedCode = dto.code.trim().toUpperCase();
    if (!normalizedCode) {
      throw new BadRequestException('Vui lòng nhập mã giảm giá');
    }

    const planMeta = SUBSCRIPTION_PLANS.find((p) => p.code === dto.planCode);
    if (!planMeta) {
      throw new BadRequestException('Gói đăng ký không hợp lệ');
    }
    if (!planMeta.supportedCycles.includes(dto.billingCycle)) {
      throw new BadRequestException(
        `Gói ${planMeta.name} không hỗ trợ chu kỳ đã chọn`,
      );
    }

    const cyclePricing = getPlanCyclePricing(planMeta, dto.billingCycle);
    const originalVnd = cyclePricing.priceVnd;

    const rows = await this.prisma.$queryRaw<CouponRow[]>`
      SELECT id, code, description, discount_type::text AS discount_type,
             discount_value, max_discount_vnd, min_order_vnd, applicable_plans,
             max_uses, used_count, expires_at, is_active
      FROM subscription_coupons
      WHERE UPPER(code) = ${normalizedCode}
      LIMIT 1
    `;
    const coupon = rows[0];
    if (!coupon || !coupon.is_active) {
      throw new BadRequestException(
        `Mã giảm giá "${normalizedCode}" không tồn tại hoặc đã ngừng áp dụng`,
      );
    }
    if (coupon.expires_at && coupon.expires_at.getTime() < Date.now()) {
      throw new BadRequestException(`Mã giảm giá "${coupon.code}" đã hết hạn`);
    }
    if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) {
      throw new BadRequestException(
        `Mã giảm giá "${coupon.code}" đã hết lượt sử dụng`,
      );
    }
    if (
      Array.isArray(coupon.applicable_plans) &&
      coupon.applicable_plans.length > 0 &&
      !coupon.applicable_plans.includes(dto.planCode)
    ) {
      throw new BadRequestException(
        `Mã "${coupon.code}" chỉ áp dụng cho gói ${coupon.applicable_plans.join(', ')}`,
      );
    }
    if (originalVnd < coupon.min_order_vnd) {
      throw new BadRequestException(
        `Mã "${coupon.code}" áp dụng cho đơn từ ${coupon.min_order_vnd.toLocaleString('en-US')}đ`,
      );
    }

    let discountVnd = 0;
    if (coupon.discount_type === 'PERCENT') {
      discountVnd = Math.round((originalVnd * coupon.discount_value) / 100);
      if (
        coupon.max_discount_vnd !== null &&
        discountVnd > coupon.max_discount_vnd
      ) {
        discountVnd = coupon.max_discount_vnd;
      }
    } else {
      discountVnd = coupon.discount_value;
    }
    discountVnd = Math.min(originalVnd, Math.max(0, discountVnd));
    const finalVnd = Math.max(0, originalVnd - discountVnd);

    return {
      valid: true,
      coupon: {
        id: coupon.id,
        code: coupon.code,
        description: coupon.description,
        discountType: coupon.discount_type,
        discountValue: coupon.discount_value,
        maxDiscountVnd: coupon.max_discount_vnd,
      },
      originalVnd,
      discountVnd,
      finalVnd,
    };
  }

  async updateSubscription(
    adminId: bigint,
    isSuperAdmin: boolean,
    dto: {
      planCode?: PlanCode;
      billingCycle?: BillingCycle;
      autoRenew?: boolean;
      couponCode?: string;
      paymentMethod?: 'VIETQR' | 'USDT_BINANCE' | 'WALLET_BALANCE';
    },
    ipAddress?: string,
  ) {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
    });
    if (!admin || !admin.isActive) {
      throw new UnauthorizedException('Tài khoản không tồn tại hoặc đã bị khoá');
    }

    if (!isSuperAdmin) {
      if (dto.planCode !== undefined || dto.billingCycle !== undefined || dto.couponCode !== undefined) {
        throw new ForbiddenException('Thay đổi gói hoặc chu kỳ dịch vụ cần quyền Super Admin.');
      }
      if (dto.autoRenew != null) {
        await this.prisma.adminUser.update({
          where: { id: adminId },
          data: { planAutoRenew: dto.autoRenew },
        });
        await this.audit.log({
          actorId: adminId, action: 'ACCOUNT_SUBSCRIPTION_UPDATE', targetType: 'admin_users',
          targetId: adminId, ipAddress, metadataRedacted: { autoRenew: dto.autoRenew },
        });
      }
      return this.getSubscription(adminId, isSuperAdmin);
    }

    const currentPlanCode = normalizePlanCode(admin.planCode);
    const currentBillingCycle = normalizeBillingCycle(
      admin.planBillingCycle,
      currentPlanCode,
    );

    const nextPlanCode = (dto.planCode ?? currentPlanCode) as PlanCode;
    const planMeta = SUBSCRIPTION_PLANS.find((p) => p.code === nextPlanCode);
    if (!planMeta) {
      throw new BadRequestException('Gói đăng ký không hợp lệ');
    }

    let nextCycle = (dto.billingCycle ?? currentBillingCycle) as BillingCycle;
    if (
      nextCycle !== 'MONTHLY' &&
      nextCycle !== 'QUARTERLY' &&
      nextCycle !== 'YEARLY'
    ) {
      throw new BadRequestException('Chu kỳ thanh toán không hợp lệ');
    }
    if (!planMeta.supportedCycles.includes(nextCycle)) {
      if (dto.billingCycle !== undefined) {
        throw new BadRequestException(
          `Gói ${planMeta.name} chỉ hỗ trợ chu kỳ 1 tháng hoặc 1 năm.`,
        );
      }
      nextCycle = planMeta.supportedCycles[0];
    }

    const cyclePricing = getPlanCyclePricing(planMeta, nextCycle);
    const planChanged =
      dto.planCode !== undefined && dto.planCode !== currentPlanCode;
    const cycleChanged =
      dto.billingCycle !== undefined && dto.billingCycle !== currentBillingCycle;

    let appliedCouponCode: string | null = null;
    let couponDiscountVnd = 0;
    let finalPriceVnd = cyclePricing.priceVnd;

    if (dto.couponCode && dto.couponCode.trim().length > 0) {
      const checked = await this.validateCoupon({
        code: dto.couponCode,
        planCode: nextPlanCode,
        billingCycle: nextCycle,
      });
      appliedCouponCode = checked.coupon.code;
      couponDiscountVnd = checked.discountVnd;
      finalPriceVnd = checked.finalVnd;

      await this.prisma.$executeRaw`
        UPDATE subscription_coupons
        SET used_count = used_count + 1, updated_at = NOW()
        WHERE id = ${checked.coupon.id}
      `;
    }

    let nextExpiresAt = admin.planExpiresAt;
    if (planChanged || cycleChanged || !nextExpiresAt) {
      nextExpiresAt = new Date(
        Date.now() + cyclePricing.durationDays * 24 * 60 * 60 * 1000,
      );
    }

    const nextAutoRenew =
      dto.autoRenew !== undefined ? dto.autoRenew : admin.planAutoRenew;

    await this.prisma.adminUser.update({
      where: { id: adminId },
      data: {
        planCode: nextPlanCode,
        planBillingCycle: nextCycle,
        planExpiresAt: nextExpiresAt,
        planAutoRenew: nextAutoRenew,
      },
    });

    await this.audit.log({
      actorId: adminId,
      action:
        planChanged || cycleChanged
          ? 'ACCOUNT_PLAN_CHANGE'
          : 'ACCOUNT_SUBSCRIPTION_UPDATE',
      targetType: 'admin_users',
      targetId: adminId,
      ipAddress,
      metadataRedacted: {
        fromPlan: currentPlanCode,
        toPlan: nextPlanCode,
        billingCycle: nextCycle,
        durationDays: cyclePricing.durationDays,
        originalPriceVnd: cyclePricing.priceVnd,
        couponCode: appliedCouponCode,
        couponDiscountVnd,
        paymentMethod: dto.paymentMethod ?? 'VIETQR',
        priceVnd: finalPriceVnd,
        autoRenew: nextAutoRenew,
      },
    });

    return this.getSubscription(adminId, isSuperAdmin);
  }

  async listActivity(
    adminId: bigint,
    params: {
      category?: string;
      action?: string;
      search?: string;
      page?: number;
      pageSize?: number;
    },
  ) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));

    const categoryPrefixes =
      params.category && params.category !== 'all'
        ? CATEGORY_PREFIXES[params.category]
        : undefined;

    const where: Prisma.AuditLogWhereInput = {
      actorId: adminId,
      ...(params.action ? { action: params.action } : {}),
      ...(categoryPrefixes
        ? {
            OR: categoryPrefixes.map((prefix) => ({
              action: { contains: prefix, mode: 'insensitive' as const },
            })),
          }
        : {}),
      ...(params.search?.trim()
        ? {
            AND: [
              {
                OR: [
                  {
                    action: {
                      contains: params.search.trim(),
                      mode: 'insensitive',
                    },
                  },
                  {
                    targetType: {
                      contains: params.search.trim(),
                      mode: 'insensitive',
                    },
                  },
                  {
                    targetId: {
                      contains: params.search.trim(),
                      mode: 'insensitive',
                    },
                  },
                  {
                    ipAddress: {
                      contains: params.search.trim(),
                      mode: 'insensitive',
                    },
                  },
                ],
              },
            ],
          }
        : {}),
    };

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const [
      filteredTotal,
      items,
      distinctActions,
      totalCount,
      todayCount,
      loginCount,
      latestRow,
    ] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          bot: { select: { id: true, name: true } },
        },
      }),
      this.prisma.auditLog.findMany({
        where: { actorId: adminId },
        distinct: ['action'],
        select: { action: true },
        orderBy: { action: 'asc' },
      }),
      this.prisma.auditLog.count({ where: { actorId: adminId } }),
      this.prisma.auditLog.count({
        where: { actorId: adminId, createdAt: { gte: todayStart } },
      }),
      this.prisma.auditLog.count({
        where: { actorId: adminId, action: 'ADMIN_LOGIN' },
      }),
      this.prisma.auditLog.findFirst({
        where: { actorId: adminId },
        orderBy: { id: 'desc' },
        select: { createdAt: true, ipAddress: true },
      }),
    ]);

    return {
      summary: {
        totalCount,
        todayCount,
        loginCount,
        lastActiveAt: latestRow?.createdAt ?? null,
        lastIpAddress: latestRow?.ipAddress ?? null,
      },
      pagination: {
        page,
        pageSize,
        total: filteredTotal,
        totalPages: Math.max(1, Math.ceil(filteredTotal / pageSize)),
      },
      actions: distinctActions.map((a) => a.action),
      items,
    };
  }
}
