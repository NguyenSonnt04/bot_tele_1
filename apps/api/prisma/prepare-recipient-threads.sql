-- Build the replacement key before db push removes the old chat-only index.
DO $$
BEGIN
  IF to_regclass('notification_recipients') IS NOT NULL THEN
    ALTER TABLE notification_recipients ADD COLUMN IF NOT EXISTS thread_id INTEGER NOT NULL DEFAULT 0;
    CREATE UNIQUE INDEX IF NOT EXISTS notification_recipients_bot_id_chat_id_thread_id_key
      ON notification_recipients(bot_id, chat_id, thread_id);
  END IF;
END $$;
