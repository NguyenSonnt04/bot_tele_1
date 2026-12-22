import { BadRequestException } from '@nestjs/common';
import { OrderStatus, PaymentMethod, Prisma } from '@prisma/client';
import { adminOrderStatuses } from '@bot/shared';
import { customerOrders } from './sales-filter';

export interface OrderFilters {
  status?: string; search?: string; from?: string; to?: string; method?: string;
}

function vietnamMidnight(day: string) {
  const date = new Date(day + 'T00:00:00+07:00');
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(+date)
      || new Date(+date + 7 * 3600000).toISOString().slice(0, 10) !== day) {
    throw new BadRequestException('Ngày lọc không hợp lệ.');
  }
  return date;
}

export function salesFilter({ status, search, from, to, method }: OrderFilters): Prisma.OrderWhereInput {
  const filters: Prisma.OrderWhereInput[] = [customerOrders, orderStatusFilter(status)];
  if (from && to && from > to) throw new BadRequestException('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  if (from) filters.push({ createdAt: { gte: vietnamMidnight(from) } });
  if (to) filters.push({ createdAt: { lt: new Date(+vietnamMidnight(to) + 86400000) } });
  if (method) {
    if (!Object.values<string>(PaymentMethod).includes(method)) throw new BadRequestException('Phương thức không hợp lệ.');
    filters.push({ paymentMethod: method as PaymentMethod });
  }
  const term = search?.trim();
  if (term) {
    const contains = { contains: term, mode: 'insensitive' as const };
    filters.push({ OR: [
      { orderCode: contains }, { product: { name: contains } },
      { productSnapshotJson: { path: ['name'], string_contains: term, mode: 'insensitive' } },
      { botUser: { username: contains } },
    ] });
  }
  return { AND: filters };
}

export const editableStatuses = Object.keys(adminOrderStatuses);
export const visibleStatuses = [...editableStatuses, 'EXPIRED', 'EXCEPTION'];

export function orderStatusFilter(status?: string): Prisma.OrderWhereInput {
  if (!status) return {};
  if (!visibleStatuses.includes(status)) throw new BadRequestException('Trạng thái không hợp lệ.');
  // These are system-only filters. A display label must never hide a case needing review.
  if (status === 'EXCEPTION' || status === 'EXPIRED') return { status };
  if (!Object.values<string>(OrderStatus).includes(status)) return { adminStatus: status };
  return { OR: [{ adminStatus: status }, { adminStatus: null, status: status as OrderStatus }] };
}
