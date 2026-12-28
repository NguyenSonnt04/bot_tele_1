// Die after the debit, ledger write and stock claim but before outbox commit.
if (process.env.NODE_ENV !== 'test' || !process.send || !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) process.exit(2);
require('tsx/cjs');
const verify = require('./verify-test-database.ts').default;
const { PrismaService } = require('../../dist/src/common/prisma/prisma.service.js');
const { CryptoService } = require('../../dist/src/common/crypto/crypto.service.js');
const { AuditService } = require('../../dist/src/common/audit/audit.service.js');
const { OrdersService } = require('../../dist/src/modules/orders/orders.service.js');
const { ConfigService } = require('@nestjs/config');

async function run() {
  await verify();
  const db = new PrismaService();
  const config = new ConfigService();
  const orders = new OrdersService(db, new CryptoService(config), new AuditService(db), config);
  const [botId, botUserId, productId] = process.argv.slice(2).map(BigInt);
  orders.queueFulfillment = async (tx, order) => {
    const [entry] = await tx.$queryRaw`SELECT id FROM wallet_ledger WHERE order_id = ${order.id}
      AND bot_id = ${botId} AND bot_user_id = ${botUserId} AND delta_vnd = -100000`;
    if (!entry) process.exit(3);
    process.send('debited');
    await new Promise(() => setTimeout(() => process.exit(4), 12000));
  };
  await orders.createAndPayWithBalance({ botId, botUserId, productId, quantity: 1, quotedUnitPriceVnd: 100000n,
    idempotencyKey: 'crash-checkout-' + productId });
  process.exit(5);
}
run().catch(() => process.exit(6));
