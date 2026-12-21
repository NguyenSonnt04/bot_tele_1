import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

export class SupplierHttpError extends Error {
  constructor(readonly status: number) {
    super('Supplier HTTP error');
  }
}

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) blocked.addSubnet(address, prefix);
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  blocked.addSubnet(address, prefix, 'ipv6');
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

export function normalizePublicSupplierEndpoint(value: string) {
  const url = new URL(value.trim());
  const hostname = url.hostname.replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash
    || isIP(hostname) || hostname.startsWith('[') || !hostname.includes('.')
    || /\.(localhost|local|internal|test|invalid|onion|arpa)$/.test(hostname)) {
    throw new Error('Invalid public HTTPS endpoint');
  }
  url.hostname = hostname;
  return url.href.replace(/\/+$/, '');
}

export function isPublicSupplierAddress(address: string, family: number) {
  if (family === 4) return isIP(address) === 4 && !blocked.check(address);
  return family === 6 && isIP(address) === 6
    && globalIpv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

export async function requestPublicSupplier(url: URL, headers: Record<string, string>, body?: string) {
  const signal = AbortSignal.timeout(5000);
  const addresses = await lookup(url.hostname, { all: true });
  const address = addresses[0];
  if (!address || addresses.some(entry => !isPublicSupplierAddress(entry.address, entry.family))) {
    throw new Error('Supplier resolved to a non-public address');
  }
  signal.throwIfAborted();
  return new Promise<unknown>((resolve, reject) => {
    // Pin the checked address for this request while retaining TLS verification of the domain.
    const req = request(url, {
      method: body ? 'POST' : 'GET', headers, signal, agent: false, family: address.family,
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
    }, res => {
      res.on('error', reject);
      if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
        res.destroy();
        reject(new SupplierHttpError(res.statusCode ?? 0));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 256_000) {
          res.destroy(new Error('Supplier response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}
