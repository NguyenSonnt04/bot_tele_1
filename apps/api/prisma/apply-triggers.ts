import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

if (process.env.BOTDESK_ENV_ONLY !== 'true') {
  loadEnv({ path: resolve(__dirname, '../../../.env') });
  loadEnv();
}

const prisma = new PrismaClient();

async function main() {
  // Install the guards and counters atomically. A failed DDL statement must
  // leave the previous functions and triggers in place.
  const statements = ['guard-supplier-credentials.sql', 'triggers.sql', 'add-reconciliation-close.sql',
    'add-wallet-ledger.sql', 'add-financial-alerts.sql'].flatMap(file =>
    readFileSync(resolve(__dirname, file), 'utf8').split('-- statement-breakpoint'));
  await prisma.$transaction(statements.map(sql => prisma.$executeRawUnsafe(sql)), { timeout: 120_000 });
  console.log('Applied private credential guard, partial index and stock counters.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
