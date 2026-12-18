import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../common/audit/audit.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { ProductsService } from '../modules/products/products.service';
import { OutboxWorker } from '../modules/telegram/outbox.worker';
import type { TelegramManagerService } from '../modules/telegram/telegram-manager.service';
import { CommunityController } from '../modules/bots/community.controller';

describe('Product notice FIFO and per-recipient retries', () => {
  const prisma = new PrismaService();
  const crypto = new CryptoService(new ConfigService());
  const products = new ProductsService(prisma, crypto, new AuditService(prisma));
  const sendMessage = vi.fn(async (_chat: number | string, _text: string) => ({ message_id: 1, chat: { id: -1001 } }));
  const manager = { getOrCreateBot: async () => ({
    isInited: () => true, botInfo: { username: 'fake' }, api: { sendMessage },
  }) } as unknown as TelegramManagerService;
  const worker = new OutboxWorker(prisma, crypto, manager);
  const channel = '@queue_test';
  let botId: bigint, adminId: bigint, id: bigint;
  const poll = () => worker['pollProductNotices'](botId);
  const history = async () => (await products.restockOptions(id, adminId)).history;
  const post = (message: string) => products.notifyRestock(id, adminId, { noticeType: 'CUSTOM', message, notifyChannel: true });
  const due = (jobId: bigint) => prisma.jobOutbox.update({ where: { id: jobId }, data: { nextRunAt: new Date(0) } });
  const success = { message_id: 1, chat: { id: -1001 } };

  beforeEach(async () => {
    sendMessage.mockReset();
    adminId = (await prisma.adminUser.findFirstOrThrow({ where: { isSuperAdmin: true, isActive: true } })).id;
    botId = (await prisma.bot.create({ data: {
      name: 'Queue test', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false, channelChat: channel,
      botUsers: { create: [{ telegramUserId: 901 }, { telegramUserId: 902 }] },
    } })).id;
    id = (await prisma.product.create({ data: { botId, name: 'Test product', priceVnd: 1000 } })).id;
  });

  afterEach(async () => {
    if (botId) await prisma.bot.delete({ where: { id: botId } });
    await prisma.$disconnect();
  });

  it('shares the first page across products and sends B while A is still in flight', async () => {
    await prisma.botUser.createMany({ data: Array.from({ length: 16 }, (_, i) => ({ botId, telegramUserId: 2000 + i })) });
    const other = await prisma.product.create({ data: { botId, name: 'Parallel product', priceVnd: 2000 } });
    await products.notifyRestock(id, adminId);
    await post('Later A');
    await products.notifyRestock(other.id, adminId);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    sendMessage.mockImplementation(async (_, text) => {
      if (text.includes('Test product')) await held;
      return success;
    });
    const running = poll();
    try {
      await vi.waitFor(() => {
        expect(sendMessage.mock.calls.some(([, text]) => text.includes('Test product'))).toBe(true);
        expect(sendMessage.mock.calls.some(([, text]) => text.includes(other.name))).toBe(true);
      }, { timeout: 2000 });
    } finally {
      release();
      await running;
    }
    expect(sendMessage).toHaveBeenCalledTimes(15);
    expect((await history())[1]).toMatchObject({ sent: 8, pending: 10 });
    expect((await history())[0]).toMatchObject({ waiting: true, sent: 0 });
    expect((await products.restockOptions(other.id, adminId)).history[0]).toMatchObject({ sent: 7, pending: 11 });
  });

  it('starts a newly queued product on the next poll while a previous poll is still sending', async () => {
    await post('Slow A');
    await post('Later A');
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    sendMessage.mockImplementationOnce(async () => { await held; return success; });
    const running = poll();
    try {
      await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1), { timeout: 2000 });
      const other = await prisma.product.create({ data: { botId, name: 'New product', priceVnd: 2000 } });
      await products.notifyRestock(other.id, adminId);
      await poll();
      expect(sendMessage.mock.calls.filter(([, text]) => text.includes(other.name))).toHaveLength(2);
      expect((await history())[0]).toMatchObject({ waiting: true, sent: 0 });
    } finally {
      release();
      await running;
    }
    await poll();
    expect(sendMessage.mock.calls.at(-1)?.[1]).toContain('Later A');
  });

  it('holds a later channel post across a private retry, while another product can progress', async () => {
    const first = await products.notifyRestock(id, adminId, { notifyRestock: true, notifyChannel: true, quantity: 12 });
    const second = await post('Second batch');
    const other = await prisma.product.create({ data: { botId, name: 'Other product', priceVnd: 2000 } });
    await products.notifyRestock(other.id, adminId, { notifyChannel: true });
    let limited = true;
    sendMessage.mockImplementation(async chat => {
      if (chat === 901 && limited) {
        limited = false;
        throw { error_code: 429, parameters: { retry_after: 20 } };
      }
      return success;
    });
    const start = Date.now();
    await Promise.all([poll(), new OutboxWorker(prisma, crypto, manager)['pollProductNotices'](botId)]);
    expect(sendMessage).toHaveBeenCalledTimes(4);
    expect(sendMessage.mock.calls.some(([, text]) => text.includes(other.name))).toBe(true);
    expect(sendMessage.mock.calls.some(([, text]) => text.includes('Second batch'))).toBe(false);
    const [waiting, active] = await history();
    expect(waiting).toMatchObject({ batchId: second.batchId, waiting: true, pending: 1 });
    expect(active).toMatchObject({ batchId: first.batchId, total: 3, sent: 2, retrying: 1, pending: 1, failed: 0 });
    expect(active.nextRetryAt!.getTime()).toBeGreaterThanOrEqual(start + 21000);
    await poll();
    expect(sendMessage).toHaveBeenCalledTimes(4);
    const retry = await prisma.jobOutbox.findFirstOrThrow({ where: { botId, status: 'PENDING', attempts: 1 } });
    await due(retry.id);
    await poll();
    expect(sendMessage).toHaveBeenCalledTimes(5);
    expect(sendMessage.mock.calls.at(-1)?.[0]).toBe(901);
    expect((await history())[1]).toMatchObject({ sent: 3, pending: 0, reason: null, nextRetryAt: null });
    await poll();
    expect(sendMessage.mock.calls.at(-1)?.[1]).toContain('Second batch');
    expect(sendMessage.mock.calls.filter(([chat]) => chat === 902)).toHaveLength(1);
  });

  it('retries a network failure once, skips a blocked user, then releases the next batch', async () => {
    await products.notifyRestock(id, adminId);
    await post('After failure');
    sendMessage.mockImplementation(async chat => {
      if (chat === 901) throw new Error('private information');
      if (chat === 902) throw { error_code: 403 };
      return success;
    });
    const start = Date.now();
    await poll();
    const retry = await prisma.jobOutbox.findFirstOrThrow({ where: { botId, status: 'PENDING', attempts: 1 } });
    expect(retry.nextRunAt.getTime()).toBeGreaterThanOrEqual(start + 5000);
    expect(retry.lastError).not.toContain('private information');
    expect((await products.restockOptions(id, adminId)).customerCount).toBe(1);
    await due(retry.id);
    await poll();
    expect((await history())[1]).toMatchObject({ failed: 1, skipped: 1, pending: 0, retrying: 0, sent: 0 });
    await poll();
    await poll();
    expect(sendMessage.mock.calls.map(([chat]) => chat).sort()).toEqual([901, 901, 902, channel]);
    expect(sendMessage.mock.calls.at(-1)?.[1]).toContain('After failure');
  });

  it('keeps a channel retry ahead of private messages even with more than a page of waiting jobs', async () => {
    await post('First channel post');
    await prisma.botUser.createMany({ data: Array.from({ length: 16 }, (_, i) => ({ botId, telegramUserId: 1000 + i })) });
    await products.notifyRestock(id, adminId, { noticeType: 'SALE', salePriceVnd: 500 });
    sendMessage.mockRejectedValueOnce({ error_code: 503 });
    await poll();
    const retry = await prisma.jobOutbox.findFirstOrThrow({ where: { botId, attempts: 1, status: 'PENDING' } });
    const other = await prisma.product.create({ data: { botId, name: 'Other', priceVnd: 2000 } });
    await products.notifyRestock(other.id, adminId);
    await poll();
    expect(sendMessage.mock.calls.slice(1)).toHaveLength(15);
    expect(sendMessage.mock.calls.slice(1).every(([, text]) => text.includes(other.name))).toBe(true);
    expect((await history())[0]).toMatchObject({ pending: 18, waiting: true, sent: 0 });
    await due(retry.id);
    await poll();
    expect((await history())[1]).toMatchObject({ sent: 1, failed: 0, retrying: 0 });
    await poll();
    await poll();
    expect((await history())[0]).toMatchObject({ sent: 18, pending: 0, failed: 0 });
    expect(sendMessage.mock.calls.filter(([chat]) => chat === channel)).toHaveLength(2);
  });

  it('blocks later batches during a lease and never sends a third time after an expired final lease', async () => {
    await post('Interrupted');
    await post('Next');
    const job = await prisma.jobOutbox.findFirstOrThrow({ where: { botId }, orderBy: { id: 'asc' } });
    await prisma.jobOutbox.update({ where: { id: job.id }, data: {
      status: 'PROCESSING', attempts: 2, nextRunAt: new Date(Date.now() + 60000),
    } });
    await poll();
    expect(sendMessage).not.toHaveBeenCalled();
    await due(job.id);
    await poll();
    expect((await history())[1].failed).toBe(1);
    await poll();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0][1]).toContain('Next');
  });

  it('keeps a failed channel post terminal and appends an explicit admin repost only once', async () => {
    await post('Original');
    await post('Already queued');
    sendMessage.mockRejectedValueOnce({ error_code: 403 });
    await poll();
    const bad = await prisma.jobOutbox.findFirstOrThrow({ where: { botId, status: 'FAILED' } });
    expect(bad.attempts).toBe(1);
    const controller = new CommunityController(prisma, manager);
    const retry = () => controller.retry(String(botId), String(bad.id), { id: adminId, isSuperAdmin: true });
    const results = await Promise.allSettled([retry(), retry()]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    await poll();
    await poll();
    expect(sendMessage.mock.calls.map(([, text]) => text)).toEqual([
      expect.stringContaining('Original'), expect.stringContaining('Already queued'), expect.stringContaining('Original'),
    ]);
  });
});
