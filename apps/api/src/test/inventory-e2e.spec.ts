import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { AccountStatus, OrderStatus, StockMode } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { AuditService } from '../common/audit/audit.service';
import { ProductsService } from '../modules/products/products.service';
import { AccountsService } from '../modules/accounts/accounts.service';
import { OrdersService } from '../modules/orders/orders.service';
import { TicketsService } from '../modules/tickets/tickets.service';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import { TelegramManagerService } from '../modules/telegram/telegram-manager.service';

loadEnv({ path: resolve(__dirname, '../../../../.env') });
loadEnv();

describe('P0 Inventory, Concurrency (K02), Bulk Import (K03) & Warranty 1-1 E2E', () => {
  const prisma = new PrismaService();
  const config = new ConfigService();
  const crypto = new CryptoService(config);
  const audit = new AuditService(prisma);
  const productsService = new ProductsService(prisma, crypto, audit);
  const accountsService = new AccountsService(
    prisma,
    crypto,
    audit,
    productsService,
  );
  const ordersService = new OrdersService(prisma, crypto, audit, config);
  const ticketsService = new TicketsService(prisma, crypto);

  let adminId: bigint;
  let testBotId: bigint;
  let testCategoryId: bigint;
  let testUserId: bigint;
  let k02ProductId: bigint;
  let k03ProductId: bigint;

  beforeAll(async () => {
    await prisma.$connect();

    const admin = await prisma.adminUser.findFirstOrThrow({ where: { isSuperAdmin: true, isActive: true } });
    adminId = admin.id;

    const bot = await prisma.bot.create({
      data: {
        name: `__E2E_TEST_BOT_${Date.now()}`,
        tokenEncrypted: crypto.encrypt('TEST_TOKEN_DO_NOT_USE'),
        webhookSecret: 'e2e_secret',
        isActive: true,
      },
    });
    testBotId = bot.id;

    const cat = await prisma.category.create({
      data: {
        botId: testBotId,
        name: 'E2E Category',
        isActive: true,
      },
    });
    testCategoryId = cat.id;

    const user = await prisma.botUser.create({
      data: {
        botId: testBotId,
        telegramUserId: BigInt(900_000_000 + Math.floor(Math.random() * 99_999)),
        username: 'e2e_tester',
        firstName: 'E2E',
      },
    });
    testUserId = user.id;

    const p1 = await productsService.create(
      {
        botId: Number(testBotId),
        categoryId: Number(testCategoryId),
        name: 'K02 Concurrency Product',
        priceVnd: 45000,
        stockMode: StockMode.ACCOUNT_POOL,
        warrantyCode: 'BH2D',
        warrantyHours: 48,
      },
      adminId,
    );
    k02ProductId = p1.id;

    const p2 = await productsService.create(
      {
        botId: Number(testBotId),
        categoryId: Number(testCategoryId),
        name: 'K03 Bulk 10k Product',
        priceVnd: 25000,
        stockMode: StockMode.ACCOUNT_POOL,
      },
      adminId,
    );
    k03ProductId = p2.id;
  }, 30_000);

  afterAll(async () => {
    if (testBotId) {
      // Clean up all test rows in dependency-safe order
      await prisma.ticketMessage.deleteMany({ where: { ticket: { botId: testBotId } } });
      await prisma.ticket.deleteMany({ where: { botId: testBotId } });
      await prisma.jobOutbox.deleteMany({ where: { botId: testBotId } });
      await prisma.auditLog.deleteMany({ where: { botId: testBotId } });
      await prisma.productAccount.deleteMany({ where: { botId: testBotId } });
      await prisma.order.deleteMany({ where: { botId: testBotId } });
      await prisma.restockSubscription.deleteMany({ where: { botId: testBotId } });
      await prisma.product.deleteMany({ where: { botId: testBotId } });
      await prisma.category.deleteMany({ where: { botId: testBotId } });
      await prisma.botUser.deleteMany({ where: { botId: testBotId } });
      await prisma.bot.delete({ where: { id: testBotId } });
    }
    await prisma.$disconnect();
  }, 30_000);

  it('K02: 30 concurrent purchases for 5 last accounts reserve exactly 5 with zero oversell/deadlock', async () => {
    // Seed 5 accounts via bulk import
    const importRes = await accountsService.addBulk(
      k02ProductId,
      {
        rawText: [
          'race1@test.com:pass1',
          'race2@test.com:pass2',
          'race3@test.com:pass3',
          'race4@test.com:pass4',
          'race5@test.com:pass5',
        ].join('\n'),
        checkDuplicate: true,
      },
      adminId,
    );
    expect(importRes.added).toBe(5);

    const beforeProd = await prisma.product.findUniqueOrThrow({
      where: { id: k02ProductId },
    });
    expect(beforeProd.availableCount).toBe(5);

    // Fire 30 simultaneous createAndReserve calls
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, idx) =>
        ordersService.createAndReserve({
          botId: testBotId,
          botUserId: testUserId,
          productId: k02ProductId,
          quantity: 1,
          idempotencyKey: `race-req-${idx}`,
        }),
      ),
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(5);
    expect(rejected).toHaveLength(25);

    // Verify trigger counters and unique 1-1 account assignment
    const afterProd = await prisma.product.findUniqueOrThrow({
      where: { id: k02ProductId },
    });
    expect(afterProd.availableCount).toBe(0);
    expect(afterProd.reservedCount).toBe(5);
    expect(afterProd.soldCount).toBe(0);

    const reservedAccounts = await prisma.productAccount.findMany({
      where: { productId: k02ProductId, status: AccountStatus.RESERVED },
    });
    expect(reservedAccounts).toHaveLength(5);
    const distinctOrders = new Set(
      reservedAccounts.map((a) => a.orderId?.toString()),
    );
    expect(distinctOrders.size).toBe(5);

    // Verify idempotency: retrying an existing key returns same order without error
    const firstOrder = fulfilled[0].value;
    const retried = await ordersService.createAndReserve({
      botId: testBotId,
      botUserId: testUserId,
      productId: k02ProductId,
      quantity: 1,
      idempotencyKey: firstOrder.idempotencyKey!,
    });
    expect(retried.id).toBe(firstOrder.id);

    // Cancel 1 order -> releases 1 account back to AVAILABLE
    const cancelRes = await ordersService.cancelOrder(firstOrder.id, adminId);
    expect(cancelRes.releasedAccounts).toBe(1);

    // Expire 1 order -> sweep releases 1 more account back to AVAILABLE
    const secondOrder = fulfilled[1].value;
    await prisma.order.update({
      where: { id: secondOrder.id },
      data: { reservedUntil: new Date(Date.now() - 60_000) },
    });
    const expiredReleased = await ordersService.releaseExpiredReservations();
    expect(expiredReleased).toBeGreaterThanOrEqual(1);

    const midProd = await prisma.product.findUniqueOrThrow({
      where: { id: k02ProductId },
    });
    expect(midProd.availableCount).toBe(2);
    expect(midProd.reservedCount).toBe(3);

    // Confirm 3rd order -> transitions RESERVED -> SOLD + enqueues DELIVER_ORDER outbox
    const thirdOrder = fulfilled[2].value;
    const confirmRes = await ordersService.confirmManualPayment(
      thirdOrder.id,
      adminId,
      'E2E manual confirm',
    );
    expect(confirmRes.order).toMatchObject({ status: OrderStatus.PAID, deliveredAt: null, warrantyExpiresAt: null });
    expect(confirmRes.deliveredCount).toBe(1);

    const outboxJob = await prisma.jobOutbox.findFirstOrThrow({
      where: { botId: testBotId, jobType: 'DELIVER_ORDER' },
    });
    const sendMessage = vi.fn(async () => {
      expect(await prisma.order.findUniqueOrThrow({ where: { id: thirdOrder.id } }))
        .toMatchObject({ status: OrderStatus.PAID, deliveredAt: null });
    });
    const manager = { getOrCreateBot: async () => ({ api: { sendMessage } }) } as unknown as TelegramManagerService;
    const worker = new OutboxWorker(prisma, crypto, manager);
    const restartedWorker = new OutboxWorker(prisma, crypto, manager);
    const activeClaim = await prisma.jobOutbox.update({
      where: { id: outboxJob.id }, data: { status: 'PROCESSING', attempts: 1, nextRunAt: new Date(Date.now() + 60_000) },
    });
    await restartedWorker['processOne'](activeClaim);
    expect(sendMessage).not.toHaveBeenCalled();
    const expiredClaim = await prisma.jobOutbox.update({
      where: { id: outboxJob.id }, data: { nextRunAt: new Date(0) },
    });
    await Promise.all([worker['processOne'](expiredClaim), restartedWorker['processOne'](expiredClaim)]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const delivered = await prisma.order.findUniqueOrThrow({ where: { id: thirdOrder.id } });
    expect(delivered.status).toBe(OrderStatus.DELIVERED);
    expect(delivered.deliveredAt).toBeInstanceOf(Date);
    expect(delivered.warrantyExpiresAt?.getTime()).toBe(delivered.deliveredAt!.getTime() + 48 * 3600_000);
    expect(await prisma.jobOutbox.findUniqueOrThrow({ where: { id: outboxJob.id } }))
      .toMatchObject({ status: 'DONE', attempts: 2 });

    // Immutability guard: editing or deleting SOLD account must fail
    const soldAcc = await prisma.productAccount.findFirstOrThrow({
      where: { orderId: thirdOrder.id, status: AccountStatus.SOLD },
    });
    await expect(
      accountsService.updateCredential(soldAcc.id, 'hacked:pass', adminId),
    ).rejects.toThrow();
    await expect(accountsService.remove(soldAcc.id, adminId)).rejects.toThrow();

    // Warranty 1-1 swap: opens ticket, swaps 1 AVAILABLE -> WARRANTY_REPLACED, old -> DEFECTIVE
    const ticket = await ticketsService.createCustomerTicket({
      botId: testBotId,
      botUserId: testUserId,
      orderId: thirdOrder.id,
      subject: 'Account checkpoint',
      message: 'Khong dang nhap duoc',
    });

    const { items: newNotices } = await ticketsService.listNotifications(adminId, testBotId, true);
    expect(newNotices).toEqual([
      expect.objectContaining({
        ticketId: ticket.id.toString(),
        orderCode: thirdOrder.orderCode,
        customerName: 'E2E',
        kind: 'NEW_REQUEST',
        preview: 'Khong dang nhap duoc',
        unread: true,
      }),
    ]);

    await ticketsService.getById(ticket.id, adminId);
    expect((await ticketsService.listNotifications(adminId, testBotId, true)).items).toEqual([]);
    const { items: readNotices } = await ticketsService.listNotifications(adminId, testBotId, false);
    expect(readNotices).toEqual([{ ...newNotices[0], unread: false }]);

    const followUp = await prisma.ticketMessage.create({
      data: { ticketId: ticket.id, senderType: 'CUSTOMER', content: 'Toi da gui them anh' },
    });
    await prisma.ticket.update({ where: { id: ticket.id }, data: { hasUnreadCustomerMsg: true } });
    expect((await ticketsService.listNotifications(adminId, testBotId, true)).items).toEqual([
      {
        ...newNotices[0],
        kind: 'CUSTOMER_MESSAGE',
        preview: followUp.content,
        sentAt: followUp.createdAt,
      },
    ]);

    const swapRes = await ticketsService.swapWarrantyAccount(
      ticket.id,
      soldAcc.id,
      'Checkpoint tu nguon',
      adminId,
    );
    expect(swapRes.swapped).toBe(true);

    const finalProd = await prisma.product.findUniqueOrThrow({
      where: { id: k02ProductId },
    });
    // Conservation equation: available(1) + reserved(2) + sold(0) + warrantyReplaced(1) + defective(1) = 5
    expect(finalProd.availableCount).toBe(1);
    expect(finalProd.reservedCount).toBe(2);
    expect(finalProd.soldCount).toBe(0);
    expect(finalProd.warrantyReplacedCount).toBe(1);
    expect(finalProd.defectiveCount).toBe(1);
    expect(
      finalProd.availableCount +
        finalProd.reservedCount +
        finalProd.soldCount +
        finalProd.warrantyReplacedCount +
        finalProd.defectiveCount,
    ).toBe(5);
  }, 30_000);

  it('K03: bulk imports 10,000 lines (9,500 unique + 500 dupes + 100 empty) quickly with AES-256-GCM encryption', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 9500; i++) {
      lines.push(`bulkuser_${i}@example.com:SecretPass#${i}`);
    }
    // 500 intra-batch duplicates
    for (let i = 0; i < 500; i++) {
      lines.push(`bulkuser_${i}@example.com:SecretPass#${i}`);
    }
    // 100 empty / whitespace lines
    for (let i = 0; i < 100; i++) {
      lines.push(i % 2 === 0 ? '' : '   ');
    }

    const start = performance.now();
    const res = await accountsService.addBulk(
      k03ProductId,
      { rawText: lines.join('\n'), checkDuplicate: true },
      adminId,
    );
    const elapsedMs = Math.round(performance.now() - start);
    console.log(`[K03] Imported 9,500/10,100 lines in ${elapsedMs}ms`);

    expect(res.added).toBe(9500);
    expect(res.skippedDuplicates).toBe(500);
    expect(res.skippedEmpty).toBe(100);
    expect(elapsedMs).toBeLessThan(8000);

    // Verify trigger counter accuracy across 9,500 rows
    const prod = await prisma.product.findUniqueOrThrow({
      where: { id: k03ProductId },
    });
    expect(prod.availableCount).toBe(9500);

    // Verify encryption at rest
    const sample = await prisma.productAccount.findFirstOrThrow({
      where: { productId: k03ProductId },
    });
    expect(sample.credentialEncrypted.startsWith('v1:')).toBe(true);
    expect(sample.credentialEncrypted).not.toContain('SecretPass#');
    expect(crypto.decrypt(sample.credentialEncrypted)).toContain('SecretPass#');

    // Second batch overlapping 100 DB duplicates + 5 brand new lines
    const secondBatch = [
      ...Array.from({ length: 100 }, (_, i) => `bulkuser_${i}@example.com:SecretPass#${i}`),
      'brandnew_1@example.com:NewPass1',
      'brandnew_2@example.com:NewPass2',
      'brandnew_3@example.com:NewPass3',
      'brandnew_4@example.com:NewPass4',
      'brandnew_5@example.com:NewPass5',
    ].join('\n');

    const res2 = await accountsService.addBulk(
      k03ProductId,
      { rawText: secondBatch, checkDuplicate: true },
      adminId,
    );
    expect(res2.added).toBe(5);
    expect(res2.skippedDuplicates).toBe(100);

    const prodAfter = await prisma.product.findUniqueOrThrow({
      where: { id: k03ProductId },
    });
    expect(prodAfter.availableCount).toBe(9505);
  }, 30_000);
});
