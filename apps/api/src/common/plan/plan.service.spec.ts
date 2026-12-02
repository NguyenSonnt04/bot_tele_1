import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import {
  getPlanCyclePricing,
  getSubscriptionPlan,
  normalizeBillingCycle,
  normalizePlanCode,
  SUBSCRIPTION_PLANS,
} from '@bot/shared';
import { PlanService } from './plan.service';

describe('Subscription plans catalog & PlanService', () => {
  it('exposes BASIC, PREMIUM, and LITE plans with expected pricing and cycles', () => {
    expect(SUBSCRIPTION_PLANS.map((p) => p.code)).toEqual([
      'BASIC',
      'PREMIUM',
      'LITE',
    ]);

    const basic = getSubscriptionPlan('BASIC');
    expect(getPlanCyclePricing(basic, 'MONTHLY').priceVnd).toBe(100000);
    expect(getPlanCyclePricing(basic, 'QUARTERLY').priceVnd).toBe(270000);
    expect(basic.limits.maxBots).toBe(2);
    expect(basic.entitlements.duplicateCheck).toBe(true);
    expect(basic.entitlements.builtInBankReconciliation).toBe(false);

    const premium = getSubscriptionPlan('PREMIUM');
    expect(getPlanCyclePricing(premium, 'MONTHLY').priceVnd).toBe(120000);
    expect(getPlanCyclePricing(premium, 'QUARTERLY').priceVnd).toBe(324000);
    expect(premium.limits.maxBots).toBeGreaterThanOrEqual(999);
    expect(premium.entitlements.builtInBankReconciliation).toBe(true);

    const lite = getSubscriptionPlan('LITE');
    expect(lite.supportedCycles).toEqual(['MONTHLY', 'YEARLY']);
    expect(getPlanCyclePricing(lite, 'QUARTERLY').priceVnd).toBe(50000);
    expect(getPlanCyclePricing(lite, 'YEARLY').priceVnd).toBe(480000);
    expect(lite.limits.maxBots).toBe(1);
    expect(lite.entitlements.duplicateCheck).toBe(false);
    expect(lite.entitlements.botUiCustomization).toBe(false);
  });

  it('normalizes legacy plan codes and billing cycles safely', () => {
    expect(normalizePlanCode('FREE')).toBe('LITE');
    expect(normalizePlanCode('PRO')).toBe('BASIC');
    expect(normalizePlanCode('ENTERPRISE')).toBe('PREMIUM');
    expect(normalizePlanCode(undefined)).toBe('BASIC');

    expect(normalizeBillingCycle('YEARLY', 'BASIC')).toBe('YEARLY');
    expect(normalizeBillingCycle('QUARTERLY', 'LITE')).toBe('MONTHLY');
  });

  it('enforces bot limits and feature entitlements per plan', async () => {
    const prismaMock = {
      adminUser: {
        findUnique: vi.fn(),
        count: vi.fn(),
      },
      bot: {
        count: vi.fn(),
      },
      product: {
        count: vi.fn(),
      },
    };
    const service = new PlanService(prismaMock as never);

    // LITE user with 1 bot cannot create a 2nd bot or customize UI
    prismaMock.adminUser.findUnique.mockResolvedValue({
      planCode: 'LITE',
      isSuperAdmin: true,
      permissions: [],
    });
    prismaMock.bot.count.mockResolvedValue(1);

    await expect(service.assertCanCreateBot(1n)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      service.assertFeature(1n, 'botUiCustomization'),
    ).rejects.toThrow(ForbiddenException);
    expect(await service.hasFeature(1n, 'duplicateCheck')).toBe(false);

    // BASIC user with 1 bot can create a 2nd bot, and has duplicateCheck + botUiCustomization
    prismaMock.adminUser.findUnique.mockResolvedValue({
      planCode: 'BASIC',
      isSuperAdmin: true,
      permissions: [],
    });
    await expect(service.assertCanCreateBot(1n)).resolves.toBeUndefined();
    expect(await service.hasFeature(1n, 'duplicateCheck')).toBe(true);

    // BASIC user with 2 bots cannot create a 3rd bot
    prismaMock.bot.count.mockResolvedValue(2);
    await expect(service.assertCanCreateBot(1n)).rejects.toThrow(
      ForbiddenException,
    );

    // PREMIUM user has unlimited bots and built-in bank reconciliation
    prismaMock.adminUser.findUnique.mockResolvedValue({
      planCode: 'PREMIUM',
      isSuperAdmin: true,
      permissions: [],
    });
    prismaMock.bot.count.mockResolvedValue(10);
    await expect(service.assertCanCreateBot(1n)).resolves.toBeUndefined();
    await expect(
      service.assertFeature(1n, 'builtInBankReconciliation'),
    ).resolves.toBeDefined();
  });
});
