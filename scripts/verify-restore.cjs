// Run only on an isolated restore. Never loads application configuration files.
const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const path = require('node:path');

async function main() {
  const base = resolve(process.argv[2] || 'apps/api');
  const load = createRequire(path.join(base, 'package.json'));
  const { PrismaClient } = load('@prisma/client');
  const { CryptoService } = load('./dist/src/common/crypto/crypto.service.js');
  const { verifyRestore } = load('./dist/src/modules/health/restore-verification.js');
  const { databaseReady } = load('./dist/src/modules/health/database-readiness.js');
  const target = new URL(process.env.RESTORE_DATABASE_URL || '');
  const directory = process.env.RESTORE_DATA_DIRECTORY;
  if (!directory || !path.isAbsolute(directory) || !['postgres:', 'postgresql:'].includes(target.protocol) ||
      !['127.0.0.1', '[::1]'].includes(target.hostname) || !target.port || ['5432','5433'].includes(target.port) ||
      !/^\/[a-zA-Z0-9_]+$/.test(target.pathname) ||
      !/(^|_)(restore|review|test|e2e)(_|$)/i.test(target.pathname.slice(1)) ||
      [...target.searchParams].some(([k,v]) => !(k === 'schema' && v === 'public') &&
        !(k === 'connection_limit' && /^\d+$/.test(v)))) throw new Error();
  const db = new PrismaClient({ datasourceUrl: target.href });
  try {
    const crypto = new CryptoService();
    const [server] = await db.$queryRaw`SELECT current_database() AS name, inet_server_port() AS port,
      host(inet_server_addr()) AS addr, current_setting('data_directory') AS dir`;
    if (server.name !== target.pathname.slice(1) || server.port !== Number(target.port) ||
        !['127.0.0.1', '::1'].includes(server.addr) || resolve(server.dir) !== resolve(directory) ||
        resolve(directory).split(/[\\/]/).some(part => part.toLowerCase() === '.pgdata')) throw new Error();
    const schemaReady = await databaseReady(db, true);
    const report = await db.$transaction(tx => verifyRestore(tx, crypto),
      { isolationLevel: 'RepeatableRead', timeout: 120000 });
    console.log(JSON.stringify({ schemaReady, ...report }));
    if (!schemaReady || report.failed || !report.checked || !report.digests || report.hashOnlyTokens) process.exitCode = 2;
  } finally {
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error('Restore verification failed. Check isolated target, permissions, build and key configuration.');
  process.exitCode = 1;
});
