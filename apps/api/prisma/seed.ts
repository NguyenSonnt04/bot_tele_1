import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { seedPassword } from '../src/common/admin-security';

loadEnv({ path: resolve(__dirname, '../../../.env') });
loadEnv();

const prisma = new PrismaClient();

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

  console.log(`Seed completed: admin="${admin.username}"`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
