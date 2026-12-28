ALTER TABLE notification_recipients ADD COLUMN IF NOT EXISTS financial_alerts boolean NOT NULL DEFAULT false;
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS financial_alert_history_idx ON audit_logs(bot_id, target_id, id DESC)
  WHERE target_type = 'financial_alerts';
