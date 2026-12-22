-- USDT uses the bot's Binance settings, independent of any domestic bank channel.
ALTER TABLE wallet_deposits
  ALTER COLUMN channel_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS binance_json JSONB,
  ADD COLUMN IF NOT EXISTS reference TEXT;
