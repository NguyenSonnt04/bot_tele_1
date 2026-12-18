import { BadRequestException } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { adminOrderStatuses } from '@bot/shared';

export const editableStatuses = Object.keys(adminOrderStatuses);
export const visibleStatuses = [...editableStatuses, 'EXPIRED', 'EXCEPTION'];

export function orderStatusFilter(status?: string): Prisma.OrderWhereInput {
  if (!status) return {};
  if (!visibleStatuses.includes(status)) throw new BadRequestException('Trạng thái không hợp lệ.');
  if (!Object.values<string>(OrderStatus).includes(status)) return { adminStatus: status };
  return { OR: [{ adminStatus: status }, { adminStatus: null, status: status as OrderStatus }] };
}
