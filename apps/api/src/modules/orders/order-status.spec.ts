import { ConflictException, ForbiddenException } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { OrdersService } from './orders.service';
import { AdminOrderStatus, adminOrderStatuses } from '@bot/shared';
import { orderStatusFilter } from './admin-status';

function setup(status: OrderStatus) {
  const db = {
    $transaction: (run: (tx: unknown) => unknown) => run(db),
    $queryRaw: vi.fn().mockResolvedValue([{ id: 1n }]),
    adminUser: { findFirst: vi.fn().mockResolvedValue({ id: 2n }) },
    jobOutbox: { findFirst: vi.fn().mockResolvedValue(null) },
    refund: { findFirst: vi.fn().mockResolvedValue(null) },
    auditLog: { create: vi.fn() },
    order: {
      findUnique: vi.fn().mockResolvedValue({
        id: 1n, botId: 3n, status, totalVnd: 1000n, paidAt: new Date(), paymentMethod: 'BANK_TRANSFER',
        productSnapshotJson: { warrantyHours: 48 }, product: {}, accounts: [],
        supplierPurchase: null, paymentChannelId: 9n, botUser: { telegramUserId: 4n },
      }),
      update: vi.fn(),
    },
    productAccount: { updateMany: vi.fn() },
    paymentAllocation: { aggregate: vi.fn().mockResolvedValue({ _sum: { allocatedVnd: null } }),
      findMany: vi.fn().mockResolvedValue([{ allocatedVnd: 1000n, transaction: {
        botId: 3n, amountVnd: 1000n, provider: 'BANK', direction: 'IN', matchStatus: 'MATCHED',
        allocations: [{ allocatedVnd: 1000n }], rawPayloadJson: {}, walletDeposit: null,
      } }]) },
  };
  const service = new OrdersService(db as never, {} as never, {} as never, { get: () => undefined } as never);
  return { db, service };
}

it('keeps channel payments on the reconciliation flow and blocks cancellation after receipt', async () => {
  const { db, service } = setup('PENDING_PAYMENT');
  expect((await service.getById(1n, 2n)).statusOptions).toEqual(['CANCELLED']);
  db.paymentAllocation.aggregate.mockResolvedValue({ _sum: { allocatedVnd: 400n } });
  expect(await service.getById(1n, 2n)).toMatchObject({ statusOptions: ['REFUNDED'], partialRefundVnd: '400' });
  await expect(service.recordStatus(1n, 2n, 'PENDING_PAYMENT', 'REFUNDED', '300')).rejects.toThrow(ConflictException);
});

it('records an external refund once with an audit trail', async () => {
  const { db, service } = setup('DELIVERED');
  expect((await service.getById(1n, 2n)).statusOptions).toEqual(['REFUNDED']);
  await service.recordStatus(1n, 2n, 'DELIVERED', 'REFUNDED');
  expect(db.order.update).toHaveBeenCalledWith({ where: { id: 1n }, data: { status: 'REFUNDED', adminStatus: null } });
  expect(db.auditLog.create).toHaveBeenCalledOnce();
  db.order.findUnique.mockResolvedValue({ status: 'REFUNDED', botId: 3n });
  await expect(service.recordStatus(1n, 2n, 'DELIVERED', 'REFUNDED')).rejects.toThrow(ConflictException);
  expect(db.order.update).toHaveBeenCalledOnce();
});

it('blocks manual delivery when PAID has no underlying bank allocation', async () => {
  const { db, service } = setup('PAID');
  db.paymentAllocation.findMany.mockResolvedValue([]);
  await expect(service.recordStatus(1n, 2n, 'PAID', 'DELIVERED')).rejects.toThrow(ConflictException);
  expect(db.order.update).not.toHaveBeenCalled();
});

it('blocks active deliveries and starts warranty on manual delivery', async () => {
  const { db, service } = setup('PAID');
  db.jobOutbox.findFirst.mockResolvedValueOnce({ id: 5n });
  await expect(service.recordStatus(1n, 2n, 'PAID', 'REFUNDED')).rejects.toThrow(ConflictException);
  await service.recordStatus(1n, 2n, 'PAID', 'DELIVERED');
  const { deliveredAt, warrantyExpiresAt } = db.order.update.mock.calls[0][0].data;
  expect(warrantyExpiresAt.getTime() - deliveredAt.getTime()).toBe(48 * 3600000);
});

it('prevents a refund label from bypassing an active warranty delivery and accepts the real refund once finished', async () => {
  const { db, service } = setup('DELIVERED');
  db.jobOutbox.findFirst.mockResolvedValue({ id: 8n });
  await expect(service.setAdminStatus(1n, 2n, {
    previousStatus: 'DELIVERED', previousDisplay: 'DELIVERED', status: 'REFUNDED',
  })).rejects.toThrow(ConflictException);
  await expect(service.recordStatus(1n, 2n, 'DELIVERED', 'REFUNDED')).rejects.toThrow(ConflictException);
  expect(db.order.update).not.toHaveBeenCalled();
  db.jobOutbox.findFirst.mockResolvedValue(null);
  await service.recordStatus(1n, 2n, 'DELIVERED', 'REFUNDED');
  expect(db.order.update).toHaveBeenCalledOnce();
});

it('rejects unauthorized updates', async () => {
  const { db, service } = setup('DELIVERED');
  db.adminUser.findFirst.mockResolvedValue(null);
  await expect(service.recordStatus(1n, 2n, 'DELIVERED', 'REFUNDED')).rejects.toThrow(ForbiddenException);
  expect(db.order.update).not.toHaveBeenCalled();
});

it('reserves REFUNDED for a recorded refund even if a late transfer may still be matched', async () => {
  for (const previousStatus of ['PENDING_PAYMENT', 'CANCELLED', 'EXPIRED', 'EXCEPTION', 'PAID'] as const) {
    const { db, service } = setup(previousStatus);
    await expect(service.setAdminStatus(1n, 2n, {
      previousStatus, previousDisplay: previousStatus, status: 'REFUNDED',
    })).rejects.toThrow(ConflictException);
    expect(db.order.update).not.toHaveBeenCalled();
  }
});

it('allows other admin labels on cancelled orders without triggering fulfillment', async () => {
  const statuses = Object.keys(adminOrderStatuses) as AdminOrderStatus[];
  for (const status of statuses.filter(label => label !== 'REFUNDED')) {
    const { db, service } = setup('CANCELLED');
    await service.setAdminStatus(1n, 2n, { previousStatus: 'CANCELLED', previousDisplay: 'CANCELLED', status });
    expect(db.order.update).toHaveBeenCalledWith({
      where: { id: 1n }, data: { adminStatus: status === 'CANCELLED' ? null : status },
    });
    expect(db.auditLog.create).toHaveBeenCalledOnce();
  }
});

it('rejects stale or unauthorized admin edits', async () => {
  const { db, service } = setup('CANCELLED');
  const input = { previousStatus: 'CANCELLED', previousDisplay: 'PROCESSING', status: 'PAID' } as const;
  await expect(service.setAdminStatus(1n, 2n, input)).rejects.toThrow(ConflictException);
  db.adminUser.findFirst.mockResolvedValue(null);
  await expect(service.setAdminStatus(1n, 2n, input)).rejects.toThrow(ForbiddenException);
  expect(db.order.update).not.toHaveBeenCalled();
});

it('filters on the visible admin status before the system status', () => {
  expect(orderStatusFilter('PROCESSING')).toEqual({ adminStatus: 'PROCESSING' });
  expect(orderStatusFilter('CANCELLED')).toEqual({
    OR: [{ adminStatus: 'CANCELLED' }, { adminStatus: null, status: 'CANCELLED' }],
  });
});
