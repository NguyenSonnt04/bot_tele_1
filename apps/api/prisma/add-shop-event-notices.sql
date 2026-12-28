-- Keep existing destinations opted out until their owner selects the new events.
ALTER TABLE notification_recipients
  ADD COLUMN IF NOT EXISTS new_orders BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS deposits BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS include_form_answer BOOLEAN NOT NULL DEFAULT FALSE;
