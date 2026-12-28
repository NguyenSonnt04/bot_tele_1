import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, StockMode } from '@prisma/client';
import { isUUID } from 'class-validator';
import { randomBytes } from 'node:crypto';
import { salePrice, saleTerms } from '@bot/shared';
import { AuditService } from '../../common/audit/audit.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { invoiceDefault, paymentSettings } from '../payments/payment-settings';
import { queueNewOrderNotice } from '../telegram/shop-notices';
import { postWallet } from '../payments/wallet-ledger';
import { conflictsWithInventory } from '../suppliers/supplier-credentials';
import { assertNoReceiptForAdjustment } from '../payments/bank-reconciliation';
import { assertBotAccess } from '../../common/guards/bot-access';

const tokenPattern = /^botp_[A-Za-z0-9_-]{43}$/;
const keyPattern = /^[\w.:-]{1,150}$/;

export type PartnerPrincipal = {
  tokenId: bigint;
  id: bigint;
  name: string;
  botId: bigint;
  botUserId: bigint | null;
};

const linkedUser = { select: { pointsBalance: true } } as const;
const activeTokens = {
  where: { isActive: true }, orderBy: { id: 'desc' },
  select: { id: true, name: true, tokenPrefix: true, lastUsedAt: true, createdAt: true, expiresAt: true },
} as const;

type WalletOwner = Pick<PartnerPrincipal, 'id' | 'botId' | 'botUserId'>;

// Linked accounts always use the Telegram wallet, including when its balance is zero.
// The standalone balance is reserved for partners created without a Telegram user.
function currentBalance(row: { botUserId: bigint | null; walletBalanceVnd: bigint; botUser: { pointsBalance: bigint } | null }) {
  if (row.botUserId === null) return row.walletBalanceVnd;
  if (!row.botUser) throw new ConflictException('Không tìm thấy ví Telegram liên kết.');
  return row.botUser.pointsBalance;
}

function positiveId(value: string, label: string) {
  if (!/^[1-9]\d{0,17}$/.test(value ?? '')) throw new BadRequestException(`${label} không hợp lệ.`);
  return BigInt(value);
}

function amount(value: unknown, label: string, allowZero = false) {
  const raw = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d{1,18}$/.test(raw)) throw new BadRequestException(`${label} không hợp lệ.`);
  const parsed = BigInt(raw);
  if ((!allowZero && parsed <= 0n) || parsed > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new BadRequestException(`${label} không hợp lệ.`);
  }
  return parsed;
}

function quantity(value: unknown) {
  const parsed = amount(value, 'Số lượng');
  if (parsed > 100000n) throw new BadRequestException('Số lượng quá lớn.');
  return Number(parsed);
}

@Injectable()
export class PartnerService {
  constructor(
    private readonly db: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
  ) {}

  private rawToken() {
    return `botp_${randomBytes(32).toString('base64url')}`;
  }

  private tokenHash(token: string) {
    return this.crypto.hashCredential(token);
  }

  private async issueToken(tx: Prisma.TransactionClient, partnerId: bigint, telegram: boolean) {
    const token = this.rawToken();
    await tx.partnerApiToken.updateMany({
      where: { partnerId, isActive: true }, data: { isActive: false, tokenEncrypted: null },
    });
    const row = await tx.partnerApiToken.create({ data: {
      partnerId, name: telegram ? 'Token Telegram' : 'Token chính',
      tokenHash: this.tokenHash(token), tokenPrefix: token.slice(0, 12),
      tokenEncrypted: telegram ? this.crypto.encrypt(token) : null,
    } });
    return { token, tokenId: row.id };
  }

  async telegramCredentials(botId: bigint, botUserId: bigint, rotateTokenId?: bigint) {
    return this.db.$transaction(async tx => {
      // Lock the owner even before a partner row exists, then serialize with admin key changes.
      const [user] = await tx.$queryRaw<{ telegramId: bigint; balanceVnd: bigint }[]>`
        SELECT u.telegram_user_id AS "telegramId", u.points_balance AS "balanceVnd" FROM bot_users u JOIN bots b ON b.id = u.bot_id
        WHERE u.id = ${botUserId} AND u.bot_id = ${botId} AND NOT u.admin_blocked AND b.is_active
        FOR UPDATE OF u`;
      if (!user) return null;
      const [locked] = await tx.$queryRaw<{ id: bigint; isActive: boolean }[]>`
        SELECT id, is_active AS "isActive"
        FROM partner_accounts WHERE bot_user_id = ${botUserId} AND bot_id = ${botId} FOR UPDATE`;
      if ((locked && !locked.isActive) || (!locked && rotateTokenId !== undefined)) return null;
      const partner = locked ?? await tx.partnerAccount.create({
        data: { botId, botUserId, name: `Telegram ${user.telegramId} · ${randomBytes(4).toString('hex')}` },
      });
      const active = await tx.partnerApiToken.findFirst({
        where: { partnerId: partner.id, isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        orderBy: { id: 'desc' },
      });
      const wallet = { partnerId: partner.id, balanceVnd: user.balanceVnd };
      // Replaying an old confirmation must not invalidate a newer credential.
      if (active?.tokenEncrypted && active.id !== rotateTokenId) {
        return { ...wallet, token: this.crypto.decrypt(active.tokenEncrypted), tokenId: active.id, rotated: false };
      }
      const issued = await this.issueToken(tx, partner.id, true);
      await tx.auditLog.create({ data: {
        botId, action: active ? 'PARTNER_TOKEN_ROTATE' : 'PARTNER_TOKEN_CREATE',
        targetType: 'partner_accounts', targetId: String(partner.id), metadataRedacted: { botUserId: String(botUserId) },
      } });
      return { ...wallet, ...issued, rotated: !!active };
    });
  }

  async authenticate(authorization?: string, apiKey?: string): Promise<PartnerPrincipal> {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1] ?? apiKey?.trim();
    if (!token || !tokenPattern.test(token)) throw new UnauthorizedException('API token không hợp lệ.');
    const row = await this.db.partnerApiToken.findFirst({
      where: {
        tokenHash: this.tokenHash(token), isActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        partner: { isActive: true, bot: { isActive: true }, OR: [{ botUserId: null }, { botUser: { adminBlocked: false } }] },
      },
      select: { id: true, partner: { select: { id: true, name: true, botId: true, botUserId: true } } },
    });
    if (!row) throw new UnauthorizedException('API token không hợp lệ hoặc đã bị thu hồi.');
    await this.db.partnerApiToken.updateMany({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
    return { ...row.partner, tokenId: row.id };
  }

  async balance(partner: PartnerPrincipal) {
    const row = await this.db.partnerAccount.findUnique({
      where: { id: partner.id, botId: partner.botId, isActive: true, botUserId: partner.botUserId },
      select: { walletBalanceVnd: true, botUserId: true, botUser: linkedUser },
    });
    if (!row) throw new UnauthorizedException('Tài khoản đối tác không còn hoạt động.');
    return { walletId: String(partner.id), balanceVnd: currentBalance(row) };
  }

  private async lockWallet(tx: Prisma.TransactionClient, owner: WalletOwner) {
    // Match Telegram checkout and key rotation lock order: user, partner, then product.
    let sharedBalance: bigint | undefined;
    if (owner.botUserId !== null) {
      const [user] = await tx.$queryRaw<{ balance: bigint }[]>`
        SELECT points_balance AS balance FROM bot_users
        WHERE id = ${owner.botUserId} AND bot_id = ${owner.botId} AND NOT admin_blocked FOR UPDATE`;
      if (!user) throw new ConflictException('Ví Telegram hiện không khả dụng.');
      sharedBalance = user.balance;
    }
    const [account] = await tx.$queryRaw<{ balance: bigint; botUserId: bigint | null }[]>`
      SELECT wallet_balance_vnd AS balance, bot_user_id AS "botUserId" FROM partner_accounts
      WHERE id = ${owner.id} AND bot_id = ${owner.botId} AND is_active FOR UPDATE`;
    if (!account || account.botUserId !== owner.botUserId) throw new ConflictException('Tài khoản API hiện không khả dụng.');
    return sharedBalance ?? account.balance;
  }

  private async changeBalance(tx: Prisma.TransactionClient, owner: WalletOwner, delta: bigint) {
    if (owner.botUserId !== null) {
      const user = await tx.botUser.update({
        where: { id: owner.botUserId, botId: owner.botId },
        data: { pointsBalance: { increment: delta } }, select: { pointsBalance: true },
      });
      return user.pointsBalance;
    }
    const account = await tx.partnerAccount.update({
      where: { id: owner.id, botId: owner.botId, botUserId: null },
      data: { walletBalanceVnd: { increment: delta } }, select: { walletBalanceVnd: true },
    });
    return account.walletBalanceVnd;
  }

  private productWhere(partner: PartnerPrincipal, id?: bigint): Prisma.ProductWhereInput {
    return {
      botId: partner.botId, ...(id ? { id } : {}), isActive: true, isArchived: false,
      stockMode: StockMode.ACCOUNT_POOL, priceVnd: { gt: 0 },
      OR: [{ categoryId: null }, { category: { isActive: true } }],
    };
  }

  private productPrice(product: { priceVnd: bigint; settingsJson: Prisma.JsonValue }, quantity?: number) {
    const terms = saleTerms(product, null);
    if (quantity !== undefined && quantity < terms.minQuantity) throw new ConflictException(`Số lượng tối thiểu là ${terms.minQuantity}.`);
    return { terms, unitPriceVnd: salePrice(terms, quantity ?? terms.minQuantity) };
  }

  async products(partner: PartnerPrincipal) {
    const rows = await this.db.product.findMany({
      where: this.productWhere(partner), orderBy: [{ isFeatured: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, description: true, priceVnd: true, availableCount: true, settingsJson: true, maxQuantityPerOrder: true },
    });
    return {
      products: rows.map(product => {
        const { terms, unitPriceVnd } = this.productPrice(product);
        return {
          id: String(product.id), name: product.name, description: product.description,
          price: unitPriceVnd, stock: product.availableCount, min_quantity: terms.minQuantity,
          maxQuantity: product.maxQuantityPerOrder,
        };
      }),
    };
  }

  async product(partner: PartnerPrincipal, sku: string) {
    const id = positiveId(sku, 'Mã sản phẩm');
    const row = await this.db.product.findFirst({
      where: this.productWhere(partner, id),
      select: { id: true, name: true, description: true, priceVnd: true, availableCount: true, settingsJson: true, maxQuantityPerOrder: true },
    });
    if (!row) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const { terms, unitPriceVnd } = this.productPrice(row);
    return {
      id: String(row.id), name: row.name, description: row.description,
      price: unitPriceVnd, stock: row.availableCount, min_quantity: terms.minQuantity,
      maxQuantity: row.maxQuantityPerOrder,
    };
  }

  async stock(partner: PartnerPrincipal, sku: string) {
    const row = await this.db.product.findFirst({
      where: this.productWhere(partner, positiveId(sku, 'Mã sản phẩm')),
      select: { id: true, priceVnd: true, availableCount: true, settingsJson: true },
    });
    if (!row) throw new NotFoundException('Không tìm thấy sản phẩm.');
    return { available: row.availableCount, unitCostVnd: this.productPrice(row).unitPriceVnd, earliestExpiresAt: null };
  }

  async order(partner: PartnerPrincipal, input: {
    sku?: unknown; quantity?: unknown; walletId?: unknown; customerReference?: unknown;
    idempotencyKey?: unknown; maxTotalCostVnd?: unknown; minRemainingMinutes?: unknown;
  }) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Cần gửi nội dung đơn dạng JSON.');
    const sku = typeof input.sku === 'string' ? input.sku.trim() : '';
    const requestKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
    if (!sku || !keyPattern.test(requestKey)) throw new BadRequestException('sku và idempotencyKey là bắt buộc.');
    if (String(input.walletId ?? '') !== String(partner.id)) throw new ConflictException('Mã ví không thuộc tài khoản đối tác.');
    const qty = quantity(input.quantity);
    const maxCost = amount(input.maxTotalCostVnd, 'maxTotalCostVnd');
    const minMinutes = input.minRemainingMinutes == null ? 0 : Number(input.minRemainingMinutes);
    if (!Number.isSafeInteger(minMinutes) || minMinutes < 0 || minMinutes > 5256000) {
      throw new BadRequestException('minRemainingMinutes không hợp lệ.');
    }
    if (minMinutes > 0) throw new ConflictException('Sản phẩm API hiện chưa cung cấp hạn dùng từng tài khoản.');
    const customerReference = input.customerReference == null ? null : String(input.customerReference).trim();
    if (customerReference && (customerReference.length > 150 || /[\r\n]/.test(customerReference))) {
      throw new BadRequestException('customerReference không hợp lệ.');
    }

    return this.db.$transaction(async tx => {
      const [bot] = await tx.$queryRaw<{ settings: Prisma.JsonValue }[]>`
        SELECT payment_settings_json AS settings FROM bots WHERE id = ${partner.botId} AND is_active FOR SHARE`;
      if (!bot) throw new UnauthorizedException('Shop đã ngừng hoạt động.');
      const balance = await this.lockWallet(tx, partner);
      // A queued order may have waited for an administrator or the owner to revoke the key.
      if (!await tx.partnerApiToken.findFirst({
        where: { id: partner.tokenId, partnerId: partner.id, isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        select: { id: true },
      })) throw new UnauthorizedException('API token không còn hiệu lực.');
      const existing = await tx.partnerOrder.findUnique({
        where: { partnerId_idempotencyKey: { partnerId: partner.id, idempotencyKey: requestKey } },
      });
      if (existing) {
        if (existing.sku !== sku || existing.quantity !== qty || existing.customerReference !== customerReference || existing.totalVnd > maxCost) {
          throw new ConflictException('idempotencyKey đã được dùng cho yêu cầu khác.');
        }
        return this.issuedOrder(tx, partner, existing.id);
      }

      if (partner.botUserId !== null && !paymentSettings(bot.settings, invoiceDefault()).walletEnabled) {
        throw new ConflictException('Thanh toán bằng số dư hiện đang tạm dừng.');
      }
      const productId = positiveId(sku, 'Mã sản phẩm');
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} AND bot_id = ${partner.botId} FOR UPDATE`;
      const product = await tx.product.findFirst({ where: this.productWhere(partner, productId), select: {
        id: true, name: true, priceVnd: true, settingsJson: true, availableCount: true, maxQuantityPerOrder: true,
      } });
      if (!product) throw new NotFoundException('Không tìm thấy sản phẩm hoặc sản phẩm đã tạm dừng.');
      if (qty > product.maxQuantityPerOrder) throw new BadRequestException(`Số lượng tối đa mỗi đơn là ${product.maxQuantityPerOrder}.`);
      const { unitPriceVnd } = this.productPrice(product, qty);
      const totalVnd = unitPriceVnd * BigInt(qty);
      if (totalVnd > maxCost) throw new ConflictException('Giá bán vượt maxTotalCostVnd.');

      if (balance < totalVnd) throw new ConflictException('Số dư ví không đủ.');

      const picked = await tx.$queryRaw<{ id: bigint }[]>(Prisma.sql`
        SELECT id FROM product_accounts
        WHERE bot_id = ${partner.botId} AND product_id = ${product.id} AND status = 'AVAILABLE'
          AND order_id IS NULL AND partner_order_id IS NULL AND sold_at IS NULL
          AND replaced_from_id IS NULL AND reserved_until IS NULL
        ORDER BY id ASC LIMIT ${qty} FOR UPDATE SKIP LOCKED
      `);
      if (picked.length < qty) throw new ConflictException('Tồn kho không đủ.');

      const orderCode = `PA${partner.id}${randomBytes(6).toString('hex').toUpperCase()}`;
      const order = await tx.partnerOrder.create({ data: {
        partnerId: partner.id, productId: product.id, orderCode, customerReference,
        idempotencyKey: requestKey, sku, quantity: qty, unitPriceVnd, totalVnd,
      } });
      const accountIds = picked.map(row => row.id);
      await tx.productAccount.updateMany({ where: { id: { in: accountIds }, status: 'AVAILABLE' }, data: {
        status: 'SOLD', partnerOrderId: order.id, soldAt: new Date(), reservedUntil: null,
      } });
      const balanceAfterVnd = await this.changeBalance(tx, partner, -totalVnd);
      await postWallet(tx, { botId: partner.botId, userId: partner.botUserId, partnerId: partner.id,
        kind: 'PARTNER_PURCHASE', partnerOrderId: order.id, delta: -totalVnd, after: balanceAfterVnd,
        key: `partner/${partner.id}/${requestKey}`, reason: 'Mua hàng API đối tác' });
      await tx.partnerWalletEntry.create({ data: {
        partnerId: partner.id, orderId: order.id, kind: 'DEBIT', amountVnd: -totalVnd,
        balanceAfterVnd, reference: orderCode, note: `Mua ${qty} sản phẩm ${sku}`,
      } });
      await queueNewOrderNotice(tx, {
        ...order, botId: partner.botId, botUserId: partner.botUserId, partnerName: partner.name,
      }, product.name);
      return this.issuedOrder(tx, partner, order.id);
    });
  }

  async getOrderByKey(partner: PartnerPrincipal, idempotencyKey: string) {
    if (!keyPattern.test(idempotencyKey)) throw new BadRequestException('Mã yêu cầu không hợp lệ.');
    const order = await this.db.partnerOrder.findUnique({
      where: { partnerId_idempotencyKey: { partnerId: partner.id, idempotencyKey } },
      select: { id: true, sku: true, quantity: true, idempotencyKey: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn API.');
    return {
      ...await this.issuedOrder(this.db, partner, order.id),
      idempotencyKey: order.idempotencyKey, sku: order.sku, quantity: order.quantity,
    };
  }

  async getOrder(partner: PartnerPrincipal, orderCode: string) {
    const order = await this.db.partnerOrder.findFirst({ where: { partnerId: partner.id, orderCode }, select: { id: true } });
    if (!order) throw new NotFoundException('Không tìm thấy đơn API.');
    return this.issuedOrder(this.db, partner, order.id);
  }

  // Apply the same proof and ownership checks before every disclosure. A
  // retry must not decrypt an incomplete, quarantined or cross-shop batch.
  private async issuedOrder(tx: Prisma.TransactionClient, partner: PartnerPrincipal, id: bigint) {
    const order = await tx.partnerOrder.findFirst({
      where: { id, partnerId: partner.id, partner: { botId: partner.botId, isActive: true },
        product: { botId: partner.botId } },
      include: { ledger: { select: { kind: true, amountVnd: true, partnerId: true } },
        accounts: { orderBy: { id: 'asc' }, select: { id: true, productId: true, botId: true, orderId: true,
          soldAt: true, replacedFromId: true, status: true, credentialHash: true, credentialEncrypted: true } } },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn API.');
    if (order.status !== 'COMPLETED' || order.quantity <= 0 || order.totalVnd <= 0n ||
        order.totalVnd !== order.unitPriceVnd * BigInt(order.quantity) || order.ledger?.partnerId !== partner.id ||
        order.ledger.kind !== 'DEBIT' || order.ledger.amountVnd !== -order.totalVnd ||
        order.accounts.length !== order.quantity || order.accounts.some(a => a.botId !== partner.botId ||
          a.productId !== order.productId || a.orderId || a.replacedFromId || !a.soldAt || a.status !== 'SOLD') ||
        await conflictsWithInventory(tx, order.accounts.map(a => a.credentialHash), order.accounts.map(a => a.id))) {
      throw new ConflictException('Đơn API thiếu chứng từ ghi nợ hoặc hàng đã cấp không khớp. Cần đối soát.');
    }
    return {
      orderId: order.orderCode, costVnd: order.totalVnd, status: order.status,
      items: order.accounts.map(account => ({ content: this.crypto.decrypt(account.credentialEncrypted), expiresAt: null })),
    };
  }

  async createPartner(botId: bigint, name: string, actorId: bigint, initialBalanceVnd = 0n) {
    const clean = name.trim();
    if (!clean || clean.length > 100) throw new BadRequestException('Tên đối tác không hợp lệ.');
    if (initialBalanceVnd < 0n || initialBalanceVnd > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadRequestException('Số dư khởi tạo không hợp lệ.');
    const partner = await this.db.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, ['OWNER']);
      const created = await tx.partnerAccount.create({ data: { botId, name: clean, walletBalanceVnd: initialBalanceVnd }, include: { botUser: linkedUser } });
      if (initialBalanceVnd > 0n) await postWallet(tx, { botId, partnerId: created.id, kind: 'OPENING', actorId,
        delta: initialBalanceVnd, after: initialBalanceVnd, key: `partner-opening/${created.id}`,
        reason: 'Số dư khởi tạo đối tác', evidence: `PARTNER_CREATE/${created.id}` });
      const apiToken = await this.issueToken(tx, created.id, false);
      if (initialBalanceVnd > 0n) await tx.partnerWalletEntry.create({ data: {
        partnerId: created.id, kind: 'TOPUP', amountVnd: initialBalanceVnd, balanceAfterVnd: initialBalanceVnd,
        reference: `initial:${apiToken.tokenId}`, note: 'Số dư khởi tạo',
      } });
      return { created, apiToken };
    });
    await this.audit.log({ actorId, botId, action: 'PARTNER_CREATE', targetType: 'partner_accounts', targetId: partner.created.id });
    return { partner: this.adminPartner(partner.created), token: partner.apiToken.token };
  }

  async listPartners(botId: bigint) {
    const rows = await this.db.partnerAccount.findMany({ where: { botId }, orderBy: { id: 'desc' }, include: {
      botUser: linkedUser,
      tokens: activeTokens,
    } });
    return rows.map(row => ({ ...this.adminPartner(row), tokens: row.tokens }));
  }

  async partnerDetail(botId: bigint, id: bigint) {
    const row = await this.db.partnerAccount.findUnique({
      where: { id, botId },
      include: {
        bot: { select: { isActive: true } },
        botUser: { select: {
          pointsBalance: true, telegramUserId: true, username: true, firstName: true, lastName: true, adminBlocked: true,
        } },
        tokens: activeTokens,
        _count: { select: { orders: true } },
        ledger: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 5,
          select: { id: true, amountVnd: true, note: true, createdAt: true, order: { select: { orderCode: true } } },
        },
      },
    });
    if (!row) throw new NotFoundException('Không tìm thấy đối tác của bot này.');
    const user = row.botUser;
    const [spending, activity] = await Promise.all([
      this.db.partnerOrder.aggregate({ where: { partnerId: id, status: 'COMPLETED' }, _sum: { totalVnd: true } }),
      this.db.partnerApiToken.aggregate({ where: { partnerId: id }, _max: { lastUsedAt: true } }),
    ]);
    return {
      ...this.adminPartner(row), tokens: row.tokens, orderCount: row._count.orders, entries: row.ledger,
      spentVnd: spending._sum.totalVnd ?? 0n, lastUsedAt: activity._max.lastUsedAt, botActive: row.bot.isActive,
      telegram: user ? {
        id: String(user.telegramUserId), username: user.username, adminBlocked: user.adminBlocked,
        fullName: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || null,
      } : null,
    };
  }

  async listOrders(partnerId: bigint) {
    return this.db.partnerOrder.findMany({
      where: { partnerId }, orderBy: { id: 'desc' }, take: 100,
      select: { orderCode: true, sku: true, quantity: true, unitPriceVnd: true, totalVnd: true, status: true, customerReference: true, createdAt: true },
    });
  }

  topUp(id: bigint, actorId: bigint, amountVnd: bigint, note: string | undefined, requestId: string,
    expectedBalanceVnd?: bigint, evidence?: string) {
    return this.applyAdjustment(id, actorId, amountVnd, note?.trim() || null,
      { direction: 'CREDIT', requestId, expectedBalanceVnd, evidence });
  }

  adjustWallet(id: bigint, actorId: bigint, input: {
    direction: 'CREDIT' | 'DEBIT'; amountVnd: bigint; note: string; expectedBalanceVnd: bigint; requestId: string;
    kind?: 'GIFT' | 'ADJUSTMENT'; evidence: string;
  }) {
    const note = input.note.trim();
    if (!note || note.length > 200) throw new BadRequestException('Nhập lý do điều chỉnh từ 1 đến 200 ký tự.');
    return this.applyAdjustment(id, actorId, input.amountVnd, note, input);
  }

  private async applyAdjustment(id: bigint, actorId: bigint, amountVnd: bigint, note: string | null,
    adjustment: { direction: 'CREDIT' | 'DEBIT'; expectedBalanceVnd?: bigint; requestId: string;
      kind?: 'GIFT' | 'ADJUSTMENT'; evidence?: string }) {
    const limit = BigInt(Number.MAX_SAFE_INTEGER);
    if (amountVnd <= 0n || amountVnd > limit) throw new BadRequestException('Số tiền không hợp lệ.');
    if (!isUUID(adjustment.requestId, '4')) throw new BadRequestException('Mã yêu cầu điều chỉnh ví phải là UUID v4.');
    const delta = adjustment.direction === 'DEBIT' ? -amountVnd : amountVnd;
    const evidence = adjustment.evidence?.trim(), kind = adjustment.kind ?? 'ADJUSTMENT';
    if (adjustment.expectedBalanceVnd === undefined || adjustment.expectedBalanceVnd < 0n ||
      !note || note.length > 200 || !evidence || evidence.length < 3 || evidence.length > 100 ||
      /[\p{C}]/u.test(note + evidence) || (kind !== 'ADJUSTMENT' && !(kind === 'GIFT' && delta > 0n))) {
      throw new BadRequestException('Cần số dư dự kiến, lý do và mã chứng từ điều chỉnh hợp lệ.');
    }
    const key = 'admin/' + adjustment.requestId.toLowerCase();
    const reference = `admin:${actorId}:${adjustment.requestId.toLowerCase()}`;
    return this.db.$transaction(async tx => {
      const owner = await tx.partnerAccount.findUnique({ where: { id, isActive: true }, select: { id: true, botId: true, botUserId: true } });
      if (!owner) throw new NotFoundException('Không tìm thấy đối tác.');
      await assertBotAccess(tx, actorId, owner.botId, ['OWNER']);
      // Match bot deletion lock order before touching either kind of wallet.
      await tx.$queryRaw`SELECT id FROM bots WHERE id = ${owner.botId} FOR KEY SHARE`;
      const before = await this.lockWallet(tx, owner);
      // The wallet lock serializes retries even when other transactions restore the original balance.
      const previous = await tx.partnerWalletEntry.findFirst({ where: { partnerId: id, reference } });
      if (previous) {
        const [posting] = await tx.$queryRaw<{ evidence: string; kind: string }[]>`
          SELECT evidence, kind FROM wallet_ledger WHERE bot_id = ${owner.botId} AND request_key = ${key}`;
        if (posting && (posting.evidence !== evidence || posting.kind !== kind)) {
          throw new ConflictException('Chứng từ của yêu cầu đã thay đổi.');
        }
        if (previous.amountVnd !== delta || previous.note !== note ||
            (adjustment.expectedBalanceVnd !== undefined && previous.balanceAfterVnd !== adjustment.expectedBalanceVnd + delta)) {
          throw new ConflictException('Mã yêu cầu đã được sử dụng. Kiểm tra lịch sử ví trước khi tạo yêu cầu mới.');
        }
        return this.adminPartner(await tx.partnerAccount.findUniqueOrThrow({ where: { id }, include: { botUser: linkedUser } }));
      }
      if (adjustment.expectedBalanceVnd !== undefined && before !== adjustment.expectedBalanceVnd) {
        throw new ConflictException('Số dư đã thay đổi. Vui lòng mở lại hộp điều chỉnh để kiểm tra.');
      }
      if (before + delta < 0n) throw new ConflictException('Số tiền trừ vượt quá số dư ví.');
      if (before + delta > limit) throw new ConflictException('Số dư sau khi cộng vượt giới hạn cho phép.');
      if (delta > 0n && owner.botUserId !== null) {
        await assertNoReceiptForAdjustment(tx, owner.botId, owner.botUserId, delta, evidence);
      }
      const balanceAfterVnd = await this.changeBalance(tx, owner, delta);
      await postWallet(tx, { botId: owner.botId, userId: owner.botUserId, partnerId: id, kind, actorId,
        key, reason: note, evidence, delta, after: balanceAfterVnd });
      const entry = await tx.partnerWalletEntry.create({ data: {
        partnerId: id, kind: delta < 0n ? 'ADJUSTMENT' : 'TOPUP', amountVnd: delta, balanceAfterVnd, note, reference,
      } });
      await tx.auditLog.create({ data: {
        actorId, botId: owner.botId, action: delta < 0n ? 'PARTNER_WALLET_DEDUCT' : 'PARTNER_WALLET_TOPUP',
        targetType: 'partner_accounts', targetId: String(id), metadataRedacted: {
          walletEntryId: String(entry.id), amountVnd: String(delta), balanceBeforeVnd: String(before),
          balanceAfterVnd: String(balanceAfterVnd), sharedWallet: owner.botUserId !== null,
        },
      } });
      const updated = await tx.partnerAccount.findUniqueOrThrow({ where: { id }, include: { botUser: linkedUser } });
      return this.adminPartner(updated);
    });
  }

  async rotateToken(id: bigint, actorId: bigint) {
    const result = await this.db.$transaction(async tx => {
      const [partner] = await tx.$queryRaw<{ botId: bigint; botUserId: bigint | null }[]>`
        SELECT bot_id AS "botId", bot_user_id AS "botUserId" FROM partner_accounts WHERE id = ${id} AND is_active FOR UPDATE`;
      if (!partner) throw new NotFoundException('Không tìm thấy đối tác đang hoạt động.');
      const issued = await this.issueToken(tx, id, partner.botUserId !== null);
      return { botId: partner.botId, token: issued.token };
    });
    await this.audit.log({ actorId, botId: result.botId, action: 'PARTNER_TOKEN_ROTATE', targetType: 'partner_accounts', targetId: id });
    return { token: result.token };
  }

  async setActive(id: bigint, actorId: bigint, isActive: boolean) {
    const partner = await this.db.partnerAccount.findUnique({ where: { id }, select: { botId: true } });
    if (!partner) throw new NotFoundException('Không tìm thấy đối tác.');
    const updated = await this.db.$transaction(async tx => {
      const row = await tx.partnerAccount.update({ where: { id }, data: { isActive }, include: { botUser: linkedUser } });
      if (!isActive) await tx.partnerApiToken.updateMany({ where: { partnerId: id }, data: { isActive: false, tokenEncrypted: null } });
      return row;
    });
    await this.audit.log({ actorId, botId: partner.botId, action: isActive ? 'PARTNER_ENABLE' : 'PARTNER_DISABLE', targetType: 'partner_accounts', targetId: id });
    return this.adminPartner(updated);
  }

  private adminPartner(row: Prisma.PartnerAccountGetPayload<{ include: { botUser: typeof linkedUser } }>) {
    return {
      id: row.id, botId: row.botId, name: row.name, walletBalanceVnd: currentBalance(row),
      sharedWallet: row.botUserId !== null, legacyBalanceVnd: row.botUserId !== null ? row.walletBalanceVnd : 0n,
      isActive: row.isActive, createdAt: row.createdAt, updatedAt: row.updatedAt,
    };
  }
}
