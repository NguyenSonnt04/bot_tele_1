-- Before this migration Telegram 403s and manual blocks shared is_blocked.
-- Recover only explicit operator decisions, once, before Prisma adds defaults.
DO $$
BEGIN
  IF to_regclass('bot_users') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'bot_users' AND column_name = 'admin_blocked'
  ) THEN
    ALTER TABLE bot_users ADD COLUMN admin_blocked boolean NOT NULL DEFAULT false;
    IF to_regclass('audit_logs') IS NOT NULL THEN
      WITH last_action AS (
        SELECT DISTINCT ON (bot_id, target_id) bot_id, target_id, metadata_redacted->>'isBlocked' AS blocked
        FROM audit_logs
        WHERE action = 'BOT_USER_UPDATE' AND target_type = 'bot_users'
          AND jsonb_typeof(metadata_redacted->'isBlocked') = 'boolean'
        ORDER BY bot_id, target_id, created_at DESC, id DESC
      )
      UPDATE bot_users u SET admin_blocked = true, is_blocked = false FROM last_action a
        WHERE a.bot_id = u.bot_id AND a.target_id = u.id::text AND a.blocked = 'true';
    END IF;
  END IF;
END $$;
