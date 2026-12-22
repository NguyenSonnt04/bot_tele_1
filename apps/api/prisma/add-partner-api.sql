-- Partner API: prepaid partner accounts, token rotation, orders and wallet ledger.
-- Safe to run on an existing database. `npm run db:push` also applies this
-- shape through schema.prisma during a deployment.

ALTER TYPE "SupplierApiFormat" ADD VALUE IF NOT EXISTS 'PARTNER';

CREATE TABLE IF NOT EXISTS partner_accounts (
  id BIGSERIAL PRIMARY KEY,
  bot_id BIGINT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  bot_user_id BIGINT,
  name TEXT NOT NULL,
  wallet_balance_vnd BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT partner_accounts_bot_name_key UNIQUE (bot_id, name)
);
ALTER TABLE partner_accounts ADD COLUMN IF NOT EXISTS bot_user_id BIGINT;
ALTER TABLE partner_accounts DROP CONSTRAINT IF EXISTS partner_accounts_bot_user_fk;
ALTER TABLE partner_accounts ADD CONSTRAINT partner_accounts_bot_user_fk
  FOREIGN KEY (bot_user_id, bot_id) REFERENCES bot_users(id, bot_id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS partner_accounts_bot_user_id_bot_id_key ON partner_accounts(bot_user_id, bot_id);
CREATE INDEX IF NOT EXISTS partner_accounts_bot_active_idx ON partner_accounts(bot_id, is_active);

CREATE TABLE IF NOT EXISTS partner_api_tokens (
  id BIGSERIAL PRIMARY KEY,
  partner_id BIGINT NOT NULL REFERENCES partner_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  token_prefix VARCHAR(16) NOT NULL,
  token_encrypted TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE partner_api_tokens ADD COLUMN IF NOT EXISTS token_encrypted TEXT;
CREATE INDEX IF NOT EXISTS partner_api_tokens_partner_active_idx ON partner_api_tokens(partner_id, is_active);

CREATE TABLE IF NOT EXISTS partner_orders (
  id BIGSERIAL PRIMARY KEY,
  partner_id BIGINT NOT NULL REFERENCES partner_accounts(id) ON DELETE RESTRICT,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  order_code TEXT NOT NULL UNIQUE,
  customer_reference TEXT,
  idempotency_key TEXT NOT NULL,
  sku TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price_vnd BIGINT NOT NULL,
  total_vnd BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT partner_orders_partner_idempotency_key UNIQUE (partner_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS partner_orders_partner_created_idx ON partner_orders(partner_id, created_at);

ALTER TABLE product_accounts ADD COLUMN IF NOT EXISTS partner_order_id BIGINT;
ALTER TABLE product_accounts DROP CONSTRAINT IF EXISTS product_accounts_partner_order_id_fkey;
ALTER TABLE product_accounts ADD CONSTRAINT product_accounts_partner_order_id_fkey
  FOREIGN KEY (partner_order_id) REFERENCES partner_orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS product_accounts_partner_order_idx ON product_accounts(partner_order_id);
ALTER TABLE product_accounts DROP CONSTRAINT IF EXISTS product_accounts_one_order_source;
ALTER TABLE product_accounts ADD CONSTRAINT product_accounts_one_order_source
  CHECK (NOT (order_id IS NOT NULL AND partner_order_id IS NOT NULL));

CREATE TABLE IF NOT EXISTS partner_wallet_entries (
  id BIGSERIAL PRIMARY KEY,
  partner_id BIGINT NOT NULL REFERENCES partner_accounts(id) ON DELETE CASCADE,
  order_id BIGINT UNIQUE REFERENCES partner_orders(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  amount_vnd BIGINT NOT NULL,
  balance_after_vnd BIGINT NOT NULL,
  reference TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS partner_wallet_entries_partner_created_idx ON partner_wallet_entries(partner_id, created_at);
