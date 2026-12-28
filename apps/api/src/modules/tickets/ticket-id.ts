import { BadRequestException } from '@nestjs/common';

export function parseId(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new BadRequestException('Mã không hợp lệ.');
  }
  return BigInt(value);
}
