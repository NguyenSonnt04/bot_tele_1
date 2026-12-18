import { spawnSync, execFileSync } from 'node:child_process';
import {
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

const rootDir = resolve(import.meta.dirname, '..');
const pgDataDir = resolve(rootDir, '.pgdata');
const envPath = resolve(rootDir, '.env');
const envExamplePath = resolve(rootDir, '.env.example');

const LOCAL_HOST = '127.0.0.1';
const LOCAL_PORT = '5433';
const LOCAL_USER = 'bot_dev';
const LOCAL_DB = 'bot_telegram';

function findPgBinDir() {
  const base = 'C:\\Program Files\\PostgreSQL';
  if (existsSync(base)) {
    const versions = readdirSync(base)
      .filter((v) => /^\d+$/.test(v))
      .sort((a, b) => Number(b) - Number(a));
    for (const v of versions) {
      const bin = join(base, v, 'bin');
      if (existsSync(join(bin, 'pg_ctl.exe'))) {
        return bin;
      }
    }
  }
  throw new Error(
    'Khong tim thay thu muc bin cua PostgreSQL tai C:\\Program Files\\PostgreSQL\\*\\bin',
  );
}

function readEnvMap() {
  const map = {};
  if (!existsSync(envPath)) return map;
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    let v = line.slice(eq + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    map[k] = v;
  }
  return map;
}

function ensureEnvFile() {
  const existing = readEnvMap();
  const currentUrl = existing.DATABASE_URL ?? '';

  if (
    existsSync(envPath) &&
    currentUrl &&
    !currentUrl.includes('YOUR_POSTGRES_PASSWORD')
  ) {
    const m = currentUrl.match(/^postgresql:\/\/([^:]+):([^@]+)@([^:/]+):(\d+)\/([^?]+)/);
    if (m) {
      return {
        user: m[1],
        password: decodeURIComponent(m[2]),
        host: m[3],
        port: m[4],
        db: m[5],
        isLocalCluster: m[3] === LOCAL_HOST && m[4] === LOCAL_PORT,
      };
    }
  }

  if (existsSync(envPath) || existsSync(join(pgDataDir, 'PG_VERSION'))) {
    throw new Error('Cannot safely initialize .env for an existing installation. Verify DATABASE_URL and restore the original keys. See docs/admin-access.md.');
  }

  const password = randomBytes(16).toString('hex');
  const jwtSecret = randomBytes(32).toString('hex');
  const encKey = randomBytes(32).toString('hex');
  const hashPepper = randomBytes(32).toString('hex');
  const dbUrl = `postgresql://${LOCAL_USER}:${password}@${LOCAL_HOST}:${LOCAL_PORT}/${LOCAL_DB}?schema=public`;

  let template = readFileSync(envExamplePath, 'utf8');
  template = template
    .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL="${dbUrl}"`)
    .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET="${jwtSecret}"`)
    .replace(/^SEED_ADMIN_PASSWORD=.*$/m, `SEED_ADMIN_PASSWORD="${randomBytes(24).toString('base64url')}"`)
    .replace(/^APP_ENCRYPTION_KEY=.*$/m, `APP_ENCRYPTION_KEY="${encKey}"`)
    .replace(/^APP_HASH_PEPPER=.*$/m, `APP_HASH_PEPPER="${hashPepper}"`);

  writeFileSync(envPath, template, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  console.log(
    `[PG] Da tu dong tao file .env ket noi PostgreSQL local tai ${LOCAL_HOST}:${LOCAL_PORT}/${LOCAL_DB}`,
  );

  return {
    user: LOCAL_USER,
    password,
    host: LOCAL_HOST,
    port: LOCAL_PORT,
    db: LOCAL_DB,
    isLocalCluster: true,
  };
}

function isRunning(binDir) {
  const res = spawnSync(join(binDir, 'pg_ctl.exe'), ['status', '-D', pgDataDir], {
    stdio: 'ignore',
  });
  return res.status === 0;
}

function ensureCluster(cfg) {
  if (!cfg.isLocalCluster) {
    console.log(`[PG] Dang dung PostgreSQL ngoai (${cfg.host}:${cfg.port}/${cfg.db}).`);
    return;
  }

  const binDir = findPgBinDir();

  if (!existsSync(join(pgDataDir, 'PG_VERSION'))) {
    console.log(`[PG] Khoi tao cum PostgreSQL rieng cua du an tai .pgdata (port ${cfg.port})...`);
    const pwFile = resolve(rootDir, '.pgpass.tmp');
    writeFileSync(pwFile, `${cfg.password}\n`, 'utf8');
    try {
      execFileSync(
        join(binDir, 'initdb.exe'),
        [
          '-D',
          pgDataDir,
          '-U',
          cfg.user,
          '--auth=scram-sha-256',
          `--pwfile=${pwFile}`,
          '-E',
          'UTF8',
          '--locale=C',
        ],
        { stdio: 'inherit' },
      );
    } finally {
      if (existsSync(pwFile)) unlinkSync(pwFile);
    }

    // Configure dedicated local port & localhost binding
    const confPath = join(pgDataDir, 'postgresql.conf');
    const conf = readFileSync(confPath, 'utf8');
    writeFileSync(
      confPath,
      `${conf}\nlisten_addresses = '${cfg.host}'\nport = ${cfg.port}\n`,
      'utf8',
    );
  }

  if (!isRunning(binDir)) {
    console.log(`[PG] Dang khoi dong PostgreSQL local (port ${cfg.port})...`);
    execFileSync(
      join(binDir, 'pg_ctl.exe'),
      ['start', '-D', pgDataDir, '-l', join(pgDataDir, 'postgres.log'), '-w'],
      { stdio: 'inherit' },
    );
  } else {
    console.log(`[PG] PostgreSQL local dang chay tai ${cfg.host}:${cfg.port}.`);
  }

  // Ensure database exists
  const env = { ...process.env, PGPASSWORD: cfg.password };
  const check = spawnSync(
    join(binDir, 'psql.exe'),
    [
      '-h',
      cfg.host,
      '-p',
      cfg.port,
      '-U',
      cfg.user,
      '-d',
      'postgres',
      '-tAc',
      `SELECT 1 FROM pg_database WHERE datname='${cfg.db}'`,
    ],
    { env, encoding: 'utf8' },
  );

  if (check.status !== 0) {
    throw new Error(`Khong ket noi duoc PostgreSQL local: ${check.stderr}`);
  }

  if (check.stdout.trim() !== '1') {
    console.log(`[PG] Dang tao database "${cfg.db}"...`);
    execFileSync(
      join(binDir, 'psql.exe'),
      [
        '-h',
        cfg.host,
        '-p',
        cfg.port,
        '-U',
        cfg.user,
        '-d',
        'postgres',
        '-c',
        `CREATE DATABASE "${cfg.db}";`,
      ],
      { env, stdio: 'inherit' },
    );
  }
}

function stopCluster() {
  const binDir = findPgBinDir();
  if (existsSync(join(pgDataDir, 'PG_VERSION')) && isRunning(binDir)) {
    console.log('[PG] Dang dung PostgreSQL local...');
    execFileSync(join(binDir, 'pg_ctl.exe'), ['stop', '-D', pgDataDir, '-m', 'fast'], {
      stdio: 'inherit',
    });
  } else {
    console.log('[PG] PostgreSQL local khong chay.');
  }
}

const cmd = process.argv[2] ?? 'ensure';
if (cmd === 'ensure') {
  const cfg = ensureEnvFile();
  ensureCluster(cfg);
} else if (cmd === 'stop') {
  stopCluster();
} else if (cmd === 'status') {
  const binDir = findPgBinDir();
  console.log(isRunning(binDir) ? '[PG] Running' : '[PG] Stopped');
} else {
  console.error('Usage: node scripts/pg-local.mjs [ensure|stop|status]');
  process.exit(1);
}
