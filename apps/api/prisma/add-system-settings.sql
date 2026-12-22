ALTER TABLE "system_settings"
  ADD COLUMN IF NOT EXISTS "timezone" TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'VND',
  ADD COLUMN IF NOT EXISTS "default_landing_page" TEXT NOT NULL DEFAULT '/admin/dashboard';
