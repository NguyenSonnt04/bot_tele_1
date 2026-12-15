import { Prisma, PrismaClient } from '@prisma/client';
import { config } from 'dotenv';
import { resolve } from 'path';

config({ path: resolve(__dirname, '../../../.env') });
const db = new PrismaClient();

async function prepare() {
  await db.$transaction(async tx => {
    const [state] = await tx.$queryRaw<{ exists: boolean; scoped: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_name = 'referrals') AS exists,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
          AND table_name = 'referrals' AND column_name = 'bot_id') AS scoped`;
    if (!state.exists) return;
    if (!state.scoped) {
      const [settings] = await tx.$queryRaw<{ invalid: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM bots b
          LEFT JOIN products i ON i.id = b.inviter_product_id AND i.bot_id = b.id
          LEFT JOIN products n ON n.id = b.newcomer_product_id AND n.bot_id = b.id
          WHERE (b.inviter_product_id IS NOT NULL AND i.id IS NULL)
             OR (b.newcomer_product_id IS NOT NULL AND n.id IS NULL)) AS invalid`;
      if (settings.invalid) throw new Error('Cấu hình quà cũ tham chiếu sản phẩm đã xóa hoặc khác bot. Cần kiểm tra trước khi nâng cấp.');
      // Resolve ownership from the original customer records before Prisma makes bot_id mandatory.
      await tx.$executeRaw`ALTER TABLE referrals ADD COLUMN bot_id bigint`;
      await tx.$executeRaw`UPDATE referrals r SET bot_id = u.bot_id FROM bot_users u WHERE r.newcomer_id = u.id`;
      const [bad] = await tx.$queryRaw<{ invalid: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM referrals r
          LEFT JOIN bot_users i ON i.id = r.inviter_id AND i.bot_id = r.bot_id
          LEFT JOIN products a ON a.id = r.inviter_product_id AND a.bot_id = r.bot_id
          LEFT JOIN products b ON b.id = r.newcomer_product_id AND b.bot_id = r.bot_id
          WHERE i.id IS NULL OR a.id IS NULL OR b.id IS NULL) AS invalid`;
      if (bad.invalid) throw new Error('Lượt mời cũ thiếu sản phẩm hoặc thuộc nhiều bot. Cần đối soát dữ liệu trước khi nâng cấp.');
      await tx.$executeRaw`ALTER TABLE referrals ALTER COLUMN bot_id SET NOT NULL`;
      await tx.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS bot_users_id_bot_id_key ON bot_users(id,bot_id)`;
      await tx.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS products_id_bot_id_key ON products(id,bot_id)`;
      await tx.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS referrals_newcomer_id_bot_id_key ON referrals(newcomer_id,bot_id)`;

      // Only correct old reward orders whose recipient has no recorded delivery.
      await tx.$executeRaw`UPDATE orders o SET status = 'PAID', delivered_at = NULL, warranty_expires_at = NULL
        FROM referrals r WHERE o.bot_id = r.bot_id AND o.status = 'DELIVERED' AND (
          (o.order_code = concat('REF-',r.id,'-A') AND o.bot_user_id = r.inviter_id AND NOT r.inviter_sent)
          OR (o.order_code = concat('REF-',r.id,'-B') AND o.bot_user_id = r.newcomer_id AND NOT r.newcomer_sent))`;
    }
    // Prisma does not express PostgreSQL CHECK constraints in its schema.
    await tx.$executeRaw`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'referrals'::regclass AND conname = 'referrals_valid_reward') THEN
        ALTER TABLE referrals ADD CONSTRAINT referrals_valid_reward CHECK
          (inviter_id <> newcomer_id AND inviter_quantity BETWEEN 1 AND 100 AND newcomer_quantity BETWEEN 1 AND 100);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'bots'::regclass AND conname = 'bots_valid_reward_quantity') THEN
        ALTER TABLE bots ADD CONSTRAINT bots_valid_reward_quantity CHECK
          (inviter_quantity BETWEEN 1 AND 100 AND newcomer_quantity BETWEEN 1 AND 100);
      END IF;
    END $$`;
  }, { timeout: 120000 });
}

prepare().catch(err => {
  if (err instanceof Prisma.PrismaClientInitializationError && err.errorCode === 'P1003') return;
  console.error(err);
  process.exitCode = 1;
}).finally(() => db.$disconnect());
