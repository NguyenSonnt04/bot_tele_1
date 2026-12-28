-- Apply in one transaction after the base schema. Record identities are snapshots:
-- deleting a profile, rotating an operator or moving products must never rewrite evidence.
CREATE TABLE IF NOT EXISTS wallet_ledger (
  id BIGSERIAL PRIMARY KEY, bot_id bigint NOT NULL, bot_user_id bigint, partner_id bigint,
  kind text NOT NULL, delta_vnd bigint NOT NULL, before_vnd bigint NOT NULL, after_vnd bigint NOT NULL,
  transaction_id bigint, order_id bigint, partner_order_id bigint, refund_id bigint,
  request_key text NOT NULL, actor_id bigint, reason text NOT NULL, evidence text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, status text NOT NULL DEFAULT 'POSTED',
  UNIQUE (bot_id, request_key)
);
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS refund_settlements (
  refund_id bigint PRIMARY KEY, bot_id bigint NOT NULL, transaction_id bigint NOT NULL,
  paid_amount_vnd bigint NOT NULL, paid_at timestamp(3) NOT NULL, approved_at timestamp(3) NOT NULL,
  accounting_date date NOT NULL, proof_hash text NOT NULL
);
-- statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'wallet_ledger'::regclass AND conname = 'wallet_posting_valid') THEN
    ALTER TABLE wallet_ledger ADD CONSTRAINT wallet_posting_valid CHECK (
      (bot_user_id IS NOT NULL OR partner_id IS NOT NULL) AND before_vnd >= 0 AND after_vnd >= 0
      AND before_vnd + delta_vnd = after_vnd AND delta_vnd <> 0 AND status = 'POSTED'
      AND length(btrim(request_key)) > 0 AND length(btrim(reason)) > 0
      AND CASE kind
        WHEN 'TELEGRAM_PURCHASE' THEN delta_vnd < 0 AND order_id IS NOT NULL AND bot_user_id IS NOT NULL
        WHEN 'PARTNER_PURCHASE' THEN delta_vnd < 0 AND partner_order_id IS NOT NULL AND partner_id IS NOT NULL
        WHEN 'ADJUSTMENT' THEN actor_id IS NOT NULL AND evidence IS NOT NULL
        WHEN 'GIFT' THEN delta_vnd > 0 AND actor_id IS NOT NULL AND evidence IS NOT NULL
        WHEN 'OPENING' THEN before_vnd = 0 AND actor_id IS NOT NULL
        WHEN 'WALLET_REFUND' THEN delta_vnd > 0 AND refund_id IS NOT NULL AND actor_id IS NOT NULL
        ELSE kind IN ('BANK_DEPOSIT','MANUAL_DEPOSIT','BINANCE_DEPOSIT') AND delta_vnd > 0
          AND transaction_id IS NOT NULL AND bot_user_id IS NOT NULL
      END
    );
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'refund_settlements'::regclass AND conname = 'settlement_valid') THEN
    ALTER TABLE refund_settlements ADD CONSTRAINT settlement_valid CHECK (
      paid_amount_vnd > 0 AND paid_at <= approved_at AND accounting_date >= (paid_at + interval '7 hours')::date
      AND length(proof_hash) = 64
    );
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'bot_users'::regclass AND conname = 'wallet_no_negative') THEN
    ALTER TABLE bot_users ADD CONSTRAINT wallet_no_negative CHECK (points_balance >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'partner_accounts'::regclass AND conname = 'partner_wallet_no_negative') THEN
    ALTER TABLE partner_accounts ADD CONSTRAINT partner_wallet_no_negative CHECK (wallet_balance_vnd >= 0) NOT VALID;
  END IF;
END;
$$;
-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS wallet_ledger_receipt ON wallet_ledger(transaction_id)
  WHERE kind IN ('BANK_DEPOSIT','MANUAL_DEPOSIT','BINANCE_DEPOSIT');
-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS wallet_ledger_order ON wallet_ledger(order_id) WHERE kind = 'TELEGRAM_PURCHASE';
-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS wallet_ledger_partner_order ON wallet_ledger(partner_order_id) WHERE kind = 'PARTNER_PURCHASE';
-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS wallet_ledger_refund ON wallet_ledger(refund_id) WHERE refund_id IS NOT NULL;
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS wallet_ledger_bot_id_created_at_idx ON wallet_ledger(bot_id, created_at);
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS wallet_ledger_bot_id_bot_user_id_id_idx ON wallet_ledger(bot_id, bot_user_id, id);
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS refund_settlements_bot_id_transaction_id_idx ON refund_settlements(bot_id, transaction_id);
-- statement-breakpoint
CREATE OR REPLACE FUNCTION reject_wallet_evidence_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Financial evidence is immutable' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;
-- statement-breakpoint
CREATE OR REPLACE TRIGGER wallet_ledger_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
ON wallet_ledger FOR EACH STATEMENT EXECUTE FUNCTION reject_wallet_evidence_change();
-- statement-breakpoint
CREATE OR REPLACE TRIGGER refund_settlements_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
ON refund_settlements FOR EACH STATEMENT EXECUTE FUNCTION reject_wallet_evidence_change();
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS usdt_refund_events (
  id BIGSERIAL PRIMARY KEY, bot_id bigint NOT NULL, order_id bigint NOT NULL, transaction_id bigint NOT NULL,
  actor_id bigint NOT NULL, amount_usdt numeric(42,18) NOT NULL, amount_vnd bigint NOT NULL, status text NOT NULL,
  reason text, request_id uuid, original_id bigint UNIQUE, proof_hash text UNIQUE,
  paid_at timestamp(3), created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (bot_id,request_id)
);
-- statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'usdt_refund_events'::regclass AND conname = 'usdt_event_valid') THEN
    ALTER TABLE usdt_refund_events ADD CONSTRAINT usdt_event_valid CHECK (
      amount_usdt > 0 AND amount_vnd > 0 AND
      CASE status
        WHEN 'REQUESTED' THEN request_id IS NOT NULL AND original_id IS NULL AND reason IS NOT NULL AND proof_hash IS NULL AND paid_at IS NULL
        WHEN 'REJECTED' THEN request_id IS NULL AND original_id IS NOT NULL AND reason IS NOT NULL AND proof_hash IS NULL AND paid_at IS NULL
        WHEN 'COMPLETED' THEN request_id IS NULL AND original_id IS NOT NULL AND paid_at IS NOT NULL AND proof_hash IS NOT NULL
        ELSE false
      END
    );
  END IF;
END;
$$;
-- statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS usdt_refund_once ON usdt_refund_events(transaction_id) WHERE status = 'COMPLETED';
-- statement-breakpoint
CREATE INDEX IF NOT EXISTS usdt_refund_events_bot_id_order_id_idx ON usdt_refund_events(bot_id, order_id);
-- statement-breakpoint
CREATE OR REPLACE TRIGGER usdt_refund_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
ON usdt_refund_events FOR EACH STATEMENT EXECUTE FUNCTION reject_wallet_evidence_change();
-- statement-breakpoint
CREATE TABLE IF NOT EXISTS wallet_openings (
  bot_id bigint NOT NULL, wallet_id bigint NOT NULL, amount_vnd bigint NOT NULL,
  effective_at timestamp(3) NOT NULL, evidence text NOT NULL, owner_id bigint NOT NULL, reviewer_id bigint NOT NULL,
  verified_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(bot_id,wallet_id)
);
-- statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'wallet_openings'::regclass AND conname = 'opening_valid') THEN
    ALTER TABLE wallet_openings ADD CONSTRAINT opening_valid CHECK (
      wallet_id <> 0 AND amount_vnd > 0 AND owner_id <> reviewer_id AND length(btrim(evidence)) BETWEEN 3 AND 100
      AND effective_at <= verified_at
    );
  END IF;
END;
$$;
-- statement-breakpoint
CREATE OR REPLACE TRIGGER wallet_openings_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
ON wallet_openings FOR EACH STATEMENT EXECUTE FUNCTION reject_wallet_evidence_change();
