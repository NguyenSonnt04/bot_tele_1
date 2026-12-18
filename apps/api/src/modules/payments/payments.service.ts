import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PaymentProvider, Prisma, TransactionMatchStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { formatVnd } from '@bot/shared';
import { CryptoService } from '../../common/crypto/crypto.service';
import { accountingRoles, assertBotAccess, hasBotAccess } from '../../common/guards/bot-access';
import { PrismaService } from '../../common/prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { queueShopNotice } from '../telegram/shop-notices';
import { queuePaymentMessageCleanup } from '../telegram/payment-message';
import { extractPayloadBankRef, normalizeBankRef, transactionBankRef } from './bank-reference';
import { findMomoTarget } from './momo-amount';
import { validateRoutes } from './binance-routes';
import { binanceCredentials, checkBinancePermissions, BinanceCredentials } from './binance-history';
import { acbBankBin, domesticChannelWhere, domesticProviders, DomesticProvider, invoiceDefault, paymentSettings, PaymentSettings, thueApiBankAcbPolling, thueApiBankEnvSecret } from './payment-settings';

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
  providerTxId: string; bankReference?: string; amountVnd: bigint; occurredAt: Date; content: string; code: string;
  dayOnly?: boolean;
  hasBankTime?: boolean;
  direction: 'IN' | 'OUT'; rawPayloadJson: Prisma.InputJsonObject;
};

const dayMs = 24 * 60 * 60 * 1000;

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
  const occurredAt = new Date(transactionDate.replace(' ', 'T') + '+07:00');
  if (!Number.isFinite(occurredAt.getTime())) throw new BadRequestException('Ngày giao dịch SePay không hợp lệ.');
  return {
    providerTxId, bankReference: extractPayloadBankRef(data), gateway, accountNumber: (subAccount?.trim() || accountNumber).trim().toUpperCase(),
    amountVnd: BigInt(transferAmount), occurredAt, content, code: typeof code === 'string' ? code.trim().toUpperCase() : '',
    direction: transferType === 'in' ? 'IN' as const : 'OUT' as const,
    rawPayloadJson: data as Prisma.InputJsonObject,
  };
}

function batch(payload: unknown) {
  const rows = (payload as { transactions?: unknown } | null)?.transactions;
  if (!Array.isArray(rows) || !rows.length || rows.length > 100 || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new BadRequestException('Danh sách giao dịch không hợp lệ.');
  }
  return rows as Record<string, unknown>[];
}

function readThueTransfer(data: Record<string, unknown>, scope: string, fromHistory = false): TransferData {
  const { type, transactionID, amount, description, transactionDate } = data;
  const ref = typeof transactionID === 'number' && Number.isSafeInteger(transactionID) ? String(transactionID) : transactionID;
  const vnd = typeof amount === 'number' && Number.isSafeInteger(amount) ? String(amount) : amount;
  const date = typeof transactionDate === 'string'
    ? /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}:\d{2}:\d{2}))?$/.exec(transactionDate) : null;
  const historyDate = fromHistory && typeof transactionDate === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(transactionDate)
    ? transactionDate.replace(' ', 'T') : undefined;
  const dayOnly = Boolean(date && !date[4]);
  const timestamp = date ? `${date[3]}-${date[2]}-${date[1]}T${date[4] ?? '00:00:00'}` : historyDate;
  const occurredAt = timestamp ? new Date(timestamp + '+07:00') : new Date();
  const validDate = Number.isFinite(occurredAt.getTime())
    && (!timestamp || new Date(occurredAt.getTime() + 7 * 3600_000).toISOString().slice(0, 19) === timestamp);
  if (typeof ref !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(ref)
    || typeof vnd !== 'string' || !/^[1-9]\d{0,15}$/.test(vnd)
    || typeof description !== 'string' || description.length > 4096 || (type !== 'IN' && type !== 'OUT')
    || ((fromHistory || transactionDate != null) && !timestamp) || !validDate) {
    throw new BadRequestException('Giao dịch ThueApiBank không hợp lệ.');
  }
  const bankReference = normalizeBankRef(ref);
  return {
    providerTxId: scope + ':' + ref.toUpperCase(), bankReference, amountVnd: BigInt(vnd), occurredAt, dayOnly,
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

  async list(botId: bigint, actorId: bigint, before?: bigint, provider: DomesticProvider = 'SEPAY') {
    await assertBotAccess(this.prisma, actorId, botId, accountingRoles);
    const [channels, rows] = await Promise.all([
      this.prisma.paymentChannel.findMany({
        where: { botId, provider }, select: channelSelect, orderBy: { id: 'desc' },
      }),
      this.prisma.paymentTransaction.findMany({
        where: { botId, provider, ...(before ? { id: { lt: before } } : {}) },
        orderBy: { id: 'desc' }, take: 51,
        select: {
          id: true, providerTxId: true, direction: true, amountVnd: true, transferContent: true,
          occurredAt: true, matchStatus: true,
          walletDeposit: { select: { user: { select: { telegramUserId: true } } } },
          allocations: { select: { allocatedVnd: true, order: { select: { id: true, orderCode: true } } } },
        },
      }),
    ]);
    return { channels, transactions: rows.slice(0, 50), next: rows.length > 50 ? rows[49].id : null };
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
      const response = await fetch('https://thueapibank.vn/historyapiacbv2/' + config.token, {
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        if (response.status === 429) this.acbRetryAt = Date.now() + 120_000;
        this.logger.warn(`ThueApiBank ACB trả HTTP ${response.status}.`);
        await this.alertAcbSyncIssue(
          channel.botId,
          `Đồng bộ ThueApiBank ACB lỗi HTTP ${response.status}. Kiểm tra token API hoặc trạng thái ThueApiBank.`,
        );
        return;
      }
      const payload = await response.json();
      if (payload?.status !== 'success' || !Array.isArray(payload.transactions)) {
        this.logger.warn('ThueApiBank ACB không trả danh sách giao dịch hợp lệ.');
        await this.alertAcbSyncIssue(
          channel.botId,
          'Đồng bộ ThueApiBank ACB trả dữ liệu không hợp lệ. Kiểm tra trạng thái API ThueApiBank.',
        );
        return;
      }

      const transfers: TransferData[] = [];
      let invalidCount = 0;
      for (const row of payload.transactions) {
        if (row?.type !== 'IN') continue;
        try {
          const transfer = readThueTransfer(row, channel.bankBin + ':' + channel.accountNumber.toUpperCase(), true);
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
      const keys = [...new Set(transfers.map(t => t.providerTxId.toUpperCase()))];
      const recorded = await this.prisma.$queryRaw<{ key: string }[]>`
        SELECT UPPER(provider_tx_id) AS key
        FROM payment_transactions
        WHERE provider::text IN ('THUEAPIBANK', 'BANK')
          AND direction::text = 'IN'
          AND UPPER(provider_tx_id) IN (${Prisma.join(keys)})
      `;
      const existingIds = new Set(recorded.map(t => t.key));
      const pendingTransfers: TransferData[] = [];
      for (const transfer of transfers) {
        const key = transfer.providerTxId.toUpperCase();
        if (!existingIds.has(key)) {
          existingIds.add(key);
          pendingTransfers.push(transfer);
        }
      }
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
    const transfers: TransferData[] = [];
    const expectedAccount = channel.accountNumber.toUpperCase();
    for (const row of providerRows) {
      if (provider === 'THUEAPIBANK') {
        transfers.push(readThueTransfer(row as Record<string, unknown>, channel.bankBin + ':' + expectedAccount));
        continue;
      }
      const data = row as Record<string, unknown>;
      const transfer = readTransfer(provider === 'PAY2S'
        ? { ...data, transferType: typeof data.transferType === 'string' ? data.transferType.toLowerCase() : null, code: data.paymentCode }
        : row);
      if (transfer.accountNumber !== expectedAccount || transfer.gateway.toUpperCase() !== channel.bankCode.toUpperCase()) {
        throw new BadRequestException('Giao dịch không thuộc tài khoản nhận tiền của webhook này.');
      }
      transfers.push({ ...transfer, rawPayloadJson: data as Prisma.InputJsonObject });
    }

    let firstError: unknown;
    for (const transfer of transfers) {
      try {
        await this.prisma.$transaction(async tx => {
          const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
            SELECT id FROM payment_channels WHERE id = ${channel.id} AND provider::text = ${provider} FOR SHARE
          `;
          if (!locked) throw new UnauthorizedException('Kênh webhook không hợp lệ.');
          await this.recordTransfer(tx, channel, transfer);
        }, { timeout: 10_000 });
      } catch (err) {
        if (firstError === undefined) firstError = err;
        this.logger.warn(`Lỗi ghi nhận giao dịch ${provider} #${transfer.providerTxId.split(':').at(-1)}.`);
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
      const bankReference = normalizeBankRef(reference);
      const saved = await this.recordTransfer(tx, channel, {
        providerTxId: `${channel.bankBin}:${channel.accountNumber.toUpperCase()}:${reference.toUpperCase()}`, bankReference, amountVnd, content, occurredAt,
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
      const [channel] = await tx.$queryRaw<{ active: boolean }[]>`
        SELECT is_active AS active FROM payment_channels
        WHERE id = ${channelId} AND bot_id = ${botId} AND provider::text = 'BANK' FOR UPDATE
      `;
      if (!channel) throw new NotFoundException('Không tìm thấy tài khoản ngân hàng.');
      if (channel.active || await tx.order.count({ where: { paymentChannelId: channelId } })
        || await tx.paymentTransaction.count({ where: { channelId } })) {
        throw new ConflictException('Chỉ xóa được tài khoản đã tạm dừng và chưa có đơn hoặc giao dịch.');
      }
      await tx.paymentChannel.delete({ where: { id: channelId } });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'BANK_ACCOUNT_DELETE', targetType: 'payment_channels', targetId: String(channelId),
      } });
      return { success: true };
    });
  }

  private async findBankReferenceDuplicate(
    tx: Prisma.TransactionClient,
    params: {
      bankBin: string;
      accountNumber: string;
      bankRef: string;
      direction: 'IN' | 'OUT';
      excludeTransactionId?: bigint;
      allocatedOnly?: boolean;
    },
  ) {
    const accountNumber = params.accountNumber.toUpperCase();
    const bankRef = params.bankRef.toUpperCase();
    const bankKey = `${params.bankBin}:${accountNumber}:${bankRef}`;
    const excludeClause = params.excludeTransactionId !== undefined
      ? Prisma.sql`AND pt.id <> ${params.excludeTransactionId}`
      : Prisma.empty;
    const allocatedClause = params.allocatedOnly
      ? Prisma.sql`AND (pt.match_status = 'MATCHED' OR EXISTS (SELECT 1 FROM payment_allocations pa WHERE pa.transaction_id = pt.id AND pa.allocated_vnd > 0)
          OR EXISTS (SELECT 1 FROM wallet_deposits wd WHERE wd.transaction_id = pt.id))`
      : Prisma.empty;
    const [existing] = await tx.$queryRaw<{ id: bigint; provider: string }[]>`
      SELECT pt.id, pt.provider::text AS provider
      FROM payment_transactions pt
      LEFT JOIN payment_channels pc ON pc.id = pt.channel_id
      WHERE pt.direction::text = ${params.direction}
        ${excludeClause}
        ${allocatedClause}
        AND (
          (pt.provider::text IN ('BANK', 'THUEAPIBANK') AND UPPER(pt.provider_tx_id) = ${bankKey})
          OR (
            pt.provider::text IN ('SEPAY', 'PAY2S')
            AND pc.bank_bin = ${params.bankBin}
            AND UPPER(pc.account_number) = ${accountNumber}
            AND (
              UPPER(BTRIM(pt.raw_payload_json->>'referenceCode')) = ${bankRef}
              OR UPPER(BTRIM(pt.raw_payload_json->>'referenceNumber')) = ${bankRef}
            )
          )
        )
      LIMIT 1
    `;
    return existing ?? null;
  }

  private async recordTransfer(
    tx: Prisma.TransactionClient,
    channel: { id: bigint; botId: bigint; provider: PaymentProvider; bankBin: string; accountNumber: string },
    transfer: TransferData,
  ) {
    const channelId = channel.id;
    const bankRef = transfer.bankReference?.toUpperCase();
    let repeatedReference = false;
    if (bankRef) {
      const lockKey = `payment_tx:${transfer.direction}:${channel.bankBin}:${channel.accountNumber.toUpperCase()}:${bankRef}`;
      await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
      const duplicate = await this.findBankReferenceDuplicate(tx, {
        bankBin: channel.bankBin,
        accountNumber: channel.accountNumber,
        bankRef,
        direction: transfer.direction,
      });
      if (duplicate?.provider === channel.provider && (channel.provider === 'SEPAY' || channel.provider === 'PAY2S')) {
        // Distinct provider IDs can still describe one bank movement. Keep both
        // for reconciliation but never credit the second automatically.
        repeatedReference = true;
      } else if (duplicate) {
        this.logger.warn(`Bỏ qua giao dịch trùng mã tham chiếu ${bankRef} trên kênh ${channel.provider} (đã ghi ở ${duplicate.provider} #${duplicate.id}).`);
        return undefined;
      }
    }
    const [transaction] = await tx.paymentTransaction.createManyAndReturn({
      data: {
        botId: channel.botId, channelId, provider: channel.provider, providerTxId: transfer.providerTxId, direction: transfer.direction,
        amountVnd: transfer.amountVnd, occurredAt: transfer.occurredAt, transferContent: transfer.content,
        rawPayloadJson: transfer.rawPayloadJson,
      },
      skipDuplicates: true,
    });
    if (!transaction || transfer.direction === 'OUT') return transaction;
    if (repeatedReference) {
      await tx.paymentTransaction.update({ where: { id: transaction.id }, data: { matchStatus: 'DUPLICATE' } });
      await queueShopNotice(tx, channel.botId, 'orders',
        `Giao dịch ${transaction.providerTxId} trùng mã tham chiếu ngân hàng. Vui lòng đối soát trước khi giao hàng.`);
      return transaction;
    }

    const codes = new Set(transfer.content.toUpperCase().match(/[A-Z0-9]+/g));
    if (transfer.code) codes.add(transfer.code);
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
    const thue = channel.provider === 'THUEAPIBANK' && !!bankRef;
    const memos = thue ? [...transfer.content.matchAll(/\bNAP\s*([1-9]\d{0,15})\b/gi)] : [];
    const momo = !candidates.length && !transfer.code && thue && channel.bankBin === acbBankBin
      ? await findMomoTarget(tx, channel, transfer, transaction.createdAt) : undefined;
    if (!candidates.length && (memos.length === 1 || momo?.deposit)) {
      const momoDeposit = momo?.deposit;
      const user = await tx.botUser.findFirst({
        where: {
          botId: channel.botId,
          ...(momoDeposit ? { id: momoDeposit.botUserId } : { telegramUserId: BigInt(memos[0][1]) }),
          firstSeenAt: { lt: new Date(transfer.occurredAt.getTime() + (transfer.dayOnly ? dayMs : 1000)) },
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
          const updated = await tx.botUser.update({
            where: { id: user.id }, data: { pointsBalance: { increment: transaction.amountVnd } },
            select: { pointsBalance: true },
          });
          await tx.paymentTransaction.update({ where: { id: transaction.id }, data: { matchStatus: 'MATCHED' } });
          const amount = formatVnd(transaction.amountVnd);
          const balance = formatVnd(updated.pointsBalance);
          await this.notifyBuyer(tx, { botId: channel.botId, botUserId: user.id }, user.menuLanguage === 'en'
            ? `Deposit received: ${amount}. Balance: ${balance}.`
            : `Đã nạp ${amount} vào ví. Số dư hiện tại là ${balance}.`);
          return transaction;
        }
      }
    }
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

  async match(botId: bigint, id: bigint, actorId: bigint, orderCode: string, reason: string) {
    return this.prisma.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
        SELECT id FROM payment_transactions WHERE id = ${id} AND bot_id = ${botId}
          AND provider::text IN (${Prisma.join(domesticProviders)}) AND direction = 'IN' FOR UPDATE
      `;
      if (!locked) throw new NotFoundException('Không tìm thấy giao dịch tiền vào.');
      let transaction = await tx.paymentTransaction.findUniqueOrThrow({
        where: { id },
        include: { channel: { select: { botId: true, bankBin: true, accountNumber: true } } },
      });
      if (await tx.walletDeposit.findUnique({ where: { transactionId: id } })) {
        throw new ConflictException('Giao dịch đã được cộng vào ví.');
      }
      // A legacy deletion may have removed the wallet link without reversing the credit.
      if (transaction.matchStatus === 'MATCHED') {
        throw new ConflictException('Giao dịch đã được đối soát đủ tiền.');
      }
      const assigned = await tx.paymentAllocation.aggregate({ where: { transactionId: id }, _sum: { allocatedVnd: true } });
      const available = transaction.amountVnd - (assigned._sum.allocatedVnd ?? 0n);
      if (available <= 0n) throw new ConflictException('Giao dịch đã được gán hết.');
      const bankRef = transactionBankRef(transaction);
      if (bankRef && transaction.channel) {
        const lockKey = `payment_tx:IN:${transaction.channel.bankBin}:${transaction.channel.accountNumber.toUpperCase()}:${bankRef}`;
        await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
        const duplicate = await this.findBankReferenceDuplicate(tx, {
          bankBin: transaction.channel.bankBin,
          accountNumber: transaction.channel.accountNumber,
          bankRef,
          direction: 'IN',
          excludeTransactionId: transaction.id,
          allocatedOnly: true,
        });
        if (duplicate) {
          throw new ConflictException('Giao dịch ngân hàng này đã được gán tiền trước đó, không thể ghép trùng.');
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
      const { status } = await this.allocate(tx, transaction, target.id, available, 'manual');
      await tx.paymentTransaction.update({ where: { id }, data: { matchStatus: status } });
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'PAYMENT_MATCH_MANUAL', targetType: 'payment_transactions', targetId: String(id),
        metadataRedacted: { orderCode, reason, status, originalChannelId: originalChannelId?.toString() ?? null },
      } });
      return { matchStatus: status };
    });
  }

  private async allocate(
    tx: Prisma.TransactionClient, transaction: IncomingTransfer, orderId: bigint, available: bigint, mode: 'manual' | 'code' | 'momo',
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
    if (due <= 0n) throw new ConflictException('Đơn đã được gán đủ tiền.');
    const allocatedVnd = due < available ? due : available;
    const allocation = await tx.paymentAllocation.create({
      data: { transactionId: transaction.id, orderId, allocatedVnd }, select: { id: true },
    });
    if (allocatedVnd < due) {
      // The old QR now requests too much. Remove it even if the next notice fails.
      if (order.paymentMessageId) {
        await queuePaymentMessageCleanup(tx, order, 'removeOnly');
        await tx.order.update({ where: { id: orderId }, data: { paymentMessageId: null } });
      }
      if (order.status === 'EXPIRED' || order.status === 'CANCELLED' || !order.reservedUntil || order.reservedUntil <= new Date()) {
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
