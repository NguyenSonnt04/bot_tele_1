import { ConflictException } from '@nestjs/common';

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConflictException('Shop nguồn trả dữ liệu không hợp lệ.');
  return value as Record<string, unknown>;
}

export function money(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^\d{1,18}$/.test(value)) return BigInt(value);
  throw new ConflictException('Shop nguồn trả số tiền không hợp lệ.');
}

export function quantity(value: unknown, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
    throw new ConflictException('Shop nguồn trả số lượng không hợp lệ.');
  }
  return value;
}
