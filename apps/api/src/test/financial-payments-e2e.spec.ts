import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../common/prisma/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { PaymentsService } from '../modules/payments/payments.service';
import { RefundService } from '../modules/payments/refund.service';
import type { DomesticProvider } from '../modules/payments/payment-settings';
import { bankReview, reportsKey } from '../modules/payments/bank-reconciliation';
import { AuditService } from '../common/audit/audit.service';
import { OrdersService } from '../modules/orders/orders.service';
import { SupplierApi } from '../modules/suppliers/supplier-api';
import { UsersService } from '../modules/users/users.service';

describe('Financial audit · domestic receipts and Binance claims', () => {
  const db = new PrismaService();
  const config = new ConfigService();
  const crypto = new CryptoService(config);
  const orders = new OrdersService(db, crypto, new AuditService(db), config, new SupplierApi(crypto));
  const paymentService = () => new PaymentsService(db, crypto, orders, config);
  const payments = paymentService();
  const refunds = new RefundService(db);
  const users = new UsersService(db);
  const secret = randomBytes(32).toString('hex');
  const channels = {} as Record<DomesticProvider, bigint>;
  const telegramUserId = '1144677';
  let botId: bigint, owner: bigint, accountant: bigint, support: bigint, userId: bigint, account: string;
  const memo = 'NAP ' + telegramUserId;
  const reason = 'Xác nhận theo sao kê thử';
  const credit = () => ({ requestId: randomUUID(), amountVnd: '50000', telegramUserId, expectedBalance: '0', reason });
  const record = (reference = 'FT-555') =>
    payments.recordBank(botId, owner, channels.BANK, reference, 50000n, memo, new Date());
  const thue = (extra: Record<string, unknown> = {}, service = payments) =>
    service.receive('THUEAPIBANK', channels.THUEAPIBANK, { token: secret },
      Buffer.from(JSON.stringify({ transactions: [{ transactionID: 'FT-555', type: 'IN', amount: '50000', description: memo, ...extra }] })));
  const balance = async () => (await db.botUser.findUniqueOrThrow({ where: { id: userId } })).pointsBalance;
  const ledger = () => db.$queryRaw<{ delta: bigint; kind: string; txid: bigint }[]>`
    SELECT delta_vnd AS delta, kind, transaction_id AS txid FROM wallet_ledger WHERE bot_id = ${botId} ORDER BY id`;

  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('External networking forbidden')));
    botId = (await db.bot.create({ data: {
      name: 'Financial test ' + randomUUID(), tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
    } })).id;
    owner = (await db.adminUser.findFirstOrThrow({ where: { isSuperAdmin: true, isActive: true } })).id;
    const actor = (role: 'ACCOUNTANT' | 'SUPPORT') => db.adminUser.create({ data: {
      username: randomUUID(), passwordHash: 'disabled', permissions: { create: { botId, role } },
    } });
    accountant = (await actor('ACCOUNTANT')).id;
    support = (await actor('SUPPORT')).id;
    userId = (await db.botUser.create({ data: { botId, telegramUserId: BigInt(telegramUserId) } })).id;
    account = '881034' + botId;
    for (const provider of ['BANK', 'THUEAPIBANK', 'SEPAY', 'PAY2S'] as const) {
      channels[provider] = (await db.paymentChannel.create({ data: {
        botId, provider, bankBin: '970416', bankCode: 'ACB', accountNumber: account, accountHolder: 'TEST',
        webhookSecretEncrypted: crypto.encrypt(secret),
      } })).id;
    }
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    if (!botId) return;
    await db.refund.deleteMany({ where: { transaction: { botId } } });
    await db.auditLog.deleteMany({ where: { botId } });
    await db.jobOutbox.deleteMany({ where: { botId } });
    await db.bot.delete({ where: { id: botId } });
    await db.adminUser.deleteMany({ where: { id: { in: [accountant, support] } } });
  });
  afterAll(() => db.$disconnect());

  it('F01 credits 50,000 once manually and retains webhook evidence from three providers after restart', async () => {
    const { id } = await record();
    const request = credit();
    await expect(payments.creditReceipt(botId, id, support, request)).rejects.toMatchObject({ status: 403 });
    await expect(payments.creditReceipt(botId, id, accountant, { ...request, expectedBalance: '1' }))
      .rejects.toMatchObject({ status: 409 });
    await expect(payments.creditReceipt(botId, id, accountant, { ...request, telegramUserId: '123' }))
      .rejects.toMatchObject({ status: 409 });
    const credited = await payments.creditReceipt(botId, id, accountant, request);
    expect(credited.balance).toBe(50000n);
    await expect(refunds.run(botId, id, owner)).rejects.toMatchObject({ status: 409 });
    const restart = paymentService();
    const transactionDate = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    const row = { gateway: 'ACB', accountNumber: account, transactionDate, content: memo,
      transferType: 'in', transferAmount: 50000, id: String(Date.now()) + botId };
    const raw = Buffer.from(JSON.stringify({ ...row, referenceCode: 'FT-555' }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = 'sha256=' + createHmac('sha256', secret).update(timestamp + '.').update(raw).digest('hex');
    await Promise.all([thue({}, restart), restart.receive('SEPAY', channels.SEPAY, { timestamp, signature }, raw),
      restart.receive('PAY2S', channels.PAY2S, { token: secret },
        Buffer.from(JSON.stringify({ transactions: [{ ...row, referenceNumber: 'FT-555' }] })))]);
    expect(await restart.creditReceipt(botId, id, accountant, request)).toEqual(credited);
    expect(await balance()).toBe(50000n);
    expect(await ledger()).toEqual([{ delta: 50000n, kind: 'MANUAL_DEPOSIT', txid: id }]);
    const rows = await db.paymentTransaction.findMany({ where: { botId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].rawPayloadJson).toHaveProperty(reportsKey, expect.any(Array));
    expect((rows[0].rawPayloadJson as Record<string, unknown>)[reportsKey]).toHaveLength(3);
    await expect(payments.match(botId, id, owner, 'NT555', reason)).rejects.toMatchObject({ status: 409 });
  });

  it('F01 serializes 100 concurrent webhooks and blocks manual recharge afterwards', async () => {
    await Promise.all(Array.from({ length: 100 }, () => thue()));
    const row = await db.paymentTransaction.findFirstOrThrow({ where: { botId } });
    await expect(payments.creditReceipt(botId, row.id, accountant, { ...credit(), expectedBalance: '50000' }))
      .rejects.toMatchObject({ status: 409 });
    expect(await db.paymentTransaction.count({ where: { botId } })).toBe(1);
    expect(await db.walletDeposit.count({ where: { transactionId: row.id } })).toBe(1);
    expect(await ledger()).toEqual([{ delta: 50000n, kind: 'BANK_DEPOSIT', txid: row.id }]);
    expect(await balance()).toBe(50000n);
  }, 30000);

  it('F01 serializes ACB history polling and webhook ingestion of the same movement', async () => {
    vi.stubEnv('THUEAPIBANK_CHANNEL_ID', String(channels.THUEAPIBANK));
    vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'fixture-only-poll-token');
    const transactionDate = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10).split('-').reverse().join('/');
    const history = vi.fn(async () => Response.json({ status: 'success', transactions: [
      { type: 'IN', transactionID: 'FT-555', amount: 50000, description: memo, transactionDate },
    ] }));
    vi.stubGlobal('fetch', history);
    await Promise.all([payments.pollThueApiBankAcb(), thue({ transactionDate })]);
    expect(history).toHaveBeenCalledOnce();
    expect(await db.paymentTransaction.count({ where: { botId } })).toBe(1);
    expect(await balance()).toBe(50000n);
    expect(await ledger()).toHaveLength(1);
  });

  it('F01 holds an imported unlinked NAP receipt before any manual order match', async () => {
    await users.update(userId, { kind: 'ADJUSTMENT', evidence: 'CASE-OLD', requestId: randomUUID(),
      reason, pointsBalance: 50000, expectedBalance: 0 }, accountant);
    const row = await db.paymentTransaction.create({ data: { botId, channelId: channels.BANK, provider: 'BANK',
      providerTxId: '970416:' + account + ':FT-555', occurredAt: new Date(), amountVnd: 50000n,
      transferContent: memo, rawPayloadJson: {} } });
    await expect(payments.match(botId, row.id, accountant, 'QA1234', reason)).rejects.toMatchObject({ status: 409 });
    const held = await db.paymentTransaction.findUniqueOrThrow({ where: { id: row.id } });
    expect(bankReview(held.rawPayloadJson)).toMatchObject({ unlinkedCredit: true, state: 'PENDING' });
    expect(await balance()).toBe(50000n);
  });

  it('F01 prevents an adjustment on a known receipt and holds a later webhook for an unlinked adjustment', async () => {
    const adjustment = { kind: 'ADJUSTMENT' as const, evidence: 'CASE-TEST', requestId: randomUUID(),
      reason, pointsBalance: 50000, expectedBalance: 0 };
    await users.update(userId, adjustment, accountant);
    await thue();
    const row = await db.paymentTransaction.findFirstOrThrow({ where: { botId } });
    expect(bankReview(row.rawPayloadJson)).toMatchObject({ unlinkedCredit: true, state: 'PENDING' });
    await expect(payments.review(botId, row.id, accountant, 'INDEPENDENT', reason)).rejects.toMatchObject({ status: 403 });
    await expect(refunds.run(botId, row.id, owner)).rejects.toMatchObject({ status: 409 });
    await expect(users.update(userId, { ...adjustment, requestId: randomUUID(), evidence: 'CASE-OTHER',
      expectedBalance: 50000, pointsBalance: 100000 }, accountant)).rejects.toMatchObject({ status: 409 });
    expect(await balance()).toBe(50000n);
    expect(await ledger()).toHaveLength(1);
  });

  it('F01 serializes a racing bank deposit and generic correction at the shared wallet row', async () => {
    const results = await Promise.allSettled([
      users.update(userId, { kind: 'ADJUSTMENT', evidence: 'FT-555', requestId: randomUUID(),
        reason, pointsBalance: 50000, expectedBalance: 0 }, accountant),
      thue(),
    ]);
    expect(results[1].status).toBe('fulfilled');
    expect(await balance()).toBe(50000n);
    expect(await ledger()).toHaveLength(1);
    const row = await db.paymentTransaction.findFirstOrThrow({ where: { botId } });
    if (results[0].status === 'fulfilled') expect(bankReview(row.rawPayloadJson)?.unlinkedCredit).toBe(true);
    else expect(row.matchStatus).toBe('MATCHED');
  });

  it('F01 locks one receipt across two administrators and forbids request reuse on a separate receipt', async () => {
    const { id } = await record();
    const form = credit();
    const results = await Promise.allSettled([owner, accountant].map(actor => payments.creditReceipt(botId, id, actor, form)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const other = await record('FT-556');
    await expect(payments.creditReceipt(botId, other.id, owner, { ...form, expectedBalance: '50000' }))
      .rejects.toMatchObject({ status: 409 });
    expect(await balance()).toBe(50000n);
    await payments.creditReceipt(botId, other.id, owner, { ...credit(), expectedBalance: '50000' });
    expect(await balance()).toBe(100000n);
    expect(await ledger()).toHaveLength(2);
  });

  it('F01 commits either a refund request or a wallet deposit, including delayed confirmation', async () => {
    const { id } = await record();
    const results = await Promise.allSettled([
      refunds.run(botId, id, owner, { orderId: null, requestId: randomUUID(), reason, amountVnd: '50000' }),
      payments.creditReceipt(botId, id, accountant, credit()),
    ]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    await thue();
    const count = await db.refund.count({ where: { transactionId: id } });
    expect(count + (await ledger()).length).toBe(1);
    expect(await balance()).toBe(count ? 0n : 50000n);
  });

  it('F04 holds undocumented recipient data, rejects Pay2S subAccount substitution and preserves stale evidence', async () => {
    await thue({ accountNumber: 'OTHER', bankCode: 'OTHER' });
    const row = await db.paymentTransaction.findFirstOrThrow({ where: { botId } });
    expect(bankReview(row.rawPayloadJson)).toMatchObject({ state: 'PENDING', sourceMismatch: true });
    await thue();
    await expect(payments.creditReceipt(botId, row.id, accountant, credit())).rejects.toMatchObject({ status: 409 });
    await expect(refunds.run(botId, row.id, owner)).rejects.toMatchObject({ status: 409 });
    await expect(payments.receive('PAY2S', channels.PAY2S, { token: secret },
      Buffer.from(JSON.stringify({ transactions: [{ id: '999', transferType: 'IN', transferAmount: 50000,
        content: memo, transactionDate: '2026-01-01 01:02:03', accountNumber: '0000', subAccount: account, gateway: 'ACB' }] }))))
      .rejects.toMatchObject({ status: 400 });
    await thue({ transactionID: 'FT-OLD', transactionDate: '01/01/2020 00:01:02' });
    expect(await db.auditLog.count({ where: { botId, action: 'BANK_REPORT_HELD' } })).toBe(2);
    expect(await balance()).toBe(0n);
  });

  it('F04 quarantines an open BANK receipt when a subsequent report contradicts its destination', async () => {
    const { id } = await record();
    await thue({ accountNumber: 'OTHER' });
    await thue();
    const row = await db.paymentTransaction.findUniqueOrThrow({ where: { id } });
    expect(bankReview(row.rawPayloadJson)).toMatchObject({ state: 'PENDING', sourceMismatch: true });
    await expect(payments.creditReceipt(botId, id, accountant, credit())).rejects.toMatchObject({ status: 409 });
    await expect(refunds.run(botId, id, owner)).rejects.toMatchObject({ status: 409 });
    expect(await balance()).toBe(0n);
  });

  it('keeps new receipts reviewable while automatic credit is paused and QR settings remain independent', async () => {
    await payments.saveSettings(botId, owner, { autoCreditPaused: true, vietQrEnabled: true });
    await thue();
    expect(await balance()).toBe(0n);
    const row = await db.paymentTransaction.findFirstOrThrow({ where: { botId } });
    expect(row.matchStatus).toBe('UNMATCHED');
    await payments.saveSettings(botId, owner, { autoCreditPaused: false, vietQrEnabled: false });
    await thue();
    expect(await balance()).toBe(0n);
    await payments.creditReceipt(botId, row.id, owner, credit());
    await thue({ transactionID: 'FT-556' });
    expect(await balance()).toBe(100000n);
  });

  it('F03 blocks two customers claiming a single TxID until two accountants verify the same independent evidence', async () => {
    const other = await db.botUser.create({ data: { botId, telegramUserId: 1144678n } });
    const reference = randomBytes(32).toString('hex');
    const walletAddress = '0x' + randomBytes(20).toString('hex');
    const proof = 'TEST-PROOF-' + randomUUID();
    const create = (botUserId: bigint, usdtAmount: string) => db.walletDeposit.create({ data: {
      botUserId, reference, amountVnd: 50000n, expiresAt: new Date(Date.now() + 60000),
      binanceJson: { method: 'ETH', walletAddress, usdtAmount, usdtRateVnd: 25000 },
    } });
    const a = await create(userId, '2.00');
    const b = await create(other.id, '2.0000');
    vi.stubEnv('BINANCE_API_KEY_' + botId, 'fixture-only');
    vi.stubEnv('BINANCE_API_SECRET_' + botId, 'fixture-only');
    const insertTime = Date.now();
    vi.stubGlobal('fetch', async () => Response.json([{ amount: '2.000000', address: walletAddress, coin: 'USDT',
      network: 'ETH', txId: '0x' + reference, status: 1, travelRuleStatus: 0, insertTime, id: randomUUID() }]));
    const confirm = (row: typeof a, actor: bigint, evidence?: string, reviewed?: string) =>
      payments.confirmBinanceDeposit(botId, actor, row.id, row.id === a.id ? telegramUserId : String(other.telegramUserId),
        reference, evidence, reviewed);
    for (const candidate of [a, b]) {
      await expect(confirm(candidate, owner, proof)).rejects.toMatchObject({ response: { code: 'BINANCE_AMBIGUOUS_RECEIPT' } });
    }
    await expect(confirm(a, owner, reference, String(a.id))).rejects.toMatchObject({ status: 409 });
    for (const actor of [owner, owner]) {
      await expect(confirm(a, actor, proof, String(a.id))).rejects.toMatchObject({ response: { code: 'BINANCE_SECOND_REVIEW' } });
    }
    expect(await ledger()).toHaveLength(0);
    expect(await balance()).toBe(0n);
    await confirm(a, accountant, proof, String(a.id));
    await expect(confirm(b, owner, proof, String(b.id))).rejects.toMatchObject({ status: 409 });
    expect(await ledger()).toHaveLength(1);
    expect(await balance()).toBe(50000n);
    expect((await db.botUser.findUniqueOrThrow({ where: { id: other.id } })).pointsBalance).toBe(0n);
  });
});
