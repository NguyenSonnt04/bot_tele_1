import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { afterAll, expect, it } from 'vitest';
import { AuditService } from '../common/audit/audit.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { OrdersService } from '../modules/orders/orders.service';
import { reviewKey } from '../modules/payments/bank-reconciliation';
import { PaymentsService } from '../modules/payments/payments.service';
import { ReconciliationService } from '../modules/payments/reconciliation.service';
import { SupplierApi } from '../modules/suppliers/supplier-api';

const db = new PrismaService();
const config = new ConfigService();
const crypto = new CryptoService(config);
const orders = new OrdersService(db, crypto, new AuditService(db), config, new SupplierApi(crypto));
const payments = new PaymentsService(db, crypto, orders, config);
const ledger = new ReconciliationService(db);
afterAll(() => db.$disconnect());

async function fixture() {
  const bot = () => db.bot.create({ data: {
    name: 'QA reconciliation', tokenEncrypted: 'unused', webhookSecret: 'unused', isActive: false,
  } });
  const { id: botId } = await bot(), { id: otherBot } = await bot();
  const { id: actor } = await db.adminUser.create({ data: {
    username: randomUUID(), passwordHash: 'disabled', permissions: { create: { botId, role: 'OWNER' } },
  } });
  const secret = randomUUID();
  const channel = (target: bigint, provider: 'BANK' | 'THUEAPIBANK', number = '990' + botId) =>
    db.paymentChannel.create({ data: { botId: target, provider, accountNumber: number, bankBin: '970416',
      bankCode: 'ACB', accountHolder: 'QA', webhookSecretEncrypted: crypto.encrypt(secret) } });
  const bank = await channel(botId, 'BANK');
  const cleanup = async () => {
    await db.auditLog.deleteMany({ where: { actorId: actor } });
    await db.bot.deleteMany({ where: { id: { in: [botId, otherBot] } } });
    await db.adminUser.delete({ where: { id: actor } });
  };
  return { botId, otherBot, actor, channel, bank, cleanup, secret };
}

it('closes a BANK top-up confirmed by another feed on the same account, never an unrelated account', async () => {
  const { botId, actor, bank, channel, otherBot, secret, cleanup } = await fixture();
  const rollback = new Error('discard fixture close');
  try {
    const thue = await channel(botId, 'THUEAPIBANK');
    const wrong = await channel(botId, 'THUEAPIBANK', '995' + botId);
    const foreign = await channel(otherBot, 'THUEAPIBANK');
    const user = await db.botUser.create({ data: { botId, telegramUserId: 124567n } });
    const now = new Date(), content = 'NAP 124567';
    const { id } = await payments.recordBank(botId, actor, bank.id, 'FT-9324', 7500n, content, now);
    const [date, time] = new Date(+now + 7 * 3600000).toISOString().slice(0, 19).split('T');
    await payments.receive('THUEAPIBANK', thue.id, { token: secret }, Buffer.from(JSON.stringify({ transactions: [{
      transactionID: 'FT-9324', type: 'IN', description: content, amount: 7500,
      transactionDate: date.split('-').reverse().join('/') + ' ' + time,
    }] })));
    expect((await db.botUser.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(7500n);
    await db.$transaction(async tx => {
      const stamp = new Date('2025-04-29T04:00:00Z');
      await tx.paymentTransaction.update({ where: { id }, data: { occurredAt: stamp } });
      const preview = () => ledger.within(tx, botId, actor, '2025-04-29');
      for (const ch of [wrong, foreign, thue]) {
        await tx.walletDeposit.update({ where: { transactionId: id }, data: { createdAt: stamp, channelId: ch.id } });
        if (ch !== thue) expect((await preview()).blockers.join()).toContain('nạp ví');
      }
      const report = await preview();
      expect(report).toMatchObject({ bankInVnd: '7500', walletVnd: '7500', heldVnd: '0', blockers: [] });
      expect((await ledger.within(tx, botId, actor, report.date, {
        version: report.version, bankInVnd: '7500', bankOutVnd: '0', requestId: randomUUID(), statementRef: 'QA-01',
      })).closed).toBe(true);
      throw rollback;
    }).catch(error => { if (error !== rollback) throw error; });
  } finally { await cleanup(); }
});

it('filters other bots’ review references from both payment history and audit', async () => {
  const { botId, actor, bank, channel, otherBot, cleanup } = await fixture();
  try {
    const other = await channel(otherBot, 'BANK');
    const receipt = (target: typeof bank, ids?: string[]) => db.paymentTransaction.create({ data: {
      botId: target.botId, provider: 'BANK', providerTxId: randomUUID(), channelId: target.id,
      amountVnd: 10000n, occurredAt: new Date(), transferContent: 'QA', rawPayloadJson: ids ? {
        [reviewKey]: { candidateIds: ids, state: 'PENDING', code: '', reason: 'QA', dayOnly: false, hasBankTime: true },
      } : {},
    } });
    const local = await receipt(bank), foreign = await receipt(other);
    const held = await receipt(bank, [String(foreign.id), String(local.id)]);
    const history = await payments.list(botId, actor, undefined, undefined, false, undefined, { review: true });
    expect(history.transactions).toMatchObject([{ id: held.id, review: {
      candidateIds: [String(local.id)], candidates: [{ id: local.id }],
    } }]);
    await payments.review(botId, held.id, actor, 'DUPLICATE', 'QA bank evidence');
    const audit = await db.auditLog.findFirstOrThrow({ where: { botId, action: 'BANK_TRANSFER_REVIEW' } });
    expect(audit.metadataRedacted).toMatchObject({ candidateIds: [String(local.id)] });
  } finally { await cleanup(); }
});
