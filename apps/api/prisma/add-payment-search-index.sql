-- Run outside a transaction. Check pg_index.indisvalid after a cancelled build.
CREATE INDEX CONCURRENTLY IF NOT EXISTS payment_channel_amount_time_idx
  ON payment_transactions(channel_id, direction, amount_vnd, occurred_at);
