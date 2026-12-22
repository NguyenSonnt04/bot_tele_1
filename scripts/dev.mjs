import { spawn, execFile, execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import readline from 'node:readline';

const rootDir = resolve(import.meta.dirname, '..');
const cliArgs = new Set(process.argv.slice(2));
const forceSetupDb = cliArgs.has('--setup-db');
const keepDbRunning = cliArgs.has('--no-stop-db');

const COLORS = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
};

const URLS = {
  web: 'http://localhost:5173',
  api: 'http://localhost:3001/api',
  health: 'http://127.0.0.1:3001/api/health',
};

const services = {
  api: {
    key: 'api',
    name: 'API',
    color: COLORS.cyan,
    args: ['--workspace', '@bot/api', 'run', 'start:dev'],
    url: URLS.api,
    healthUrl: URLS.health,
    child: null,
    pid: null,
    status: 'stopped',
    startedAt: null,
    restartCount: 0,
    runId: 0,
    lastExitCode: null,
  },
  web: {
    key: 'web',
    name: 'WEB',
    color: COLORS.green,
    args: ['--workspace', '@bot/web', 'run', 'dev'],
    url: URLS.web,
    healthUrl: URLS.web,
    child: null,
    pid: null,
    status: 'stopped',
    startedAt: null,
    restartCount: 0,
    runId: 0,
    lastExitCode: null,
  },
};

const LOG_FILTERS = ['ALL', 'API', 'WEB'];
let logFilterIndex = 0;
let activeAction = null;
let activeTaskChild = null;
let shuttingDown = false;
let lineRl = null;

function logDev(msg, color = COLORS.yellow) {
  console.log(`${color}[DEV]${COLORS.reset} ${msg}`);
}

function formatUptime(startedAt) {
  if (!startedAt) return '-';
  const totalSec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function keyBadge(k) {
  return `${COLORS.bold}${COLORS.cyan}[${k}]${COLORS.reset}`;
}

function printBanner() {
  const filter = LOG_FILTERS[logFilterIndex];
  console.log('');
  console.log(`${COLORS.bold}${COLORS.cyan}=== Bot Telegram Platform - Dev Runner ===${COLORS.reset}`);
  console.log(`  Web Admin : ${COLORS.green}${URLS.web}${COLORS.reset} ${COLORS.dim}(first login: see docs/admin-access.md)${COLORS.reset}`);
  console.log(`  API Health: ${COLORS.cyan}${URLS.health}${COLORS.reset}`);
  console.log(`  Log Filter: ${COLORS.magenta}${filter}${COLORS.reset}${keepDbRunning ? ` ${COLORS.dim}(--no-stop-db)${COLORS.reset}` : ''}`);
  console.log('');
  console.log(
    `  ${keyBadge('R')} Restart all   ${keyBadge('A')} Restart API   ${keyBadge('W')} Restart Web   ${keyBadge('B')} Build shared + restart`,
  );
  console.log(
    `  ${keyBadge('D')} DB setup+API  ${keyBadge('O')} Open browser  ${keyBadge('S')} Status        ${keyBadge('L')} Filter log (${filter})`,
  );
  console.log(
    `  ${keyBadge('C')} Clear screen  ${keyBadge('H')} Help          ${keyBadge('Q')} / ${keyBadge('Ctrl+C')} Stop & quit`,
  );
  console.log(`${COLORS.dim}${'─'.repeat(76)}${COLORS.reset}`);
}

function pipeStreamLines(stream, target, prefix, serviceName) {
  let buffer = '';
  const clearSeqRe = /\x1b(?:c|\[2J|\[3J|\[H)/g;
  stream.on('data', (chunk) => {
    buffer += chunk.toString().replace(clearSeqRe, '');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const currentFilter = LOG_FILTERS[logFilterIndex];
      if (!serviceName || currentFilter === 'ALL' || currentFilter === serviceName) {
        target.write(`${prefix} ${line}\n`);
      }
    }
  });
  stream.on('end', () => {
    if (!buffer) return;
    const currentFilter = LOG_FILTERS[logFilterIndex];
    if (!serviceName || currentFilter === 'ALL' || currentFilter === serviceName) {
      target.write(`${prefix} ${buffer}\n`);
    }
  });
}

function startService(svc) {
  const runId = ++svc.runId;
  svc.status = 'running';
  svc.startedAt = Date.now();
  svc.lastExitCode = null;

  const child = spawn('npm', svc.args, {
    cwd: rootDir,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      FORCE_COLOR: '1',
    },
  });

  svc.child = child;
  svc.pid = child.pid ?? null;

  const prefix = `${svc.color}[${svc.name}]${COLORS.reset}`;
  pipeStreamLines(child.stdout, process.stdout, prefix, svc.name);
  pipeStreamLines(child.stderr, process.stderr, prefix, svc.name);

  child.on('exit', (code, signal) => {
    if (svc.runId !== runId) return;
    svc.child = null;
    svc.pid = null;
    svc.lastExitCode = code ?? 0;

    if (shuttingDown || svc.status === 'stopping') {
      svc.status = 'stopped';
      return;
    }

    svc.status = 'crashed';
    const reason = signal ? `signal ${signal}` : `code ${code ?? 0}`;
    const keyHint = svc.key === 'api' ? 'A' : 'W';
    console.log(
      `${COLORS.red}[${svc.name}] dung bat thuong (${reason}) — bam [${keyHint}] hoac [R] de khoi dong lai.${COLORS.reset}`,
    );
  });

  if (svc === services.api && !services.web.child) {
    void startWebWhenApiReady(child, services.web.runId);
  }
  return child;
}

async function startWebWhenApiReady(apiChild, webRunId) {
  logDev('Dang cho API san sang truoc khi khoi dong WEB...', COLORS.yellow);
  const deadline = Date.now() + 60_000;
  let warned = false;
  // A watch build can recover after a compile error. Keep hotkeys available
  // and discard stale probes after a restart or a manual Web launch.
  const waiting = () => !shuttingDown && services.api.child === apiChild &&
    services.web.runId === webRunId && !services.web.child;

  while (waiting()) {
    const response = await fetch(URLS.health, { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (!waiting()) return;
    if (response?.ok) {
      startService(services.web);
      return;
    }
    if (!warned && Date.now() >= deadline) {
      warned = true;
      logDev('API chua san sang. Van dang cho de tu khoi dong WEB. Bam [W] de chay WEB rieng.', COLORS.yellow);
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, warned ? 2000 : 500));
  }
}

function killProcessTree(child) {
  return new Promise((resolveKill) => {
    if (!child || !child.pid || child.exitCode !== null) {
      resolveKill();
      return;
    }

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveKill();
    };

    const timer = setTimeout(done, 4500);
    child.once('close', done);

    if (process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {
        // 'close' event or timeout will settle the promise
      });
    } else {
      try {
        child.kill('SIGTERM');
      } catch {
        done();
      }
      setTimeout(() => {
        if (!settled) {
          try {
            child.kill('SIGKILL');
          } catch {
            // Already exited
          }
        }
      }, 2500);
    }
  });
}

async function stopService(svc) {
  const child = svc.child;
  svc.status = 'stopping';
  svc.runId += 1;
  svc.child = null;
  svc.pid = null;

  if (child) {
    await killProcessTree(child);
    // Brief grace delay on Windows so TCP sockets release cleanly before respawn
    await new Promise((r) => setTimeout(r, 250));
  }

  svc.status = 'stopped';
  svc.startedAt = null;
}

function runCommandAsync(label, color, command, args) {
  return new Promise((resolveCode) => {
    const child = spawn(command, args, {
      cwd: rootDir,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        FORCE_COLOR: '1',
      },
    });

    activeTaskChild = child;
    const prefix = `${color}[${label}]${COLORS.reset}`;
    pipeStreamLines(child.stdout, process.stdout, prefix, null);
    pipeStreamLines(child.stderr, process.stderr, prefix, null);

    child.on('close', (code) => {
      if (activeTaskChild === child) {
        activeTaskChild = null;
      }
      resolveCode(code ?? 1);
    });

    child.on('error', (err) => {
      if (activeTaskChild === child) {
        activeTaskChild = null;
      }
      console.error(`${COLORS.red}[${label}] Loi thuc thi: ${err.message}${COLORS.reset}`);
      resolveCode(1);
    });
  });
}

async function withActionLock(label, fn) {
  if (shuttingDown) return;
  if (activeAction) {
    logDev(`Dang thuc hien "${activeAction}" — vui long cho xong...`, COLORS.dim);
    return;
  }
  activeAction = label;
  try {
    await fn();
  } catch (err) {
    logDev(`Loi khi ${label}: ${err?.message ?? err}`, COLORS.red);
  } finally {
    activeAction = null;
  }
}

async function restartTargets(keys) {
  const names = keys.map((k) => services[k].name).join(' + ');
  await withActionLock(`restart ${names}`, async () => {
    logDev(`Dang restart ${names}...`, COLORS.yellow);
    await Promise.all(keys.map((k) => stopService(services[k])));
    if (shuttingDown) return;
    for (const k of keys) {
      services[k].restartCount += 1;
    }
    if (keys.includes('api')) {
      startService(services.api);
    } else {
      startService(services.web);
    }
    logDev(`Da gui lenh khoi dong lai ${names}.`, COLORS.green);
  });
}

async function rebuildSharedAndRestart() {
  await withActionLock('build @bot/shared', async () => {
    logDev('Dang build lai @bot/shared...', COLORS.magenta);
    const code = await runCommandAsync('SHARED', COLORS.magenta, 'npm', [
      '--workspace',
      '@bot/shared',
      'run',
      'build',
    ]);
    if (shuttingDown) return;
    if (code !== 0) {
      logDev(`Build @bot/shared that bai (exit ${code}). Giu nguyen service hien tai.`, COLORS.red);
      return;
    }
    logDev('Build @bot/shared thanh cong — dang restart API + WEB...', COLORS.green);
    await Promise.all([stopService(services.api), stopService(services.web)]);
    if (shuttingDown) return;
    services.api.restartCount += 1;
    services.web.restartCount += 1;
    startService(services.api);
  });
}

async function runDbSetupAndRestartApi() {
  await withActionLock('db:setup', async () => {
    logDev('Dang chay db:setup (ensure PG + generate + push + triggers + seed)...', COLORS.blue);
    await stopService(services.api);
    if (shuttingDown) return;
    const code = await runCommandAsync('DB', COLORS.blue, 'npm', ['run', 'db:setup']);
    if (shuttingDown) return;
    if (code !== 0) {
      logDev(`db:setup that bai (exit ${code}). Bam [A] hoac [D] de thu lai.`, COLORS.red);
      return;
    }
    services.api.restartCount += 1;
    startService(services.api);
    logDev('Hoan tat db:setup va da khoi dong lai API.', COLORS.green);
  });
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
    logDev(`Da mo trinh duyet: ${url}`, COLORS.green);
  } catch (err) {
    logDev(`Khong mo duoc trinh duyet: ${err?.message ?? err}`, COLORS.red);
  }
}

async function probeHttp(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return res.ok ? `${COLORS.green}UP (${res.status})${COLORS.reset}` : `${COLORS.yellow}HTTP ${res.status}${COLORS.reset}`;
  } catch {
    return `${COLORS.dim}starting / offline${COLORS.reset}`;
  }
}

function probePostgres() {
  return new Promise((resolvePg) => {
    execFile(process.execPath, [resolve(rootDir, 'scripts/pg-local.mjs'), 'status'], { cwd: rootDir }, (err, stdout) => {
      if (err) {
        resolvePg(`${COLORS.red}error${COLORS.reset}`);
        return;
      }
      const out = stdout.trim();
      if (out.includes('Running')) {
        resolvePg(`${COLORS.green}Running${COLORS.reset}`);
      } else {
        resolvePg(`${COLORS.yellow}${out || 'Stopped'}${COLORS.reset}`);
      }
    });
  });
}

async function printStatus() {
  const [apiHealth, webHealth, pgState] = await Promise.all([
    probeHttp(URLS.health),
    probeHttp(URLS.web),
    probePostgres(),
  ]);

  const formatSvc = (svc, health) => {
    const stateColor =
      svc.status === 'running'
        ? COLORS.green
        : svc.status === 'crashed'
          ? COLORS.red
          : COLORS.yellow;
    return (
      `  ${svc.color}${svc.name.padEnd(4)}${COLORS.reset}` +
      ` state=${stateColor}${svc.status.padEnd(8)}${COLORS.reset}` +
      ` http=${health}` +
      ` pid=${svc.pid ?? '-'}` +
      ` uptime=${formatUptime(svc.startedAt)}` +
      ` restarts=${svc.restartCount}`
    );
  };

  console.log('');
  console.log(`${COLORS.bold}${COLORS.cyan}--- Trang thai he thong ---${COLORS.reset}`);
  console.log(formatSvc(services.api, apiHealth));
  console.log(formatSvc(services.web, webHealth));
  console.log(`  ${COLORS.blue}PG  ${COLORS.reset} status=${pgState}`);
  console.log(`  ${COLORS.magenta}LOG ${COLORS.reset} filter=${LOG_FILTERS[logFilterIndex]}${activeAction ? ` | busy=${activeAction}` : ''}`);
  console.log(`${COLORS.dim}${'─'.repeat(76)}${COLORS.reset}`);
}

function cycleLogFilter() {
  logFilterIndex = (logFilterIndex + 1) % LOG_FILTERS.length;
  const current = LOG_FILTERS[logFilterIndex];
  logDev(`Bo loc log: ${COLORS.bold}${COLORS.magenta}${current}${COLORS.reset}`, COLORS.magenta);
}

function restoreTerminal() {
  try {
    if (lineRl) {
      lineRl.close();
      lineRl = null;
    }
    if (process.stdin.isTTY && process.stdin.isRaw) {
      process.stdin.setRawMode(false);
    }
    process.stdin.pause();
  } catch {
    // Ignore terminal restore errors
  }
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  restoreTerminal();

  console.log('');
  logDev('Dang dung API va Web Admin...', COLORS.yellow);

  const stops = [stopService(services.api), stopService(services.web)];
  if (activeTaskChild) {
    stops.push(killProcessTree(activeTaskChild));
  }
  await Promise.all(stops);

  if (!keepDbRunning) {
    try {
      execSync('node scripts/pg-local.mjs stop', { cwd: rootDir, stdio: 'inherit' });
    } catch {
      // Ignore if external DB or already stopped
    }
  } else {
    logDev('Giu nguyen PostgreSQL local (--no-stop-db).', COLORS.dim);
  }

  logDev('Da dung toan bo dich vu. Tam biet!', COLORS.green);
  process.exit(exitCode);
}

function handleCommand(rawKey) {
  const key = rawKey.trim().toLowerCase();
  if (!key) return;

  switch (key) {
    case 'r':
      void restartTargets(['api', 'web']);
      break;
    case 'a':
      void restartTargets(['api']);
      break;
    case 'w':
      void restartTargets(['web']);
      break;
    case 'b':
      void rebuildSharedAndRestart();
      break;
    case 'd':
      void runDbSetupAndRestartApi();
      break;
    case 'o':
      openBrowser(URLS.web);
      break;
    case 's':
      void printStatus();
      break;
    case 'l':
      cycleLogFilter();
      break;
    case 'c':
      console.clear();
      printBanner();
      break;
    case 'h':
    case '?':
      printBanner();
      break;
    case 'q':
      void shutdown(0);
      break;
    default:
      break;
  }
}

function setupKeyboardShortcuts() {
  if (process.stdin.isTTY) {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    process.stdin.on('keypress', (str, key) => {
      if (key?.ctrl && key?.name === 'c') {
        void shutdown(0);
        return;
      }
      if (str === '\u0003') {
        void shutdown(0);
        return;
      }
      if (key?.ctrl || key?.meta) return;
      const ch = str ?? key?.name ?? '';
      handleCommand(ch);
    });
  } else {
    // Non-TTY fallback: allow sending single-letter commands followed by newline
    lineRl = readline.createInterface({ input: process.stdin, terminal: false });
    lineRl.on('line', (line) => handleCommand(line));
  }
}

function bootstrap() {
  // 1. Ensure local PostgreSQL cluster & .env are ready automatically
  const firstBoot = !existsSync(resolve(rootDir, '.pgdata/PG_VERSION'));
  execSync('node scripts/pg-local.mjs ensure', {
    cwd: rootDir,
    stdio: 'inherit',
  });

  // 2. Ensure @bot/shared is built
  if (!existsSync(resolve(rootDir, 'packages/shared/dist/cjs/index.js'))) {
    logDev('Building @bot/shared...', COLORS.yellow);
    execSync('npm --workspace @bot/shared run build', {
      cwd: rootDir,
      stdio: 'inherit',
    });
  }

  // 3. On first boot or --setup-db, push schema, apply triggers & seed
  if (firstBoot || forceSetupDb) {
    logDev(
      firstBoot
        ? 'Lan chay dau tien — tu dong setup schema, trigger & seed DB...'
        : 'Dang chay DB setup (--setup-db)...',
      COLORS.yellow,
    );
    execSync('npm run db:setup', {
      cwd: rootDir,
      stdio: 'inherit',
    });
  }

  printBanner();
  startService(services.api);
  setupKeyboardShortcuts();
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
process.on('SIGHUP', () => void shutdown(0));
process.on('uncaughtException', (err) => {
  restoreTerminal();
  console.error(`${COLORS.red}[DEV] Uncaught error:${COLORS.reset}`, err);
  void shutdown(1);
});

bootstrap();
