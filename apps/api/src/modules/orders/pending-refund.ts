import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** Call under the same order lock as the refund writer. */
export async function assertNotRefunding(tx: Prisma.TransactionClient, orderId: bigint) {
  const pending = await tx.refund.findFirst({ where: {
    orderId, refundMethod: 'POINTS', status: { not: 'REJECTED' },
  }, select: { id: true } });
  if (pending) throw new ConflictException('Đơn đang có phiếu hoàn vào ví, không thể cấp hoặc gửi hàng.');
}
