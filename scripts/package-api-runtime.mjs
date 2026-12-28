// Assemble a standalone API in a NEW directory on the target OS and architecture.
// The build and Prisma client must already exist. No migrations or app startup.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const [, , target, build] = process.argv;
assert(target, 'Usage: node scripts/package-api-runtime.mjs NEW_OUTPUT_DIR [BUILD_ROOT]');
const root = realpathSync(build ?? fileURLToPath(new URL('..', import.meta.url)));
const out = join(realpathSync(dirname(resolve(target))), basename(resolve(target)));
const fromRoot = relative(root, out);
assert(fromRoot.startsWith('..' + sep) || isAbsolute(fromRoot),
  'Use a new output directory outside the build tree');
const json = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
const lock = json('package-lock.json');
const api = json('apps/api/package.json');
const shared = json('packages/shared/package.json');
assert.equal(lock.lockfileVersion, 3);
assert.deepEqual(lock.packages['apps/api'].dependencies, api.dependencies);
assert.deepEqual(Object.keys(shared.dependencies ?? {}), [], 'Review runtime packages for shared');
assert.equal(api.name, '@bot/api');
assert.equal(shared.name, '@bot/shared');
const { name, version } = api;
const dependencies = { ...api.dependencies, '@bot/shared': 'file:shared' };
const packages = {
  '': { name, version, dependencies },
  'node_modules/@bot/shared': { version: shared.version, resolved: 'file:shared' },
};

// Retain original versions, nested overrides, URLs and integrity. Optional peers
// (notably the Prisma CLI) are included only if a runtime dependency requires them.
function include(parent, dependency) {
  let location = parent;
  let key;
  while (true) {
    key = (location ? location + '/' : '') + 'node_modules/' + dependency;
    if (lock.packages[key]) break;
    assert(location, 'Missing locked dependency: ' + dependency);
    location = location.slice(0, Math.max(0, location.lastIndexOf('/node_modules/')));
  }
  if (packages[key]) return;
  const entry = lock.packages[key];
  assert(!entry.dev && !entry.link && entry.integrity && entry.resolved?.startsWith('https://registry.npmjs.org/'),
    'Unexpected runtime source: ' + key);
  packages[key] = entry;
  for (const child of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) include(key, child);
  for (const peer of Object.keys(entry.peerDependencies ?? {})) {
    if (!entry.peerDependenciesMeta?.[peer]?.optional) include(key, peer);
  }
}
for (const dep of Object.keys(dependencies)) {
  assert(!lock.packages['apps/api/node_modules/' + dep], 'Review workspace-local dependency: ' + dep);
  if (dep !== '@bot/shared') include('', dep);
}
const forbidden = /(?:^|\/)node_modules\/(?:prisma|@prisma\/config|deepmerge-ts|typescript|vitest|tinypool|@vitest\/[^/]+|@nestjs\/cli)$/;
assert(!Object.keys(packages).some(key => forbidden.test(key)), 'Build-only dependency in API runtime');

// mkdir without recursive prevents overwriting an existing artifact or its node_modules.
mkdirSync(out);
const write = (file, data) => writeFileSync(join(out, file), JSON.stringify(data, null, 2) + '\n');
write('package.json', {
  name, version, private: true, dependencies, scripts: { start: 'node dist/src/main.js' },
  // category-banner resolves its storage location via the API package itself.
  exports: { './package.json': './package.json' },
});
write('package-lock.json', { name, version, lockfileVersion: 3, requires: true, packages });

function copyBuild(source, dest, accept) {
  mkdirSync(dest, { recursive: true });
  for (const file of readdirSync(source, { withFileTypes: true })) {
    if (file.name.startsWith('.') || file.name === 'test' || file.name === '__tests__') continue;
    const src = join(source, file.name);
    const dst = join(dest, file.name);
    assert(!file.isSymbolicLink(), 'Unexpected link in build');
    if (file.isDirectory()) copyBuild(src, dst, accept);
    else if (file.isFile() && accept.test(file.name) && !/\.(spec|test)\.js$/.test(file.name)) copyFileSync(src, dst);
  }
}
copyBuild(join(root, 'apps/api/dist/src'), join(out, 'dist/src'), /\.(js|svg)$/);
copyBuild(join(root, 'packages/shared/dist'), join(out, 'shared/dist'), /\.js$/);
write('shared/package.json', {
  name: shared.name, version: shared.version, private: true, main: shared.main, exports: shared.exports,
});

function npm(args) {
  // All shell arguments are constants. Paths from the caller are passed only as cwd.
  const result = spawnSync('npm', [...args, '--install-links', '--ignore-scripts', '--workspaces=false'], {
    cwd: out, shell: process.platform === 'win32', encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('npm ' + args[0] + ' failed. Inspect the isolated directory before release.');
  return result.stdout;
}
npm(['ci', '--no-audit', '--no-fund']);
npm(['ls', '--all', '--json']);
const audit = JSON.parse(npm(['audit', '--json']));
assert.equal(audit.metadata.vulnerabilities.total, 0);

const generated = 'node_modules/.prisma/client';
copyBuild(join(root, generated), join(out, generated), /^(?:default\.js|index\.js|package\.json|schema\.prisma|(?:lib)?query_engine-[\w.-]+\.node)$/);
// Resolve strictly from the artifact, without loading config, connecting or booting workers.
const smoke = spawnSync(process.execPath, ['-e', `
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.resolve('node_modules/.prisma/client');
  const engines = fs.readdirSync(dir).filter(n => n.endsWith('.node'));
  assert.equal(engines.length, 1);
  require(path.join(dir, engines[0]));
  const { Prisma, PrismaClient } = require('@prisma/client');
  assert.equal(Prisma.prismaVersion.client, require('@prisma/client/package.json').version);
  assert.equal(typeof PrismaClient, 'function');
  assert(fs.existsSync(path.join(dir, 'schema.prisma')));
  assert.equal(typeof new PrismaClient().order.findFirst, 'function');
  assert.equal(typeof require('./dist/src/app.module').AppModule, 'function');
  assert.equal(require.resolve('@bot/api/package.json', {paths:[path.resolve('dist/src')]}), path.resolve('package.json'));
  fs.accessSync('dist/src/main.js');
  fs.accessSync(require.resolve('swagger-ui-dist/swagger-ui.css'));
  const { renderVietQrCard } = require('./dist/src/modules/telegram/vietqr-card');
  assert.equal(renderVietQrCard('offline-fixture', 'TEST').readUInt32BE(), 0x89504e47);
  for (const file of Object.keys(require.cache)) {
    assert(file.startsWith(process.cwd() + path.sep), 'Module loaded outside runtime');
  }
`], {
  cwd: out, stdio: 'inherit',
  env: { NODE_ENV: 'test', ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}) },
});
assert.equal(smoke.status, 0, 'Runtime smoke test failed');
write('runtime-check.json', {
  node: process.version, platform: process.platform, arch: process.arch,
  prismaClient: packages['node_modules/@prisma/client'].version,
  audit: audit.metadata, checkedAt: new Date().toISOString(),
});
console.log('API runtime verified. Locked packages:', Object.keys(packages).length - 1, 'npm audit findings: 0');
