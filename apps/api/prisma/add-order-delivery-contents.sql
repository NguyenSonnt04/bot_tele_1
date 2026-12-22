-- Existing orders may have no snapshot. Keep their original delivery fallback.
CREATE TABLE IF NOT EXISTS "order_delivery_contents" (
  "order_id" BIGINT PRIMARY KEY,
  "encrypted" TEXT NOT NULL,
  CONSTRAINT "order_delivery_contents_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "orders" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
