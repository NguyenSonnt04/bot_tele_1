// Launched by inventory-e2e only. No Telegram client is constructed.
if (process.env.NODE_ENV !== 'test' || !process.send || !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) process.exit(2);
require('tsx/cjs');
const verify = require('./verify-test-database.ts').default;
const { PrismaService } = require('../../dist/src/common/prisma/prisma.service.js');
const { CryptoService } = require('../../dist/src/common/crypto/crypto.service.js');
const { OutboxWorker } = require('../../dist/src/modules/telegram/outbox.worker.js');

async function run() {
  await verify();
  const db = new PrismaService();
  const job = await db.jobOutbox.findFirstOrThrow({
    where: { id: BigInt(process.argv[2]), botId: BigInt(process.argv[3]), status: 'PENDING', jobType: 'DELIVER_ORDER' },
  });
  const mock = { getOrCreateBot: async () => ({ api: {
    sendMessage: async (_chat, text) => {
      if (!text.includes('recovery-' + process.argv[4])) process.exit(3);
      process.send('received');
      // Simulate Telegram accepting the message before the worker gets a reply.
      await new Promise(() => setTimeout(() => process.exit(4), 12000));
    },
  } }) };
  await new OutboxWorker(db, new CryptoService(), mock).processOne(job);
  process.exit(5);
}
run().catch(() => process.exit(6));
