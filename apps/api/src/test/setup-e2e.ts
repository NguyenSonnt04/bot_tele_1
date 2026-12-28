import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import verifyTestDatabase, { testTarget } from './verify-test-database';

// Service-level fixtures need an active system actor. Never use a seeded
// account, a known password or an existing deployment's administrator.
export default async function setupE2e() {
  await verifyTestDatabase();
  const db = new PrismaClient({ datasourceUrl: testTarget(process.env.TEST_DATABASE_URL).href });
  try {
    if (await db.adminUser.count() || await db.bot.count()) {
      throw new Error('E2E cần DB thử sạch, chưa có quản trị viên hoặc bot.');
    }
    const actor = await db.adminUser.create({ data: {
      username: 'fixture_' + randomUUID(), passwordHash: 'disabled', isSuperAdmin: true,
    } });
    return async () => {
      try {
        await db.adminUser.delete({ where: { id: actor.id } });
      } finally {
        await db.$disconnect();
      }
    };
  } catch (error) {
    await db.$disconnect();
    throw error;
  }
}
