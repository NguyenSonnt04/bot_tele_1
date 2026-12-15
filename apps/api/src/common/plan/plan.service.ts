import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  getSubscriptionPlan,
  PlanEntitlementKey,
  SubscriptionPlanMeta,
} from '@bot/shared';
import { PrismaService } from '../prisma/prisma.service';
import { managedStaffWhere } from '../guards/bot-access';
import { internalAdminUsername } from '../internal-mode';

export function getOperationalPlan(code?: string | null): SubscriptionPlanMeta {
  return getSubscriptionPlan(internalAdminUsername() ? 'PREMIUM' : code);
}

const FEATURE_LABELS: Record<PlanEntitlementKey, string> = {
  duplicateCheck: 'Kiểm tra trùng tài khoản khi nhập kho',
  botUiCustomization: 'Tùy biến giao diện và bố cục nút Bot',
  warrantyTickets: 'Tạo ticket Báo lỗi & Bảo hành',
  broadcastAndRestock: 'Thông báo khách hàng & Broadcast',
  staffPermissions: 'Phân quyền nhân sự theo Bot',
  customerGroupsAndPoints: 'Nhóm khách hàng & Điểm thưởng',
  auditAndCsvExport: 'Nhật ký Audit & Xuất báo cáo CSV',
  builtInBankReconciliation: 'Tích hợp sẵn API đối soát thanh toán ngân hàng',
  prioritySupport: 'Ưu tiên hỗ trợ & phát triển tính năng mới',
};

@Injectable()
export class PlanService {
  constructor(private readonly prisma: PrismaService) {}

  async getAdminPlan(adminId: bigint): Promise<SubscriptionPlanMeta> {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
      select: { planCode: true },
    });
    return getOperationalPlan(admin?.planCode);
  }

  async hasFeature(
    adminId: bigint,
    feature: PlanEntitlementKey,
  ): Promise<boolean> {
    const plan = await this.getAdminPlan(adminId);
    return Boolean(plan.entitlements[feature]);
  }

  async assertFeature(
    adminId: bigint,
    feature: PlanEntitlementKey,
  ): Promise<SubscriptionPlanMeta> {
    const plan = await this.getAdminPlan(adminId);
    if (!plan.entitlements[feature]) {
      const label = FEATURE_LABELS[feature] ?? feature;
      const requiredPlan =
        feature === 'builtInBankReconciliation' || feature === 'prioritySupport'
          ? 'PREMIUM'
          : 'BASIC hoặc PREMIUM';
      throw new ForbiddenException(
        `Gói ${plan.name} hiện tại chưa hỗ trợ tính năng "${label}". Vui lòng nâng cấp lên gói ${requiredPlan}.`,
      );
    }
    return plan;
  }

  async assertCanCreateBot(adminId: bigint): Promise<void> {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: adminId },
      select: {
        planCode: true,
        isSuperAdmin: true,
        canOwnBots: true,
        permissions: { where: { role: 'OWNER' }, select: { botId: true } },
      },
    });
    if (!admin || (!admin.isSuperAdmin && !admin.canOwnBots && !admin.permissions.length)) {
      throw new ForbiddenException('Chỉ tài khoản chủ bot được tạo Bot.');
    }
    const plan = getOperationalPlan(admin.planCode);
    if (plan.limits.maxBots >= 999) return;

    const currentBotsCount = admin.isSuperAdmin
      ? await this.prisma.bot.count()
      : admin.permissions.length;

    if (currentBotsCount >= plan.limits.maxBots) {
      throw new ForbiddenException(
        `Gói ${plan.name} giới hạn tối đa ${plan.limits.maxBots} Bot (hiện có ${currentBotsCount}). Vui lòng nâng cấp gói để tạo thêm Bot.`,
      );
    }
  }

  async assertCanCreateProduct(adminId: bigint): Promise<void> {
    const plan = await this.getAdminPlan(adminId);
    if (plan.limits.maxProducts >= 99999) return;

    const productsCount = await this.prisma.product.count({
      where: { isArchived: false },
    });
    if (productsCount >= plan.limits.maxProducts) {
      throw new ForbiddenException(
        `Gói ${plan.name} giới hạn tối đa ${plan.limits.maxProducts.toLocaleString('vi-VN')} sản phẩm. Vui lòng nâng cấp lên BASIC hoặc PREMIUM để mở không giới hạn.`,
      );
    }
  }

  async assertCanCreateStaff(adminId: bigint, staffId?: bigint): Promise<void> {
    const plan = await this.assertFeature(adminId, 'staffPermissions');
    if (plan.limits.maxStaff >= 999) return;

    const staffCount = await this.prisma.adminUser.count({
      where: { ...managedStaffWhere(adminId), ...(staffId === undefined ? {} : { id: { not: staffId } }) },
    });
    if (staffCount >= plan.limits.maxStaff) {
      throw new ForbiddenException(
        `Gói ${plan.name} giới hạn tối đa ${plan.limits.maxStaff} tài khoản nhân sự đang hoạt động. Vui lòng nâng cấp lên gói PREMIUM để không giới hạn.`,
      );
    }
  }
}
