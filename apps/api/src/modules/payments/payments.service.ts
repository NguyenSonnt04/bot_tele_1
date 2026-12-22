import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PaymentProvider, PaymentTransaction, Prisma, TransactionMatchStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { formatVnd } from '@bot/shared';
import { CryptoService } from '../../common/crypto/crypto.service';
import { accountingRoles, assertBotAccess, hasBotAccess } from '../../common/guards/bot-access';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { queueShopNotice } from '../telegram/shop-notices';
import { queuePaymentMessageCleanup } from '../telegram/payment-message';
import { normalizeBankRef, transactionBankRefs } from './bank-reference';
import { historyStart, openReceiptStatuses, pruneHistoryBatch } from './payment-history';
import {
  bankReview, BankReview, evidenceKey, lockBankAccount, pendingTopupKey, relatedBankTransfers,
  reportsKey, reviewKey, storedRefs, suspectTransfers, transferCodes,
} from './bank-reconciliation';
import { findMomoTarget } from './momo-amount';
import { validateRoutes } from './binance-routes';
import { binanceCredentials, binanceReference, checkBinancePermissions, BinanceCredentials, claimBinanceReceipt, verifyBinanceReference } from './binance-history';
import { acbBankBin, BinanceCheckoutSnapshot, domesticChannelWhere, domesticProviders, DomesticProvider, invoiceDefault, paymentSettings, PaymentSettings, thueApiBankAcbPolling, thueApiBankEnvSecret } from './payment-settings';

const channelSelect = {
  provider: true,
  id: true, bankBin: true, bankCode: true, accountNumber: true, accountHolder: true, memoPrefix: true, isActive: true,
} satisfies Prisma.PaymentChannelSelect;

type ChannelInput = {
  bankBin: string; bankCode: string; accountNumber: string; accountHolder: string; memoPrefix: string;
  provider?: DomesticProvider; webhookSecret?: string;
};

type IncomingTransfer = {
  id: bigint; botId: bigint; channelId: bigint | null; providerTxId: string; amountVnd: bigint;
  channel?: { botId: bigint; bankBin: string; accountNumber: string } | null;
};
type TransferData = {
  providerTxId: string; amountVnd: bigint; occurredAt: Date; content: string; code: string;
  dayOnly?: boolean;
  hasBankTime?: boolean;
  direction: 'IN' | 'OUT'; rawPayloadJson: Prisma.InputJsonObject;
};
type BankChannel = { id: bigint; botId: bigint; provider: PaymentProvider; bankBin: string; accountNumber: string };

const dayMs = 24 * 60 * 60 * 1000;

function exactTopupMemo(content: string) {
  return /^NAP\s*([1-9]\d{0,15})$/i.exec(content.trim())?.[1];
}

function validBankTime(occurredAt: Date, localTimestamp: string) {
  // Date otherwise rolls invalid calendar dates into the next month.
  return Number.isFinite(occurredAt.getTime())
    && new Date(occurredAt.getTime() + 7 * 3600_000).toISOString().slice(0, 19) === localTimestamp;
}

function verifySignature(secret: string, timestamp: string | undefined, signature: string | undefined, rawBody: Buffer | undefined): asserts rawBody is Buffer {
  if (!rawBody || !timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300
    || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
    throw new UnauthorizedException('Chữ ký SePay không hợp lệ.');
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) {
    throw new UnauthorizedException('Chữ ký SePay không hợp lệ.');
  }
}

// Inspect the whole batch before applying the first row. Otherwise an
// ambiguous receipt could release goods before the contradictory row is read.
function conflictedIds(rows: TransferData[]) {
  const first = new Map<string, TransferData>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    const key = row.providerTxId.toUpperCase();
    const other = first.get(key);
    if (!other) first.set(key, row);
    else if (row.direction !== other.direction || row.amountVnd !== other.amountVnd
      || row.content !== other.content || row.code !== other.code) conflicts.add(key);
  }
  return conflicts;
}

function readTransfer(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new BadRequestException('Thiếu giao dịch SePay.');
  const data = payload as Record<string, unknown>;
  const { id, gateway, accountNumber, transactionDate, transferAmount, transferType, content, code, subAccount } = data;
  const providerTxId = typeof id === 'number' && Number.isSafeInteger(id) ? String(id) : id;
  if (typeof providerTxId !== 'string' || !/^[1-9]\d{0,29}$/.test(providerTxId)
    || typeof gateway !== 'string' || typeof accountNumber !== 'string'
    || (subAccount != null && typeof subAccount !== 'string')
    || typeof transferAmount !== 'number' || !Number.isSafeInteger(transferAmount) || transferAmount <= 0
    || typeof content !== 'string' || content.length > 4096
    || typeof transactionDate !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(transactionDate)
    || (transferType !== 'in' && transferType !== 'out')) {
    throw new BadRequestException('Dữ liệu giao dịch không hợp lệ.');
  }
  const timestamp = transactionDate.replace(' ', 'T');
  const occurredAt = new Date(timestamp + '+07:00');
  if (!validBankTime(occurredAt, timestamp)) throw new BadRequestException('Ngày giao dịch ngân hàng không hợp lệ.');
  return {
    providerTxId, gateway, accountNumber: (subAccount?.trim() || accountNumber).trim().toUpperCase(),
    amountVnd: BigInt(transferAmount), occurredAt, content, code: typeof code === 'string' ? code.trim().toUpperCase() : '',
    direction: transferType === 'in' ? 'IN' as const : 'OUT' as const,
    rawPayloadJson: data as Prisma.InputJsonObject,
  };
}

function batch(payload: unknown) {
  const rows = (payload as { transactions?: unknown } | null)?.transactions;
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) {
    throw new BadRequestException('Danh sách giao dịch không hợp lệ.');
  }
  return rows as unknown[];
}

function readThueTransfer(data: Record<string, unknown>, scope: string, fromHistory = false): TransferData {
  const { type, transactionID, amount, description, transactionDate } = data;
  const ref = normalizeBankRef(transactionID);
  const vnd = typeof amount === 'number' && Number.isSafeInteger(amount) ? String(amount) : amount;
  const date = typeof transactionDate === 'string'
    ? /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}:\d{2}:\d{2}))?$/.exec(transactionDate) : null;
  const historyDate = fromHistory && typeof transactionDate === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(transactionDate)
    ? transactionDate.replace(' ', 'T') : undefined;
  const dayOnly = Boolean(date && !date[4]);
  const timestamp = date ? `${date[3]}-${date[2]}-${date[1]}T${date[4] ?? '00:00:00'}` : historyDate;
  const occurredAt = timestamp ? new Date(timestamp + '+07:00') : new Date();
  if (!ref
    || typeof vnd !== 'string' || !/^[1-9]\d{0,15}$/.test(vnd)
    || typeof description !== 'string' || description.length > 4096 || (type !== 'IN' && type !== 'OUT')
    || ((fromHistory || transactionDate != null) && !timestamp) || (timestamp && !validBankTime(occurredAt, timestamp))) {
    throw new BadRequestException('Giao dịch ThueApiBank không hợp lệ.');
  }
  return {
    providerTxId: scope + ':' + ref, amountVnd: BigInt(vnd), occurredAt, dayOnly,
    hasBankTime: Boolean(timestamp && !dayOnly), content: description, code: '', direction: type,
    rawPayloadJson: data as Prisma.InputJsonObject,
  };
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private acbRetryAt = 0;
  private acbAlertAt = 0;

  private async alertAcbSyncIssue(botId: bigint, text: string) {
    if (Date.now() < this.acbAlertAt) return;
    this.acbAlertAt = Date.now() + 15 * 60_000;
    await queueShopNotice(this.prisma, botId, 'orders', text).catch(() => undefined);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly orders: OrdersService,
    private readonly config: ConfigService,
  ) {}

  async settings(botId: bigint, actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId, accountingRoles);
    const bot = await this.prisma.bot.findUniqueOrThrow({
      where: { id: botId },
      select: { paymentSettingsJson: true, paymentChannels: {
        where: { ...domesticChannelWhere(), isActive: true },
        take: 1, orderBy: { id: 'desc' }, select: channelSelect,
      } },
    });
    return {
      settings: paymentSettings(bot.paymentSettingsJson, invoiceDefault(this.config.get<string>('ORDER_RESERVE_MINUTES'))),
      channel: bot.paymentChannels[0] ?? null,
      binanceApiReady: Boolean(binanceCredentials(botId, bot.paymentSettingsJson, this.crypto)),
      binanceCanConfigure: await hasBotAccess(this.prisma, actorId, botId, ['OWNER']),
    };
  }

  async pendingBinanceDeposits(botId: bigint, actorId: bigint, before?: bigint) {
    await assertBotAccess(this.prisma, actorId, botId, accountingRoles);
    const rows = await this.prisma.walletDeposit.findMany({
      where: { user: { botId }, channelId: null, reference: { not: null }, transactionId: null,
        ...(before ? { id: { lt: before } } : {}) },
      select: { id: true, amountVnd: true, createdAt: true, expiresAt: true, reference: true, binanceJson: true,
        user: { select: { telegramUserId: true, username: true } } },
      orderBy: { id: 'desc' }, take: 11,
    });
    return { items: rows.slice(0, 10), hasMore: rows.length > 10 };
  }

  async confirmBinanceDeposit(botId: bigint, actorId: bigint, id: bigint, telegramUserId: string, input: string) {
    await assertBotAccess(this.prisma, actorId, botId, accountingRoles);
    const where = { id, channelId: null, transactionId: null, user: { botId, telegramUserId: BigInt(telegramUserId) } };
    const row = await this.prisma.walletDeposit.findFirst({ where });
    const invoice = row?.binanceJson as BinanceCheckoutSnapshot | undefined;
    if (!row?.expiresAt || !invoice?.method || !row.reference || row.reference !== input) {
      throw new ConflictException('Kiểm tra lại ID Telegram, mã giao dịch và trạng thái nạp ví.');
    }
    const reference = binanceReference(invoice.method, input);
    const bot = await this.prisma.bot.findUniqueOrThrow({ where: { id: botId }, select: { paymentSettingsJson: true } });
    const proof = await verifyBinanceReference({
      botId, createdAt: row.createdAt, reservedUntil: row.expiresAt, productSnapshotJson: { checkout: { binance: invoice } },
    }, reference, binanceCredentials(botId, bot.paymentSettingsJson, this.crypto));
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      const receipt = await claimBinanceReceipt(tx, botId, row.amountVnd, 'NAP #' + id, invoice, reference, proof);
      const claimed = await tx.walletDeposit.updateMany({
        where: { ...where, botUserId: row.botUserId, amountVnd: row.amountVnd, createdAt: row.createdAt,
          expiresAt: row.expiresAt, binanceJson: { equals: invoice }, reference },
        data: { transactionId: receipt.id },
      });
      if (!claimed.count) throw new ConflictException('Yêu cầu đã thay đổi hoặc đã được cộng ví. Vui lòng tải lại.');
      await this.creditWallet(tx, botId, row.botUserId, row.amountVnd);
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BINANCE_DEPOSIT_CONFIRM', targetType: 'wallet_deposits', targetId: String(id),
        metadataRedacted: { providerTxId: receipt.providerTxId, telegramUserId, amountVnd: String(row.amountVnd) },
      } });
      return { id, amountVnd: row.amountVnd };
    });
  }

  async configureBinance(botId: bigint, actorId: bigint, input: Partial<BinanceCredentials>) {
    await assertBotAccess(this.prisma, actorId, botId, ['OWNER']);
    const { key, secret } = input;
    if ((key === undefined) !== (secret === undefined)) throw new BadRequestException('Cần nhập cả API Key và Secret Key.');
    const bot = await this.prisma.bot.findUnique({ where: { id: botId }, select: { paymentSettingsJson: true } });
    if (!bot) throw new NotFoundException('Không tìm thấy bot.');
    const pair = key && secret ? { key, secret } : binanceCredentials(botId, bot.paymentSettingsJson, this.crypto);
    if (!pair) throw new BadRequestException('Bot chưa có cặp khóa Binance.');
    await checkBinancePermissions(pair);
    if (key && secret) {
      const encrypted = this.crypto.encrypt(JSON.stringify({ owner: String(botId), key, secret }));
      await this.prisma.$transaction(async tx => {
        await assertBotAccess(tx, actorId, botId, ['OWNER']);
        const [row] = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`
          SELECT payment_settings_json AS settings FROM bots WHERE id = ${botId} FOR NO KEY UPDATE
        `;
        if (!row) throw new NotFoundException('Không tìm thấy bot.');
        await tx.bot.update({ where: { id: botId }, data: {
          paymentSettingsJson: { ...(row.settings as Prisma.JsonObject), binanceCredentialsEncrypted: encrypted, binanceVerify: true },
        } });
        await tx.auditLog.create({ data: {
          actorId, botId, action: 'BINANCE_CREDENTIALS_UPDATE', targetType: 'bots', targetId: String(botId),
          metadataRedacted: { readOnly: true },
        } });
      });
    }
    return { binanceApiReady: true };
  }

  async saveSettings(botId: bigint, actorId: bigint, patch: Partial<PaymentSettings>) {
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      const [row] = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`
        SELECT payment_settings_json AS settings FROM bots WHERE id = ${botId} FOR NO KEY UPDATE
      `;
      if (!row) throw new NotFoundException('Không tìm thấy bot.');
      const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
      if (patch.binanceRoutes !== undefined) changes.binanceRoutes = validateRoutes(patch.binanceRoutes);
      for (const field of ['transferNote', 'binancePayId', 'binanceAccountName', 'binanceWalletAddress', 'binanceNetwork']) {
        if (typeof changes[field] === 'string') changes[field] = changes[field].trim();
      }
      const saved: Prisma.JsonObject = { ...(row.settings as Prisma.JsonObject), ...changes, binanceVerify: true };
      if (patch.binanceEnabled || patch.binanceRoutes || patch.usdtRateVnd !== undefined) {
        const config = paymentSettings(saved, 10);
        if (saved.binanceEnabled && (!config.usdtRateVnd || !config.binanceRoutes.some(r => r.enabled))) {
          throw new BadRequestException('Nhập tỷ giá và bật ít nhất một phương thức nhận USDT.');
        }
        if (config.binanceEnabled && !binanceCredentials(botId, saved, this.crypto)) {
          throw new BadRequestException('Hãy kết nối Binance API bằng khóa chỉ đọc trước khi bật thanh toán USDT.');
        }
      }
      await tx.bot.update({ where: { id: botId }, data: { paymentSettingsJson: saved } });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'PAYMENT_SETTINGS_UPDATE', targetType: 'bots', targetId: String(botId),
        metadataRedacted: { fields: Object.keys(changes) },
      } });
      return paymentSettings(saved, invoiceDefault(this.config.get<string>('ORDER_RESERVE_MINUTES')));
    });
  }

  async list(botId: bigint, actorId: bigint, before?: bigint, provider?: DomesticProvider, channelsOnly = false,
    channelId?: bigint, filters: { direction?: 'IN' | 'OUT'; search?: string; limit?: number; review?: boolean } = {}) {
    await assertBotAccess(this.prisma, actorId, botId, accountingRoles);
    const limit = Math.min(filters.limit ?? 10, 10);
    const selectedProvider = provider ?? (filters.review ? { in: [...domesticProviders] } : 'SEPAY');
    const where: Prisma.PaymentTransactionWhereInput = {
      botId, provider: selectedProvider, channelId, direction: filters.direction,
      ...(filters.review ? { rawPayloadJson: { path: [reviewKey, 'state'], equals: 'PENDING' } }
        : { AND: [{ OR: [
          { occurredAt: { gte: historyStart() } },
          { direction: 'IN', matchStatus: { in: [...openReceiptStatuses] } },
        ] }] }),
    };
    if (filters.search) {
      const contains = filters.search.replace(/[\\%_]/g, '\\$&');
      const text = { contains, mode: 'insensitive' as const };
      where.OR = [
        { transferContent: text }, { providerTxId: text }, { allocations: { some: { order: { orderCode: text } } } },
      ];
    }
    const [channels, rows, total] = await Promise.all([
      this.prisma.paymentChannel.findMany({
        where: { botId, provider: selectedProvider, id: channelId }, select: channelSelect, orderBy: { id: 'desc' },
      }),
      channelsOnly ? [] : this.prisma.paymentTransaction.findMany({
        where: { ...where, ...(before ? { id: { lt: before } } : {}) },
        orderBy: { id: 'desc' }, take: limit + 1,
        select: {
          id: true, providerTxId: true, direction: true, amountVnd: true, transferContent: true,
          occurredAt: true, matchStatus: true, provider: true, channelId: true, rawPayloadJson: true,
          refunds: { where: { status: { not: 'REJECTED' } }, select: { id: true }, take: 1 },
          walletDeposit: { select: { user: { select: { telegramUserId: true } } } },
          allocations: { select: { allocatedVnd: true, order: { select: { id: true, orderCode: true } } } },
        },
      }),
      !channelsOnly && (channelId || filters.review) ? this.prisma.paymentTransaction.count({ where }) : undefined,
    ]);
    if (channelId !== undefined && !channels.length) throw new NotFoundException('Không tìm thấy tài khoản nhận tiền.');
    const page = rows.slice(0, limit);
    const ids = page.flatMap(row => bankReview(row.rawPayloadJson)?.candidateIds ?? []);
    const candidates = ids.length ? await this.prisma.paymentTransaction.findMany({
      where: { botId, id: { in: ids.map(BigInt) } },
      select: { id: true, provider: true, providerTxId: true, amountVnd: true, occurredAt: true,
        transferContent: true, matchStatus: true, rawPayloadJson: true },
    }) : [];
    const transactions = page.map(({ rawPayloadJson, refunds, ...row }) => {
      const refundBlocked = refunds.length > 0;
      const review = bankReview(rawPayloadJson);
      const references = storedRefs({ ...row, rawPayloadJson });
      if (review?.state !== 'PENDING') return { ...row, references, refundBlocked, rejectedDuplicate: review?.state === 'DUPLICATE' };
      return { ...row, references, refundBlocked, matchStatus: 'REVIEW', review: {
        candidateIds: review.candidateIds, reason: review.reason,
        candidates: candidates.filter(candidate => review.candidateIds.includes(String(candidate.id)))
          .map(({ rawPayloadJson, ...candidate }) => ({
            ...candidate, references: storedRefs({ ...candidate, rawPayloadJson }),
            matchStatus: bankReview(rawPayloadJson)?.state === 'PENDING' ? 'REVIEW' : candidate.matchStatus,
          })),
      } };
    });
    return { channels, transactions, next: rows.length > limit ? rows[limit - 1].id : null, total };
  }

  @Cron('0 0 0 * * *', { timeZone: 'Asia/Ho_Chi_Minh', waitForCompletion: true })
  async pruneBankHistory() {
    const cutoff = historyStart();
    let after = 0n;
    for (;;) {
      const last = await this.prisma.$transaction(tx => pruneHistoryBatch(tx, cutoff, after), {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      });
      if (last === null) return;
      after = last;
    }
  }

  async createChannel(botId: bigint, actorId: bigint, input: ChannelInput) {
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      await tx.$queryRaw`SELECT id FROM bots WHERE id = ${botId} FOR NO KEY UPDATE`;
      const { webhookSecret, provider = 'SEPAY', ...bank } = input;
      if (provider !== 'BANK' && provider !== 'THUEAPIBANK' && !webhookSecret) {
        throw new BadRequestException('Cần khóa xác thực webhook.');
      }
      const accountNumber = bank.accountNumber.toUpperCase();
      const lock = 'channel:' + bank.bankBin + ':' + accountNumber;
      await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const existing = await tx.paymentChannel.findFirst({
        where: {
          bankBin: bank.bankBin,
          accountNumber,
          OR: [{ botId: { not: botId } }, { provider }],
        },
        select: { id: true, botId: true },
      });
      if (existing) throw new ConflictException(existing.botId === botId
        ? 'Tài khoản đã có trong danh sách. Hãy bật lại hoặc đổi secret của cấu hình hiện có.'
        : 'Tài khoản nhận tiền này đã được gắn với bot khác.');
      const channel = await tx.paymentChannel.create({
        data: { ...bank, accountNumber, botId, provider,
          webhookSecretEncrypted: provider !== 'BANK' && webhookSecret ? this.crypto.encrypt(webhookSecret) : null },
        select: channelSelect,
      });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'PAYMENT_CHANNEL_CREATE', targetType: 'payment_channels', targetId: String(channel.id),
      } });
      return channel;
    });
  }

  async updateChannel(botId: bigint, channelId: bigint, actorId: bigint, input: { isActive?: boolean; webhookSecret?: string; accountHolder?: string }) {
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      await tx.$queryRaw`SELECT id FROM bots WHERE id = ${botId} FOR NO KEY UPDATE`;
      const channel = await tx.paymentChannel.findFirst({ where: { id: channelId, botId, provider: { in: [...domesticProviders] } } });
      if (!channel) throw new NotFoundException('Không tìm thấy tài khoản nhận tiền.');
      const envSecret = channel.provider === 'THUEAPIBANK' ? thueApiBankEnvSecret(channel.id) : undefined;
      const usesAcbPolling = channel.provider === 'THUEAPIBANK' && channel.bankBin === acbBankBin
        && thueApiBankAcbPolling()?.id === channel.id;
      if (channel.provider !== 'BANK' && input.isActive && !input.webhookSecret && !channel.webhookSecretEncrypted && !envSecret && !usesAcbPolling) {
        throw new BadRequestException('Cần cấu hình khóa webhook hoặc token API ACB trước khi mở bán.');
      }
      if (input.isActive) await tx.paymentChannel.updateMany({
        where: { botId, provider: { in: [...domesticProviders] }, isActive: true, id: { not: channelId } }, data: { isActive: false },
      });
      const updated = await tx.paymentChannel.update({
        where: { id: channelId },
        data: {
          isActive: input.isActive, accountHolder: input.accountHolder?.trim(),
          ...(channel.provider !== 'BANK' && input.webhookSecret ? { webhookSecretEncrypted: this.crypto.encrypt(input.webhookSecret) } : {}),
        },
        select: channelSelect,
      });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'PAYMENT_CHANNEL_UPDATE', targetType: 'payment_channels', targetId: String(channelId),
        metadataRedacted: { isActive: updated.isActive, secretRotated: Boolean(input.webhookSecret) },
      } });
      return updated;
    });
  }

  private nextIdleSync = 0;

  private async fetchAcbHistory(token: string) {
    const response = await fetch('https://thueapibank.vn/historyapiacbv2/' + token, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 429) this.acbRetryAt = Date.now() + 120_000;
    if (!response.ok) return { error: response.status } as const;
    const payload = await response.json();
    if (payload?.status !== 'success' || !Array.isArray(payload.transactions)) return { error: 'invalid' } as const;
    return { transactions: payload.transactions } as const;
  }

  async checkConnection(botId: bigint, channelId: bigint, actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId, accountingRoles);
    const channel = await this.prisma.paymentChannel.findFirst({
      where: { id: channelId, botId, provider: { in: ['THUEAPIBANK', 'SEPAY', 'PAY2S'] } },
      select: { provider: true, bankBin: true, webhookSecretEncrypted: true },
    });
    if (!channel) throw new NotFoundException('Không tìm thấy tài khoản kết nối tự động.');
    const polling = thueApiBankAcbPolling();
    if (channel.provider === 'THUEAPIBANK' && channel.bankBin === acbBankBin && polling?.id === channelId) {
      const limited = { status: 'error', message: 'ThueApiBank đang giới hạn yêu cầu. Vui lòng thử lại sau 2 phút.' };
      if (Date.now() < this.acbRetryAt) return limited;
      try {
        // Probe the read endpoint only. Never import transfers or send alerts from a check.
        const result = await this.fetchAcbHistory(polling.token);
        if (result.error === 429) return limited;
        if (result.error) return {
          status: 'error', message: result.error === 'invalid'
            ? 'ThueApiBank không trả về lịch sử giao dịch hợp lệ. Kiểm tra token ACB.'
            : `ThueApiBank trả về HTTP ${result.error}. Kiểm tra token ACB và trạng thái dịch vụ.`,
        };
        return { status: 'connected', message: 'Kết nối thành công. Đã đọc được lịch sử ACB từ ThueApiBank.' };
      } catch {
        // A network error can include the token in the URL.
        return { status: 'error', message: 'Không đọc được phản hồi từ ThueApiBank. Vui lòng thử lại.' };
      }
    }

    let secret: string | undefined;
    try {
      secret = channel.webhookSecretEncrypted ? this.crypto.decrypt(channel.webhookSecretEncrypted)
        : channel.provider === 'THUEAPIBANK' ? thueApiBankEnvSecret(channelId) : undefined;
    } catch {
      return { status: 'error', message: 'Không đọc được khóa webhook. Hãy cập nhật khóa rồi thử lại.' };
    }
    if (!secret || !/^\S{16,500}$/.test(secret)) {
      return { status: 'error', message: 'Chưa có khóa webhook hợp lệ. Hãy cập nhật khóa để nhận giao dịch.' };
    }
    const latest = await this.prisma.paymentTransaction.findFirst({
      where: { botId, channelId, provider: channel.provider }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
    });
    return {
      status: 'webhook', lastReceivedAt: latest?.createdAt ?? null,
      message: 'Đã cấu hình khóa webhook. Cần gửi webhook thử từ nhà cung cấp để xác nhận kết nối hiện tại.',
    };
  }

  @Cron('*/5 * * * * *', { waitForCompletion: true })
  async syncAcbOnSchedule() {
    const config = thueApiBankAcbPolling();
    const now = Date.now();
    if (!config || now < this.acbRetryAt) return;
    // Keep checking for late payments when no checkout is open.
    if (now < this.nextIdleSync) {
      const pending = await this.prisma.order.findFirst({
        where: { paymentChannelId: config.id, status: 'PENDING_PAYMENT' },
        select: { id: true },
      });
      if (!pending && !await this.prisma.walletDeposit.findFirst({
        where: { channelId: config.id, transactionId: null, expiresAt: { gt: new Date() } }, select: { id: true },
      })) return;
    }
    this.nextIdleSync = now + 30_000;
    await this.pollThueApiBankAcb();
  }

  async pollThueApiBankAcb() {
    const config = thueApiBankAcbPolling();
    if (!config || Date.now() < this.acbRetryAt) return;

    let channel: { id: bigint; botId: bigint; provider: PaymentProvider; bankBin: string; accountNumber: string; createdAt: Date } | null = null;
    try {
      channel = await this.prisma.paymentChannel.findFirst({
        where: { id: config.id, provider: 'THUEAPIBANK', bankBin: acbBankBin },
      });
      if (!channel) return;
      const result = await this.fetchAcbHistory(config.token);
      if (typeof result.error === 'number') {
        this.logger.warn(`ThueApiBank ACB trả HTTP ${result.error}.`);
        await this.alertAcbSyncIssue(
          channel.botId,
          `Đồng bộ ThueApiBank ACB lỗi HTTP ${result.error}. Kiểm tra token API hoặc trạng thái ThueApiBank.`,
        );
        return;
      }
      if (result.error === 'invalid') {
        this.logger.warn('ThueApiBank ACB không trả danh sách giao dịch hợp lệ.');
        await this.alertAcbSyncIssue(
          channel.botId,
          'Đồng bộ ThueApiBank ACB trả dữ liệu không hợp lệ. Kiểm tra trạng thái API ThueApiBank.',
        );
        return;
      }

      const transfers: TransferData[] = [];
      const cutoff = historyStart();
      let invalidCount = 0;
      for (const row of result.transactions) {
        if (row?.type !== 'IN' && row?.type !== 'OUT') continue;
        try {
          const transfer = readThueTransfer(row, channel.bankBin + ':' + channel.accountNumber.toUpperCase(), true);
          if (transfer.occurredAt < cutoff) continue;
          const start = transfer.occurredAt.getTime();
          const end = start + (transfer.dayOnly ? dayMs - 1 : 999);
          if (end >= channel.createdAt.getTime() && start <= Date.now() + (transfer.dayOnly ? 0 : 60_000)) {
            transfers.push(transfer);
          }
        } catch {
          invalidCount++;
          this.logger.warn('Bỏ qua giao dịch ACB có dữ liệu không hợp lệ.');
        }
      }
      if (!transfers.length) {
        if (invalidCount > 0) {
          await this.alertAcbSyncIssue(
            channel.botId,
            `Đợt đồng bộ ThueApiBank ACB bỏ qua ${invalidCount} giao dịch có dữ liệu không hợp lệ. Kiểm tra định dạng API ThueApiBank.`,
          );
        } else {
          this.acbAlertAt = 0;
        }
        return;
      }
      transfers.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
      const conflicts = conflictedIds(transfers);
      const recorded = await this.prisma.$queryRaw<{ key: string; amount: bigint; direction: string }[]>`
        SELECT UPPER(provider_tx_id) AS key, amount_vnd AS amount, direction::text AS direction
        FROM payment_transactions WHERE provider::text = 'THUEAPIBANK'
          AND UPPER(provider_tx_id) = ANY(${transfers.map(t => t.providerTxId.toUpperCase())}::text[])
      `;
      const existing = new Map(recorded.map(t => [t.key, t]));
      const pending = new Map<string, TransferData>();
      for (const transfer of transfers) {
        const key = transfer.providerTxId.toUpperCase();
        const prior = existing.get(key);
        if (prior && (prior.direction !== transfer.direction || prior.amount !== transfer.amountVnd)) conflicts.add(key);
        if (!prior && !conflicts.has(key)) pending.set(key, transfer);
      }
      invalidCount += conflicts.size;
      const pendingTransfers = [...pending.values()];
      if (!pendingTransfers.length) {
        if (invalidCount > 0) {
          await this.alertAcbSyncIssue(
            channel.botId,
            `Đợt đồng bộ ThueApiBank ACB bỏ qua ${invalidCount} giao dịch có dữ liệu không hợp lệ. Kiểm tra định dạng API ThueApiBank.`,
          );
        } else {
          this.acbAlertAt = 0;
        }
        return;
      }

      const activeChannel = channel;
      let failedCount = 0;
      for (const transfer of pendingTransfers) {
        try {
          await this.prisma.$transaction(async tx => {
            const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
              SELECT id FROM payment_channels WHERE id = ${activeChannel.id} FOR SHARE
            `;
            if (!locked) return;
            await this.recordTransfer(tx, activeChannel, transfer);
          }, { timeout: 10_000 });
        } catch {
          failedCount++;
          this.logger.warn(`Lỗi ghi nhận giao dịch ACB #${transfer.providerTxId.split(':').at(-1)}. Các giao dịch khác vẫn tiếp tục.`);
        }
      }
      if (failedCount > 0 || invalidCount > 0) {
        const detail = [
          failedCount > 0 ? `${failedCount}/${pendingTransfers.length} giao dịch lỗi` : '',
          invalidCount > 0 ? `${invalidCount} giao dịch không hợp lệ` : '',
        ].filter(Boolean).join(', ');
        this.logger.warn(`Đợt đồng bộ ThueApiBank ACB có ${detail}.`);
        await this.alertAcbSyncIssue(
          activeChannel.botId,
          `Đợt đồng bộ ThueApiBank ACB có ${detail}. Kiểm tra mục Thanh toán.`,
        );
      } else {
        this.acbAlertAt = 0;
      }
    } catch {
      // Fetch errors can contain the request URL, which includes the token.
      this.logger.warn('Không thể đồng bộ giao dịch ThueApiBank ACB. Sẽ thử lại.');
      if (channel) {
        await this.alertAcbSyncIssue(
          channel.botId,
          'Không thể kết nối ThueApiBank ACB để đồng bộ giao dịch. Kiểm tra kết nối mạng hoặc token API.',
        );
      }
    }
  }

  async receive(
    provider: Exclude<DomesticProvider, 'BANK'>, channelId: bigint,
    auth: { timestamp?: string; signature?: string; token?: string }, rawBody?: Buffer,
  ) {
    const channel = await this.prisma.paymentChannel.findFirst({
      where: { id: channelId, provider },
    });
    if (!channel || !rawBody) throw new UnauthorizedException('Kênh webhook không hợp lệ.');
    const secret = channel.webhookSecretEncrypted
      ? this.crypto.decrypt(channel.webhookSecretEncrypted)
      : provider === 'THUEAPIBANK' ? thueApiBankEnvSecret(channel.id) : undefined;
    if (!secret) throw new UnauthorizedException('Kênh webhook không hợp lệ.');
    if (provider === 'SEPAY') verifySignature(secret, auth.timestamp, auth.signature, rawBody);
    else {
      const actual = Buffer.from(auth.token ?? '');
      const expected = Buffer.from(secret);
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        throw new UnauthorizedException('Khóa xác thực webhook không hợp lệ.');
      }
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Dữ liệu JSON webhook không hợp lệ.');
    }
    const providerRows = provider === 'SEPAY' ? [payload] : batch(payload);
    const expectedAccount = channel.accountNumber.toUpperCase();
    const transfers: { index: number; transfer: TransferData }[] = [];
    let firstError: unknown;
    for (const [index, row] of providerRows.entries()) {
      try {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          throw new BadRequestException('Dữ liệu giao dịch không hợp lệ.');
        }
        const data = row as Record<string, unknown>;
        let transfer: TransferData;
        if (provider === 'THUEAPIBANK') {
          transfer = readThueTransfer(data, channel.bankBin + ':' + expectedAccount);
        } else {
          const parsed = readTransfer(provider === 'PAY2S'
            ? { ...data, transferType: typeof data.transferType === 'string' ? data.transferType.toLowerCase() : null, code: data.paymentCode }
            : row);
          if (parsed.accountNumber !== expectedAccount || parsed.gateway.toUpperCase() !== channel.bankCode.toUpperCase()) {
            throw new BadRequestException('Giao dịch không thuộc tài khoản nhận tiền của webhook này.');
          }
          transfer = { ...parsed, rawPayloadJson: data as Prisma.InputJsonObject };
        }
        if (transfer.occurredAt < historyStart()) continue;
        transfers.push({ index, transfer });
      } catch (error) {
        firstError ??= error;
        this.logger.warn(`Giao dịch ${provider} ở dòng ${index + 1} không hợp lệ.`);
      }
    }
    const conflicts = conflictedIds(transfers.map(row => row.transfer));
    if (conflicts.size) {
      firstError = new ConflictException('Cùng mã giao dịch nhưng dữ liệu không nhất quán. Cần kiểm tra sao kê.');
      await queueShopNotice(this.prisma, channel.botId, 'orders', `Có ${conflicts.size} mã giao dịch ${provider} không nhất quán. Chưa ghi nhận các mã này.`);
    }
    for (const { index, transfer } of transfers) {
      if (conflicts.has(transfer.providerTxId.toUpperCase())) continue;
      try {
        await this.prisma.$transaction(async tx => {
          const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
            SELECT id FROM payment_channels WHERE id = ${channel.id} AND provider::text = ${provider} FOR SHARE
          `;
          if (!locked) throw new UnauthorizedException('Kênh webhook không hợp lệ.');
          await this.recordTransfer(tx, channel, transfer);
        }, { timeout: 10_000 });
      } catch (err) {
        // Don't hide a transient persistence failure behind an earlier malformed row.
        if (firstError === undefined || (firstError instanceof BadRequestException && !(err instanceof BadRequestException))) firstError = err;
        this.logger.warn(`Lỗi ghi nhận giao dịch ${provider} ở dòng ${index + 1}.`);
      }
    }
    if (firstError !== undefined) throw firstError;
    return provider === 'THUEAPIBANK' ? { status: true, msg: 'OK' } : { success: true };
  }

  async recordBank(botId: bigint, actorId: bigint, channelId: bigint, reference: string, amountVnd: bigint, content: string, occurredAt: Date) {
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      await tx.$queryRaw`SELECT id FROM payment_channels WHERE id = ${channelId} AND bot_id = ${botId} AND provider::text = 'BANK' FOR SHARE`;
      const channel = await tx.paymentChannel.findFirst({ where: { id: channelId, botId, provider: 'BANK' } });
      if (!channel) throw new NotFoundException('Không tìm thấy tài khoản ngân hàng.');
      if (occurredAt < historyStart()) throw new BadRequestException('Chỉ ghi nhận giao dịch trong 15 ngày gần nhất.');
      if (!normalizeBankRef(reference, 3)) throw new BadRequestException('Mã tham chiếu ngân hàng không hợp lệ.');
      const saved = await this.recordTransfer(tx, channel, {
        providerTxId: `${channel.bankBin}:${channel.accountNumber.toUpperCase()}:${reference.toUpperCase()}`, amountVnd, content, occurredAt,
        direction: 'IN', code: '', rawPayloadJson: { reference },
      });
      if (!saved) throw new ConflictException('Mã giao dịch ngân hàng này đã được ghi nhận.');
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BANK_TRANSFER_RECORD', targetType: 'payment_transactions', targetId: String(saved.id),
      } });
      return { id: saved.id };
    });
  }

  async removeBank(botId: bigint, channelId: bigint, actorId: bigint) {
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      await tx.$queryRaw`SELECT id FROM bots WHERE id = ${botId} FOR NO KEY UPDATE`;
      const [channel] = await tx.$queryRaw<{ active: boolean; provider: DomesticProvider }[]>`
        SELECT is_active AS active, provider::text AS provider FROM payment_channels
        WHERE id = ${channelId} AND bot_id = ${botId}
          AND provider::text IN (${Prisma.join([...domesticProviders])}) FOR UPDATE
      `;
      if (!channel) throw new NotFoundException('Không tìm thấy tài khoản ngân hàng.');
      if (channel.active) throw new ConflictException('Hãy tạm dừng tài khoản trước khi xóa.');
      if (await tx.order.findFirst({ where: { paymentChannelId: channelId }, select: { id: true } })
        || await tx.paymentTransaction.findFirst({ where: { channelId }, select: { id: true } })
        || await tx.walletDeposit.findFirst({ where: { channelId }, select: { id: true } })) {
        throw new ConflictException('Tài khoản đã có đơn hàng, giao dịch hoặc yêu cầu nạp ví. Hãy giữ ở trạng thái tạm dừng để bảo toàn lịch sử.');
      }
      await tx.paymentChannel.delete({ where: { id: channelId } });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BANK_ACCOUNT_DELETE', targetType: 'payment_channels', targetId: String(channelId),
        metadataRedacted: { provider: channel.provider },
      } });
      return { success: true };
    });
  }

  private async recordTransfer(
    tx: Prisma.TransactionClient,
    channel: BankChannel,
    transfer: TransferData,
  ) {
    await lockBankAccount(tx, channel, transfer.direction);
    const related = await relatedBankTransfers(tx, channel, { ...transfer, provider: channel.provider }, 'record');
    const sameMovement = related.some(row => row.amountVnd === transfer.amountVnd && (
      row.provider !== channel.provider || row.providerTxId === transfer.providerTxId
    ));
    const thue = channel.provider === 'THUEAPIBANK';
    const topup = exactTopupMemo(transfer.content);
    // An authenticated Thue confirmation can arrive after an earlier bank statement.
    // Reuse the original, still-unassigned receipt. Never replay historical deposits
    // or infer a recipient from just an amount, a different memo, or another bot.
    const prior = sameMovement && thue && transfer.direction === 'IN' && topup && related.length === 1
      && !related[0].allocated && related[0].provider !== channel.provider
      && !bankReview(related[0].rawPayloadJson)
      ? await tx.paymentTransaction.findFirst({ where: {
        id: related[0].id, botId: channel.botId, matchStatus: 'UNMATCHED', direction: 'IN',
        rawPayloadJson: { path: [pendingTopupKey], equals: true },
        allocations: { none: {} }, walletDeposit: null,
      } }) : null;
    if (prior && (exactTopupMemo(prior.transferContent) !== topup
      || prior.occurredAt.getTime() > Date.now() + 60_000
      || (transfer.hasBankTime
        ? Math.abs(prior.occurredAt.getTime() - transfer.occurredAt.getTime()) > 60_000
        : transfer.dayOnly
          ? prior.occurredAt < transfer.occurredAt || prior.occurredAt.getTime() >= transfer.occurredAt.getTime() + dayMs
          : Math.abs(prior.occurredAt.getTime() - transfer.occurredAt.getTime()) > dayMs))) return undefined;
    if (sameMovement && channel.provider !== 'BANK') {
      const original = related.find(row => row.provider !== channel.provider && row.amountVnd === transfer.amountVnd);
      if (original) {
        // Retain the source id and original payload even if we reuse the receipt.
        // An identical retry without its former reference must still be recognized.
        const identity = { provider: channel.provider, providerTxId: transfer.providerTxId };
        const report = { ...identity, payload: transfer.rawPayloadJson };
        await tx.$executeRaw`
          UPDATE payment_transactions SET raw_payload_json = jsonb_set(raw_payload_json, ARRAY[${reportsKey}]::text[],
            COALESCE(raw_payload_json->${reportsKey}::text, '[]'::jsonb) || ${JSON.stringify([report])}::jsonb)
          WHERE id = ${original.id} AND NOT COALESCE((raw_payload_json->${reportsKey}::text)
            @> ${JSON.stringify([identity])}::jsonb, false)
        `;
      }
    }
    if (sameMovement && !prior) return undefined;
    // Different provider IDs with a shared reference, or the same reference
    // reused for a different amount, need review before any credit is applied.
    const repeatedReference = !prior && related.length > 0;
    const suspect = transfer.direction === 'IN' && !repeatedReference
      ? await suspectTransfers(tx, channel, { ...transfer, provider: channel.provider }, prior?.id) : [];
    if (prior && suspect.length) return undefined;
    const awaitTopup = transfer.direction === 'IN' && !thue && topup && !transfer.code
      && transactionBankRefs({ ...transfer, provider: channel.provider }).length > 0;
    const transaction = prior ?? (await tx.paymentTransaction.createManyAndReturn({
      data: {
        botId: channel.botId, channelId: channel.id, provider: channel.provider, providerTxId: transfer.providerTxId, direction: transfer.direction,
        amountVnd: transfer.amountVnd, occurredAt: transfer.occurredAt, transferContent: transfer.content,
        rawPayloadJson: awaitTopup ? { ...transfer.rawPayloadJson, [pendingTopupKey]: true } : transfer.rawPayloadJson,
      },
      skipDuplicates: true,
    }))[0];
    if (!transaction) throw new ConflictException('Mã giao dịch đã được ghi nhận với thông tin khác. Kiểm tra sao kê.');
    if (transfer.direction === 'OUT') return transaction;
    if (repeatedReference || suspect.length) {
      const ids = (repeatedReference ? related : suspect).map(row => row.id);
      const review: BankReview = {
        state: 'PENDING', candidateIds: ids.map(String), code: transfer.code, dayOnly: !!transfer.dayOnly,
        hasBankTime: !!transfer.hasBankTime, reason: repeatedReference ? 'Trùng mã tham chiếu ngân hàng.'
          : 'Cùng tài khoản và số tiền, chưa đủ bằng chứng đây là hai lần chuyển độc lập.',
      };
      await tx.$executeRaw`
        UPDATE payment_transactions SET raw_payload_json =
          jsonb_set(raw_payload_json, ARRAY[${evidenceKey}]::text[], 'true'::jsonb)
        WHERE id IN (${Prisma.join(ids)})
      `;
      await tx.paymentTransaction.update({ where: { id: transaction.id }, data: {
        matchStatus: repeatedReference ? 'DUPLICATE' : 'UNMATCHED',
        rawPayloadJson: { ...(transaction.rawPayloadJson as Prisma.JsonObject), [reviewKey]: review },
      } });
      await queueShopNotice(tx, channel.botId, 'orders',
        `Giao dịch #${transaction.id} (${formatVnd(transaction.amountVnd)}) đang chờ đối soát. ${review.reason} Kiểm tra mục Thanh toán trước khi giao hoặc cộng ví.`);
      return transaction;
    }
    return this.applyTransfer(tx, channel, transfer, transaction, prior);
  }

  private async applyTransfer(
    tx: Prisma.TransactionClient, channel: BankChannel, transfer: TransferData,
    transaction: PaymentTransaction, prior: PaymentTransaction | null,
  ) {
    const channelId = channel.id;
    const thue = channel.provider === 'THUEAPIBANK';
    const codes = transferCodes(transfer.content, transfer.code);
    const sameAccountChannels = codes.size ? await tx.paymentChannel.findMany({
      where: {
        botId: channel.botId,
        bankBin: channel.bankBin,
        accountNumber: { equals: channel.accountNumber, mode: 'insensitive' },
        provider: { in: [...domesticProviders] },
      },
      select: { id: true },
    }) : [];
    const matchingChannelIds = sameAccountChannels.length
      ? sameAccountChannels.map(item => item.id)
      : [channelId];
    const candidates = codes.size ? await tx.order.findMany({
      where: {
        botId: channel.botId, paymentChannelId: { in: matchingChannelIds }, orderCode: { in: [...codes] },
        createdAt: { lt: new Date(transfer.occurredAt.getTime() + (transfer.dayOnly ? dayMs : 1001)) },
      },
      select: { id: true }, take: 2,
    }) : [];
    const incoming: IncomingTransfer = {
      ...transaction,
      channel: { botId: channel.botId, bankBin: channel.bankBin, accountNumber: channel.accountNumber },
    };
    if (prior && candidates.length) return undefined;
    const memos = thue ? [...transfer.content.matchAll(/\bNAP\s*([1-9]\d{0,15})\b/gi)] : [];
    const momo = !candidates.length && !transfer.code && thue && channel.bankBin === acbBankBin
      ? await findMomoTarget(tx, channel, transfer, transaction.createdAt) : undefined;
    if (!candidates.length && (memos.length === 1 || momo?.deposit)) {
      const momoDeposit = momo?.deposit;
      const user = await tx.botUser.findFirst({
        where: {
          botId: channel.botId,
          ...(momoDeposit ? { id: momoDeposit.botUserId } : { telegramUserId: BigInt(memos[0][1]) }),
          firstSeenAt: { lt: new Date(Math.min(transfer.occurredAt.getTime() + (transfer.dayOnly ? dayMs : 1000),
            prior ? prior.occurredAt.getTime() + 1000 : Infinity)) },
        },
        select: { id: true, menuLanguage: true },
      });
      if (user && transfer.occurredAt.getTime() <= Date.now() + 60_000) {
        // Some wallets preserve the QR memo. Close the matching reservation too.
        const deposit = momoDeposit ?? await tx.walletDeposit.findFirst({
          where: { channelId, botUserId: user.id, amountVnd: transaction.amountVnd,
            transactionId: null, expiresAt: { gt: new Date() }, createdAt: { lte: transaction.createdAt } },
        });
        const claimed = deposit
          ? (await tx.walletDeposit.updateMany({
              where: { id: deposit.id, transactionId: null, expiresAt: { gt: new Date() } },
              data: { transactionId: transaction.id },
            })).count === 1
          : await tx.walletDeposit.create({ data: {
              botUserId: user.id, channelId, amountVnd: transaction.amountVnd, transactionId: transaction.id,
            } });
        if (claimed) {
          await this.creditWallet(tx, channel.botId, user.id, transaction.amountVnd);
          await tx.paymentTransaction.update({ where: { id: transaction.id }, data: { matchStatus: 'MATCHED' } });
          return transaction;
        }
      }
    }
    if (prior) return undefined;
    const momoOrderId = momo?.orderId;
    const targetId = candidates.length === 1 && !memos.length ? candidates[0].id : momoOrderId;
    const allocation = targetId !== undefined
      ? await this.allocate(tx, incoming, targetId, transaction.amountVnd, momoOrderId ? 'momo' : 'code')
      : { status: TransactionMatchStatus.UNMATCHED };
    await tx.paymentTransaction.update({ where: { id: transaction.id }, data: { matchStatus: allocation.status } });
    if (allocation.status !== TransactionMatchStatus.MATCHED && allocation.status !== TransactionMatchStatus.PARTIAL) {
      const notice = allocation.shopNotice
        ?? `Giao dịch ${transfer.providerTxId.split(':').at(-1)} (${formatVnd(transfer.amountVnd)}) cần kiểm tra trong mục Thanh toán.`;
      await queueShopNotice(tx, channel.botId, 'orders', notice);
    }
    return transaction;
  }

  private async lockReceipt(tx: Prisma.TransactionClient, botId: bigint, id: bigint, actorId: bigint) {
    await assertBotAccess(tx, actorId, botId, accountingRoles);
    const source = await tx.paymentTransaction.findFirst({
      where: { id, botId, direction: 'IN', provider: { in: [...domesticProviders] } },
      select: { channel: { select: { id: true, provider: true, botId: true, bankBin: true, accountNumber: true } } },
    });
    if (source?.channel?.botId !== botId) throw new NotFoundException('Không tìm thấy tài khoản nhận tiền.');
    await lockBankAccount(tx, source.channel, 'IN');
    const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM payment_transactions WHERE id = ${id} AND bot_id = ${botId} AND channel_id = ${source.channel.id}
        AND provider::text IN (${Prisma.join(domesticProviders)}) AND direction = 'IN' FOR UPDATE
    `;
    if (!locked) throw new NotFoundException('Không tìm thấy giao dịch tiền vào.');
    if (await tx.refund.findFirst({ where: { transactionId: id, status: { not: 'REJECTED' } }, select: { id: true } })) {
      throw new ConflictException('Giao dịch đã có phiếu hoàn tiền. Cần đối chiếu trước khi sử dụng khoản thu.');
    }
    const row = await tx.paymentTransaction.findUniqueOrThrow({ where: { id } });
    return { ...row, channel: source.channel };
  }

  async review(botId: bigint, id: bigint, actorId: bigint, decision: 'INDEPENDENT' | 'DUPLICATE', reason: string) {
    if (!['INDEPENDENT', 'DUPLICATE'].includes(decision) || reason.trim().length < 10 || reason.length > 500) {
      throw new BadRequestException('Cần ghi rõ chứng từ và lý do đối soát từ 10 đến 500 ký tự.');
    }
    return this.prisma.$transaction(async tx => {
      const row = await this.lockReceipt(tx, botId, id, actorId);
      const review = bankReview(row.rawPayloadJson);
      if (review?.state !== 'PENDING' || !['UNMATCHED', 'DUPLICATE'].includes(row.matchStatus)
        || await tx.paymentAllocation.findFirst({ where: { transactionId: id } })
        || await tx.walletDeposit.findUnique({ where: { transactionId: id } })) {
        throw new ConflictException('Giao dịch đã được xử lý hoặc không chờ đối soát.');
      }
      const payload = { ...(row.rawPayloadJson as Prisma.JsonObject), [reviewKey]: { ...review, state: decision } };
      await tx.paymentTransaction.update({ where: { id }, data: {
        matchStatus: decision === 'DUPLICATE' ? 'DUPLICATE' : 'UNMATCHED', rawPayloadJson: payload,
      } });
      if (decision === 'INDEPENDENT') {
        await this.applyTransfer(tx, row.channel, {
          providerTxId: row.providerTxId, amountVnd: row.amountVnd, content: row.transferContent,
          occurredAt: row.occurredAt, direction: row.direction, code: review.code, dayOnly: review.dayOnly,
          hasBankTime: review.hasBankTime, rawPayloadJson: payload,
        }, row, null);
      }
      const result = await tx.paymentTransaction.findUniqueOrThrow({ where: { id }, select: { matchStatus: true } });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BANK_TRANSFER_REVIEW', targetType: 'payment_transactions', targetId: String(id),
        metadataRedacted: { decision, reason: reason.trim(), candidateIds: review.candidateIds, provider: row.provider,
          amountVnd: String(row.amountVnd), previousStatus: row.matchStatus, status: result.matchStatus },
      } });
      return result;
    });
  }

  async matchTarget(botId: bigint, actorId: bigint, orderCode: string) {
    await assertBotAccess(this.prisma, actorId, botId, accountingRoles);
    const target = await this.prisma.order.findFirst({
      where: { botId, orderCode, botUser: { botId }, paymentChannel: { botId },
        status: { in: ['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'] } },
      select: { orderCode: true, status: true, totalVnd: true, botUser: { select: { telegramUserId: true } },
        allocations: { select: { allocatedVnd: true } } },
    });
    if (!target) throw new NotFoundException('Không tìm thấy đơn VietQR có thể ghép.');
    const due = target.totalVnd - target.allocations.reduce((sum, a) => sum + a.allocatedVnd, 0n);
    if (due <= 0n) throw new ConflictException('Đơn đã nhận đủ tiền.');
    return { orderCode, status: target.status, due: String(due), telegramUserId: String(target.botUser.telegramUserId) };
  }

  async match(botId: bigint, id: bigint, actorId: bigint, orderCode: string, reason: string,
    expected?: { available?: string; due?: string; status?: string }) {
    const result = await this.prisma.$transaction(async tx => {
      const transaction = await this.lockReceipt(tx, botId, id, actorId);
      const review = bankReview(transaction.rawPayloadJson);
      if (review && review.state !== 'INDEPENDENT') {
        throw new ConflictException('Giao dịch trùng hoặc đang chờ đối soát, không thể ghép thủ công.');
      }
      if (!review && !openReceiptStatuses.some(status => status === transaction.matchStatus)
          && transaction.occurredAt < historyStart()) throw new NotFoundException('Giao dịch đã quá hạn sao kê.');
      if (await tx.walletDeposit.findUnique({ where: { transactionId: id } })) {
        throw new ConflictException('Giao dịch đã được cộng vào ví.');
      }
      // A legacy deletion may have removed the wallet link without reversing the credit.
      if (transaction.matchStatus === 'MATCHED') {
        throw new ConflictException('Giao dịch đã được đối soát đủ tiền.');
      }
      const assigned = await tx.paymentAllocation.aggregate({ where: { transactionId: id }, _sum: { allocatedVnd: true } });
      const available = transaction.amountVnd - (assigned._sum.allocatedVnd ?? 0n);
      if (expected?.available !== undefined && String(available) !== expected.available) {
        throw new ConflictException('Số tiền chưa gán đã thay đổi. Kiểm tra lại giao dịch.');
      }
      if (available <= 0n) throw new ConflictException('Giao dịch đã được gán hết.');
      const related = await relatedBankTransfers(tx, transaction.channel, transaction, 'manual');
      if (!review && !assigned._sum.allocatedVnd) {
        const conflicts = await suspectTransfers(tx, transaction.channel, {
          ...transaction, content: transaction.transferContent, code: orderCode,
        }, id);
        const ids = new Set([
          ...related.filter(row => row.id !== id && row.amountVnd === transaction.amountVnd && row.allocated),
          ...conflicts.filter(row => row.walletDeposit || row.allocations.length || row.matchStatus === 'MATCHED'),
        ].map(row => row.id));
        if (ids.size) {
          const raw = transaction.rawPayloadJson as Prisma.JsonObject;
          const code = raw.code ?? raw.paymentCode;
          const pending: BankReview = {
            state: 'PENDING', candidateIds: [...ids].map(String), reason: 'Có khoản liên quan đã phân bổ hoặc cộng ví.',
            code: typeof code === 'string' ? code.trim().toUpperCase() : '', dayOnly: false, hasBankTime: false,
          };
          await tx.$executeRaw`
            UPDATE payment_transactions SET raw_payload_json =
              jsonb_set(raw_payload_json, ARRAY[${evidenceKey}]::text[], 'true'::jsonb)
            WHERE id IN (${Prisma.join([...ids])})
          `;
          await tx.paymentTransaction.update({ where: { id }, data: { rawPayloadJson: { ...raw, [reviewKey]: pending } } });
          await queueShopNotice(tx, botId, 'orders', `Giao dịch #${id} nghi trùng, cần kiểm tra trong mục Thanh toán.`);
          return null;
        }
      }
      const target = await tx.order.findFirst({
        where: { botId, orderCode, paymentChannelId: { not: null } },
        select: { id: true, paymentChannel: { select: { id: true, botId: true, provider: true, bankBin: true, accountNumber: true } } },
      });
      if (!target?.paymentChannel) throw new NotFoundException('Không tìm thấy đơn VietQR nhận tiền qua tài khoản này.');
      const originalChannelId = transaction.channelId;
      const receiving = target.paymentChannel;
      if (transaction.channelId !== receiving.id) {
        const source = transaction.channel;
        const sameBankAccount = Boolean(
          source
          && source.botId === botId
          && receiving.botId === botId
          && source.bankBin === receiving.bankBin
          && source.accountNumber.toUpperCase() === receiving.accountNumber.toUpperCase(),
        );
        if (!sameBankAccount) {
          throw new NotFoundException('Không tìm thấy đơn VietQR nhận tiền qua tài khoản này.');
        }
      }
      const { status } = await this.allocate(tx, transaction, target.id, available, 'manual', expected);
      await tx.paymentTransaction.update({ where: { id }, data: { matchStatus: status } });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'PAYMENT_MATCH_MANUAL', targetType: 'payment_transactions', targetId: String(id),
        metadataRedacted: { orderCode, reason, status, originalChannelId: originalChannelId?.toString() ?? null },
      } });
      return { matchStatus: status };
    });
    // Commit the hold even though the attempted manual allocation was rejected.
    if (!result) throw new ConflictException('Giao dịch ngân hàng nghi trùng, cần đối soát trước khi ghép.');
    return result;
  }

  private async allocate(
    tx: Prisma.TransactionClient, transaction: IncomingTransfer, orderId: bigint, available: bigint, mode: 'manual' | 'code' | 'momo',
    expected?: { due?: string; status?: string },
  ): Promise<{ status: TransactionMatchStatus; shopNotice?: string }> {
    const order = await this.orders.lockOrderForPayment(tx, orderId);
    const manual = mode === 'manual';
    if (mode === 'momo' && (order?.status !== 'PENDING_PAYMENT' || !order.reservedUntil
      || order.reservedUntil <= new Date() || order.totalVnd !== available || order.paymentChannelId !== transaction.channelId)) {
      return { status: 'UNMATCHED' };
    }
    const sameChannel = order?.paymentChannelId === transaction.channelId;
    const sameBankAccount = Boolean(
      order?.paymentChannel && transaction.channel
      && transaction.channel.botId === order.botId
      && order.paymentChannel.botId === order.botId
      && transaction.channel.bankBin === order.paymentChannel.bankBin
      && transaction.channel.accountNumber.toUpperCase() === order.paymentChannel.accountNumber.toUpperCase(),
    );
    if (!order || order.botId !== transaction.botId || !order.paymentChannelId || (!sameChannel && !sameBankAccount)) {
      throw new NotFoundException('Không tìm thấy đơn VietQR.');
    }
    if (order.status !== 'PENDING_PAYMENT' && order.status !== 'EXPIRED' && !(manual && order.status === 'CANCELLED')) {
      if (manual) throw new ConflictException('Chỉ có thể ghép giao dịch vào đơn chờ thanh toán, đã hết hạn hoặc đã huỷ.');
      if (order.status === 'REFUNDED') {
        return {
          status: 'LATE_EXPIRED',
          shopNotice: `Đơn ${order.orderCode} đã hoàn tiền nhưng nhận thêm ${formatVnd(available)} (giao dịch #${transaction.id}). Cần đối soát riêng, chưa giao hàng.`,
        };
      }
      if (order.status === 'CANCELLED') {
        await this.notifyBuyer(
          tx,
          order,
          `Shop đã nhận ${formatVnd(available)} cho đơn ${order.orderCode}, nhưng đơn này đã bị huỷ trước đó nên hệ thống chưa tự giao hàng. Vui lòng liên hệ hỗ trợ để shop cấp hàng hoặc hoàn tiền.`,
          { helpOrderId: String(order.id) },
        );
        return {
          status: 'LATE_EXPIRED',
          shopNotice: `Đơn ${order.orderCode} đã bị huỷ nhưng vừa nhận giao dịch ${transaction.providerTxId.split(':').at(-1)} (${formatVnd(available)}). Kiểm tra mục Thanh toán để ghép đơn giao hàng hoặc hoàn tiền.`,
        };
      }
      return { status: 'DUPLICATE' };
    }
    const assigned = await tx.paymentAllocation.aggregate({ where: { orderId }, _sum: { allocatedVnd: true } });
    const previous = assigned._sum.allocatedVnd ?? 0n;
    if (mode === 'momo' && previous !== 0n) return { status: 'UNMATCHED' };
    const due = order.totalVnd - previous;
    if ((expected?.due !== undefined && expected.due !== String(due))
      || (expected?.status !== undefined && expected.status !== order.status)) {
      throw new ConflictException('Đơn vừa thay đổi. Kiểm tra lại trước khi ghép.');
    }
    if (due <= 0n) throw new ConflictException('Đơn đã được gán đủ tiền.');
    const allocatedVnd = due < available ? due : available;
    const allocation = await tx.paymentAllocation.create({
      data: { transactionId: transaction.id, orderId, allocatedVnd }, select: { id: true },
    });
    if (allocatedVnd < due) {
      if (order.status === 'PENDING_PAYMENT' && order.reservedUntil && order.reservedUntil <= new Date()) {
        await this.orders.expireLockedReservation(tx, order);
        return { status: 'LATE_EXPIRED' };
      }
      // The old QR now requests too much. Remove it even if the next notice fails.
      if (order.paymentMessageId) {
        await queuePaymentMessageCleanup(tx, order, 'removeOnly');
        await tx.order.update({ where: { id: orderId }, data: { paymentMessageId: null } });
      }
      if (order.status === 'EXPIRED' || order.status === 'CANCELLED' || !order.reservedUntil) {
        return { status: 'LATE_EXPIRED' };
      }
      if (previous === 0n) {
        const reservedUntil = new Date(order.reservedUntil.getTime() + 5 * 60_000);
        await tx.order.update({ where: { id: orderId }, data: { reservedUntil } });
        await tx.productAccount.updateMany({ where: { orderId, status: 'RESERVED' }, data: { reservedUntil } });
      }
      await this.notifyBuyer(
        tx,
        order,
        `Đơn ${order.orderCode} đã nhận một phần tiền.`,
        { kind: 'PARTIAL', orderId: String(order.id), allocationId: String(allocation.id) },
      );
      return { status: 'PARTIAL' };
    }

    await tx.$executeRaw`
      UPDATE job_outbox
      SET status = 'DONE', last_error = 'Skipped: order already paid', updated_at = NOW()
      WHERE bot_id = ${order.botId}
        AND job_type = 'PAYMENT_NOTICE'
        AND status = 'PENDING'
        AND payload_json->>'kind' = 'PARTIAL'
        AND payload_json->>'orderId' = ${String(orderId)}
    `;
    const fulfilled = await this.orders.fulfillPaidOrder(tx, order);
    if (!fulfilled) {
      await tx.productAccount.updateMany({
        where: { orderId, status: 'RESERVED' }, data: { status: 'AVAILABLE', orderId: null, reservedUntil: null },
      });
      await tx.order.update({
        where: { id: orderId }, data: { status: 'EXCEPTION', adminStatus: null, paidAt: new Date(), reservedUntil: null, paymentMessageId: null },
      });
      await queuePaymentMessageCleanup(tx, order);
      await this.notifyBuyer(tx, order, `Shop đã nhận đủ tiền đơn ${order.orderCode} và đang kiểm tra hàng để giao.`);
      await queueShopNotice(tx, order.botId, 'orders', `Đơn ${order.orderCode} đã đủ tiền nhưng cần kiểm tra kho hoặc nội dung giao hàng.`);
    }
    return { status: allocatedVnd < available ? 'OVERPAID' : 'MATCHED' };
  }

  private async creditWallet(tx: Prisma.TransactionClient, botId: bigint, botUserId: bigint, amountVnd: bigint) {
    const updated = await tx.botUser.update({
      where: { id: botUserId, botId }, data: { pointsBalance: { increment: amountVnd } },
      select: { pointsBalance: true, menuLanguage: true },
    });
    const amount = formatVnd(amountVnd);
    const balance = formatVnd(updated.pointsBalance);
    await this.notifyBuyer(tx, { botId, botUserId }, updated.menuLanguage === 'en'
      ? `Deposit received: ${amount}. Balance: ${balance}.`
      : `Đã nạp ${amount} vào ví. Số dư hiện tại là ${balance}.`);
  }

  private async notifyBuyer(
    tx: Prisma.TransactionClient,
    order: { botId: bigint; botUserId: bigint },
    text: string,
    extra?: { helpOrderId?: string; kind?: 'PARTIAL'; orderId?: string; allocationId?: string },
  ) {
    await tx.jobOutbox.create({
      data: {
        botId: order.botId,
        jobType: 'PAYMENT_NOTICE',
        payloadJson: { botUserId: String(order.botUserId), text, ...extra },
      },
    });
  }
}
