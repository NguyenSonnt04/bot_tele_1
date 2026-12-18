import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export const binanceMethods = ['UID', 'BSC', 'TRX', 'ETH'] as const;
export type BinanceMethod = typeof binanceMethods[number];
export type BinanceRoute = { method: BinanceMethod; destination: string; enabled: boolean };
export const binanceLabels = {
  UID: 'Binance ID', BSC: 'BEP20 · BNB Smart Chain', TRX: 'TRC20 · TRON', ETH: 'ERC20 · Ethereum',
};

function validTron(address: string) {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return false;
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const n = [...address].reduce((acc, c) => acc * 58n + BigInt(alphabet.indexOf(c)), 0n);
  const bytes = Buffer.from(n.toString(16).padStart(50, '0'), 'hex');
  const sha = (data: Buffer) => createHash('sha256').update(data).digest();
  return bytes.length === 25 && bytes[0] === 0x41 && sha(sha(bytes.subarray(0, 21))).subarray(0, 4).equals(bytes.subarray(21));
}

export function validDestination(method: BinanceMethod, value: string) {
  if (method === 'UID') return /^[1-9]\d{0,19}$/.test(value);
  if (method === 'TRX') return validTron(value);
  return /^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0{40}$/.test(value);
}

export function validateRoutes(input: unknown): BinanceRoute[] {
  if (!Array.isArray(input) || input.length > 4) throw new BadRequestException('Tối đa 4 cách nhận USDT.');
  const seen = new Set<BinanceMethod>();
  return input.map(row => {
    if (!row || !binanceMethods.includes(row.method) || seen.has(row.method)
      || typeof row.destination !== 'string' || typeof row.enabled !== 'boolean') {
      throw new BadRequestException('Phương thức nhận USDT không hợp lệ hoặc bị trùng.');
    }
    const method: BinanceMethod = row.method;
    const destination = row.destination.trim();
    if ((row.enabled || destination) && !validDestination(method, destination)) {
      throw new BadRequestException('Kiểm tra lại thông tin nhận ' + binanceLabels[method] + '.');
    }
    seen.add(method);
    return { method, destination, enabled: row.enabled };
  });
}

// Never reinterpret an old Pay ID as a Binance UID. A legacy wallet must be reviewed before activation.
export function readRoutes(saved: { binanceRoutes?: BinanceRoute[]; binanceNetwork?: string; binanceWalletAddress?: string } | null) {
  const network = saved?.binanceNetwork?.trim().toUpperCase();
  const legacy = { BEP20: 'BSC', TRC20: 'TRX', ERC20: 'ETH' }[network ?? ''] ?? network;
  return binanceMethods.map(method => {
    const route = Array.isArray(saved?.binanceRoutes) ? saved.binanceRoutes.find(r => r?.method === method) : undefined;
    const old = !saved?.binanceRoutes && method !== 'UID' && legacy === method ? saved?.binanceWalletAddress?.trim() : '';
    const destination = route?.destination ?? (old && validDestination(method, old) ? old : '');
    return { method, destination, enabled: route?.enabled === true && validDestination(method, destination) };
  });
}
