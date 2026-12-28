-- Apply atomically (psql -1 -v ON_ERROR_STOP=1 or apply-triggers.ts).
-- A closed period is evidence. Never cascade-delete it with a bot or an operator.
CREATE TABLE IF NOT EXISTS reconciliation_closures (
  id BIGSERIAL PRIMARY KEY,
  bot_id BIGINT NOT NULL REFERENCES bots(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  actor_id BIGINT NOT NULL REFERENCES admin_users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  period_date DATE NOT NULL,
  request_id UUID NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (bot_id, period_date),
  UNIQUE (bot_id, request_id)
);
-- statement-breakpoint
CREATE OR REPLACE FUNCTION reject_reconciliation_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Closed reconciliation records are immutable' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;
-- statement-breakpoint
CREATE OR REPLACE TRIGGER trg_reconciliation_immutable
BEFORE UPDATE OR DELETE ON reconciliation_closures
FOR EACH ROW EXECUTE FUNCTION reject_reconciliation_change();
-- statement-breakpoint
CREATE OR REPLACE TRIGGER trg_reconciliation_no_truncate
BEFORE TRUNCATE ON reconciliation_closures
FOR EACH STATEMENT EXECUTE FUNCTION reject_reconciliation_change();
