import { PrismaClient } from '@prisma/client';
import { isAbsolute, resolve } from 'node:path';

export function testTarget(value?: string) {
  const denied = new Error('E2E cần TEST_DATABASE_URL riêng trên loopback, cổng riêng và tên DB chứa test, e2e hoặc review.');
  let url: URL;
  try { url = new URL(value ?? ''); } catch { throw denied; }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1'
    || !url.port || ['5432', '5433'].includes(url.port) || !/^\/[a-zA-Z0-9_]+$/.test(url.pathname)
    || !/(^|_)(test|e2e|review)(_|$)/i.test(url.pathname.slice(1))
    || [...url.searchParams].some(([k, v]) => !(k === 'schema' && v === 'public') && !(k === 'connection_limit' && /^\d+$/.test(v)))) {
    throw denied;
  }
  return url;
}

export function verifyTestDirectory(actual: string, expected?: string) {
  if (!expected || !isAbsolute(expected) || !isAbsolute(actual) || resolve(actual) !== resolve(expected) ||
      resolve(actual).split(/[\\/]/).some(part => part.toLowerCase() === '.pgdata')) {
    throw new Error('Cần TEST_DATABASE_DIRECTORY khớp thư mục tuyệt đối của cụm thử mới.');
  }
}

export default async function verifyTestDatabase() {
  const target = testTarget(process.env.TEST_DATABASE_URL);
  const db = new PrismaClient({ datasourceUrl: target.href });
  try {
    const [actual] = await db.$queryRaw<{ port: number; name: string; dir: string; host: string }[]>`
      SELECT inet_server_port() AS port, current_database() AS name,
             current_setting('data_directory') AS dir, host(inet_server_addr()) AS host`;
    if (!actual || actual.port !== Number(target.port) || actual.name !== target.pathname.slice(1)
      || actual.host !== target.hostname) {
      throw new Error('Đích PostgreSQL không khớp cụm thử.');
    }
    verifyTestDirectory(actual.dir, process.env.TEST_DATABASE_DIRECTORY);
    console.info('E2E PostgreSQL', actual.host, actual.port, actual.name);
  } finally {
    await db.$disconnect();
  }
}
