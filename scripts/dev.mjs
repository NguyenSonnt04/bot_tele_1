import { spawn, execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..');

const COLORS = {
  reset: '\x1b[0m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
};

// 1. Ensure local PostgreSQL cluster & .env are ready automatically
const firstBoot = !existsSync(resolve(rootDir, '.pgdata/PG_VERSION'));
execSync('node scripts/pg-local.mjs ensure', {
  cwd: rootDir,
  stdio: 'inherit',
});

// 2. Ensure @bot/shared is built
if (!existsSync(resolve(rootDir, 'packages/shared/dist/cjs/index.js'))) {
  console.log(`${COLORS.yellow}[DEV] Building @bot/shared...${COLORS.reset}`);
  execSync('npm --workspace @bot/shared run build', {
    cwd: rootDir,
    stdio: 'inherit',
  });
}

// 3. On first boot of local Postgres, auto push schema, apply triggers & seed
if (firstBoot) {
  console.log(`${COLORS.yellow}[DEV] Lan chay dau tien — tu dong setup schema, trigger & seed DB...${COLORS.reset}`);
  execSync('npm run db:setup', {
    cwd: rootDir,
    stdio: 'inherit',
  });
}

const children = [];

function startService(name, color, args) {
  const child = spawn('npm', args, {
    cwd: rootDir,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const prefix = `${color}[${name}]${COLORS.reset}`;
  const pipeLines = (stream, target) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        target.write(`${prefix} ${line}\n`);
      }
    });
    stream.on('end', () => {
      if (buffer) target.write(`${prefix} ${buffer}\n`);
    });
  };

  pipeLines(child.stdout, process.stdout);
  pipeLines(child.stderr, process.stderr);

  child.on('exit', (code) => {
    console.log(`${prefix} exited with code ${code ?? 0}`);
  });

  children.push(child);
  return child;
}

console.log(`${COLORS.cyan}[DEV] Starting API (http://localhost:3001/api) and Web Admin (http://localhost:5173)...${COLORS.reset}`);
startService('API', COLORS.cyan, ['--workspace', '@bot/api', 'run', 'start:dev']);
startService('WEB', COLORS.green, ['--workspace', '@bot/web', 'run', 'dev']);

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${COLORS.yellow}[DEV] Stopping API and Web Admin...${COLORS.reset}`);
  for (const child of children) {
    if (!child.pid) continue;
    if (process.platform === 'win32') {
      try {
        execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
      } catch {
        // Process already exited
      }
    } else {
      child.kill('SIGTERM');
    }
  }
  try {
    execSync('node scripts/pg-local.mjs stop', { cwd: rootDir, stdio: 'inherit' });
  } catch {
    // Ignore if external DB or already stopped
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
