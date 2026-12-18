import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { PrismaClient, StockMode, AccountStatus } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { DEFAULT_BOT_UI_CONFIG } from '@bot/shared';
import { CryptoService } from '../src/common/crypto/crypto.service';
import { seedPassword } from '../src/common/admin-security';

loadEnv({ path: resolve(__dirname, '../../../.env') });
loadEnv();

const prisma = new PrismaClient();
const crypto = new CryptoService();

async function main() {
  const username = process.env.SEED_ADMIN_USERNAME?.trim() || 'admin';
  const admin = await prisma.adminUser.findUnique({ where: { username } }) ??
    await prisma.adminUser.create({ data: {
      username,
      passwordHash: await bcrypt.hash(seedPassword(process.env.SEED_ADMIN_PASSWORD), 10),
      planCode: 'PREMIUM',
      planBillingCycle: 'MONTHLY',
      isSuperAdmin: true,
      isActive: true,
    } });

  let bot = await prisma.bot.findFirst({
    where: { name: 'Nexora Hub Store' },
  });

  if (!bot) {
    bot = await prisma.bot.create({
      data: {
        name: 'Nexora Hub Store',
        username: 'nexora_hub_demo_bot',
        tokenEncrypted: crypto.encrypt('REPLACE_WITH_REAL_BOTFATHER_TOKEN'),
        webhookSecret: randomBytes(24).toString('hex'),
        isActive: true,
        uiConfigJson: DEFAULT_BOT_UI_CONFIG as unknown as Record<string, string>,
      },
    });
  }

  let catChatGpt = await prisma.category.findFirst({
    where: { botId: bot.id, name: 'ChatGPT' },
  });
  if (!catChatGpt) {
    catChatGpt = await prisma.category.create({
      data: {
        botId: bot.id,
        name: 'ChatGPT',
        iconEmoji: '🤖',
        sortOrder: 0,
        isActive: true,
      },
    });
  }

  let catTools = await prisma.category.findFirst({
    where: { botId: bot.id, name: 'Công cụ AI & Tool' },
  });
  if (!catTools) {
    catTools = await prisma.category.create({
      data: {
        botId: bot.id,
        name: 'Công cụ AI & Tool',
        iconEmoji: '🛠️',
        sortOrder: 1,
        isActive: true,
      },
    });
  }

  let prodGpt = await prisma.product.findFirst({
    where: {
      botId: bot.id,
      name: 'ChatGPT Business Offer Gmail (OAICS) BH2D',
    },
  });
  if (!prodGpt) {
    prodGpt = await prisma.product.create({
      data: {
        botId: bot.id,
        categoryId: catChatGpt.id,
        name: 'ChatGPT Business Offer Gmail (OAICS) BH2D',
        description: 'Tài khoản ChatGPT Business cấp sẵn Gmail. Bảo hành 48 giờ.',
        priceVnd: 45000n,
        stockMode: StockMode.ACCOUNT_POOL,
        warrantyCode: 'BH2D',
        warrantyHours: 48,
        isFeatured: true,
        isActive: true,
        sortOrder: 0,
      },
    });

    const sampleCreds = [
      'demo01@example.com:PassDemo#101',
      'demo02@example.com:PassDemo#102',
      'demo03@example.com:PassDemo#103',
      'demo04@example.com:PassDemo#104',
      'demo05@example.com:PassDemo#105',
    ];

    for (const cred of sampleCreds) {
      await prisma.productAccount.create({
        data: {
          botId: bot.id,
          productId: prodGpt.id,
          credentialEncrypted: crypto.encrypt(cred),
          credentialHash: crypto.hashCredential(cred),
          searchHint: crypto.extractSearchHint(cred),
          status: AccountStatus.AVAILABLE,
        },
      });
    }
  }

  const existingTool = await prisma.product.findFirst({
    where: { botId: bot.id, name: 'Tool Reg Trial GPT (BHF)' },
  });
  if (!existingTool) {
    await prisma.product.create({
      data: {
        botId: bot.id,
        categoryId: catTools.id,
        name: 'Tool Reg Trial GPT (BHF)',
        description: 'Bộ công cụ kèm hướng dẫn sử dụng chi tiết.',
        priceVnd: 1000000n,
        stockMode: StockMode.INFINITE,
        infiniteContentEncrypted: crypto.encrypt(
          'Link tải: https://example.com/tool-guide | Key: DEMO-TOOL-2026',
        ),
        warrantyCode: 'BHF',
        warrantyHours: 720,
        isFeatured: true,
        isActive: true,
        sortOrder: 0,
      },
    });
  }

  const defaultCoupons = [
    {
      code: 'WELCOME10',
      description: 'Giảm 10% (tối đa 100.000đ) cho mọi gói đăng ký',
      discountType: 'PERCENT',
      discountValue: 10,
      maxDiscountVnd: 100000,
      minOrderVnd: 0,
      applicablePlans: [] as string[],
    },
    {
      code: 'PRO20',
      description: 'Giảm 20% (tối đa 250.000đ) cho gói Basic & Premium',
      discountType: 'PERCENT',
      discountValue: 20,
      maxDiscountVnd: 250000,
      minOrderVnd: 100000,
      applicablePlans: ['BASIC', 'PREMIUM'],
    },
    {
      code: 'GIAM50K',
      description: 'Giảm trực tiếp 50.000đ cho đơn đăng ký từ 100.000đ',
      discountType: 'FIXED_VND',
      discountValue: 50000,
      maxDiscountVnd: null as number | null,
      minOrderVnd: 100000,
      applicablePlans: [] as string[],
    },
  ];

  for (const c of defaultCoupons) {
    await prisma.$executeRaw`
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

  console.log(
    `Seed completed: admin="${admin.username}", bot="${bot.name}" (id=${bot.id})`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
