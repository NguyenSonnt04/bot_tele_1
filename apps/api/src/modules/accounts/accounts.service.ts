import { assertBotAccess, hasBotAccess, inventoryRoles, supportRoles } from '../../common/guards/bot-access';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AccountStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { PlanService } from '../../common/plan/plan.service';
import { ProductsService } from '../products/products.service';
import { conflictsWithInventory, lockCredentialHashes, supplierCredentialHash } from '../suppliers/supplier-credentials';
import type { RestockOptionsDto } from '../products/restock-options.dto';
import { abortDuplicateBatch, duplicateRules, filterImportRows, type ImportOptions } from './import-duplicates';

const inventoryStatuses: AccountStatus[] = ['AVAILABLE', 'RESERVED'];

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly productsService: ProductsService,
    @Optional() private readonly planService?: PlanService,
  ) {}

  private async assertLocalImport(tx: Prisma.TransactionClient, productId: bigint) {
    const [product] = await tx.$queryRaw<{ stockMode: string }[]>`SELECT stock_mode AS "stockMode" FROM products WHERE id = ${productId} FOR UPDATE`;
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    if (product.stockMode === 'SUPPLIER_API') throw new BadRequestException('Sản phẩm API lấy hàng khi có đơn thanh toán.');
    return product.stockMode;
  }

  async listForProduct(actorId: bigint, params: {
    productId: bigint;
    status?: AccountStatus;
    search?: string;
    page?: number;
    pageSize?: number;
  }) {
    const product = await this.prisma.product.findUnique({
      where: { id: params.productId },
      select: {
        id: true,
        botId: true,
        name: true,
        stockMode: true,
        availableCount: true,
        reservedCount: true,
        soldCount: true,
        warrantyReplacedCount: true,
        defectiveCount: true,
      },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    await assertBotAccess(this.prisma, actorId, product.botId, inventoryRoles);
    const canViewSold = await hasBotAccess(this.prisma, actorId, product.botId, supportRoles);

    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));

    const where: Prisma.ProductAccountWhereInput = {
      productId: params.productId,
      ...(params.status ? { status: params.status } : {}),
      ...(params.search?.trim()
        ? {
            // Legacy search hints can contain a whole key. Prevent probing sold inventory.
            ...(!canViewSold ? { AND: { status: { in: inventoryStatuses } } } : {}),
            searchHint: {
              contains: params.search.trim().toLowerCase(),
              mode: 'insensitive',
            },
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.productAccount.count({ where }),
      this.prisma.productAccount.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          status: true,
          credentialEncrypted: true,
          orderId: true,
          partnerOrderId: true,
          replacedFromId: true,
          reservedUntil: true,
          defectReason: true,
          createdAt: true,
          soldAt: true,
          order: { select: { id: true, orderCode: true } },
        },
      }),
    ]);

    const items = rows.map((row) => {
      const plain = this.crypto.decrypt(row.credentialEncrypted);
      return {
        id: row.id,
        status: row.status,
        canReveal: canViewSold || inventoryStatuses.includes(row.status),
        canDelete: row.status === 'AVAILABLE' && !row.orderId && !row.partnerOrderId &&
          !row.soldAt && !row.replacedFromId && !row.reservedUntil,
        maskedCredential: this.crypto.maskCredential(plain),
        orderId: row.orderId,
        orderCode: row.order?.orderCode ?? null,
        reservedUntil: row.reservedUntil,
        defectReason: row.defectReason,
        createdAt: row.createdAt,
        soldAt: row.soldAt,
      };
    });

    const totalAll =
      product.availableCount +
      product.reservedCount +
      product.soldCount +
      product.warrantyReplacedCount +
      product.defectiveCount;

    return {
      product: {
        id: product.id,
        botId: product.botId,
        name: product.name,
        stockMode: product.stockMode,
      },
      canViewSold,
      summary: {
        available: product.availableCount,
        reserved: product.reservedCount,
        sold: product.soldCount,
        warrantyReplaced: product.warrantyReplacedCount,
        defective: product.defectiveCount,
        total: totalAll,
      },
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
      items,
    };
  }

  private async importRules(dto: ImportOptions, actorId: bigint, botId: bigint) {
    const allowed = this.planService ? await this.planService.hasFeature(actorId, 'duplicateCheck') : true;
    const rules = duplicateRules(dto, allowed);
    // Derived comparisons must not reveal information about inaccessible sold records.
    if (rules?.duplicateScope === 'SOLD' || (rules?.duplicateScope === 'ALL' &&
        (rules.duplicateCriterion !== 'FULL' || !rules.duplicateCaseSensitive))) {
      await assertBotAccess(this.prisma, actorId, botId, supportRoles);
    }
    return rules;
  }

  async addSingle(
    productId: bigint,
    dto: RestockOptionsDto & ImportOptions & { credential: string },
    actorId: bigint,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    await assertBotAccess(this.prisma, actorId, product.botId, inventoryRoles);

    const normalized = this.crypto.normalizeCredential(dto.credential);
    if (!normalized) {
      throw new BadRequestException('Nội dung tài khoản không được để trống');
    }

    const rules = await this.importRules(dto, actorId, product.botId);
    const { account, notice } = await this.prisma.$transaction(async tx => {
      const mode = await this.assertLocalImport(tx, productId);
      const hash = supplierCredentialHash(this.crypto, normalized);
      if (mode !== 'INFINITE') await lockCredentialHashes(tx, [hash]);
      const accepted = await filterImportRows(tx, this.crypto, productId, [normalized], rules, mode !== 'INFINITE');
      if (!accepted.length) {
        throw new BadRequestException('Tài khoản này đã tồn tại trong kho hoặc trùng với hàng bán riêng.');
      }
      const account = await tx.productAccount.create({
        data: {
          botId: product.botId,
          productId,
          credentialEncrypted: this.crypto.encrypt(normalized),
          credentialHash: hash,
          searchHint: this.crypto.extractSearchHint(normalized),
          status: AccountStatus.AVAILABLE,
        },
        select: { id: true, status: true, createdAt: true },
      });
      const notice = await this.productsService.queueRestock(tx, productId, actorId, dto, 1);
      return { account, notice };
    }, { timeout: 120_000 });

    await this.audit.log({
      actorId,
      botId: product.botId,
      action: 'ACCOUNT_ADD_SINGLE',
      targetType: 'product_accounts',
      targetId: account.id,
      metadataRedacted: { productId: Number(productId) },
    });

    return {
      added: 1,
      skippedDuplicates: 0,
      skippedEmpty: 0,
      notifyQueued: notice.queuedCount > 0,
      notifyQueuedCount: notice.queuedCount,
      channelQueued: notice.channelQueued,
      warning: notice.warning,
      message: ['Đã thêm 1 tài khoản mới vào kho.', notice.message].join(' ').trim(),
      account,
    };
  }

  async addBulk(
    productId: bigint,
    dto: RestockOptionsDto & ImportOptions & { rawText: string },
    actorId: bigint,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    await assertBotAccess(this.prisma, actorId, product.botId, inventoryRoles);

    const rules = await this.importRules(dto, actorId, product.botId);
    const parsed = this.crypto.parseBulkLines(dto.rawText, Boolean(rules) || product.stockMode !== 'INFINITE');
    if (rules?.duplicateAction === 'ABORT' && parsed.intraBatchDuplicateCount) abortDuplicateBatch();

    if (parsed.uniqueLines.length === 0) {
      return {
        added: 0,
        skippedDuplicates: parsed.intraBatchDuplicateCount,
        skippedEmpty: parsed.emptyCount,
        notifyQueued: false,
        notifyQueuedCount: 0,
        channelQueued: false,
        warning: false,
        message: `Đã thêm thành công 0 tài khoản, bỏ qua ${parsed.intraBatchDuplicateCount} dòng trùng và ${parsed.emptyCount} dòng rỗng`,
      };
    }

    let totalDuplicates = parsed.intraBatchDuplicateCount;
    let totalAdded = 0;

    const notice = await this.prisma.$transaction(async tx => {
      const mode = await this.assertLocalImport(tx, productId);
      const accepted = await filterImportRows(tx, this.crypto, productId, parsed.uniqueLines, rules, mode !== 'INFINITE', parsed.lineNumbers);
      totalDuplicates += parsed.uniqueLines.length - accepted.length;
      if (rules?.duplicateAction === 'ABORT' && totalDuplicates) abortDuplicateBatch();
      const toInsert = accepted.map(({ line, hash }) => ({
        encrypted: this.crypto.encrypt(line),
        hash,
        hint: this.crypto.extractSearchHint(line),
      }));
      if (toInsert.length) {
        // One statement lets the AFTER INSERT guard acquire ordered locks only
        // after encryption and stock counter work. Never hold all buckets for
        // the duration of a large import, blocking unrelated supplier orders.
        const hashes = toInsert.map(row => row.hash);
        try {
          totalAdded = await tx.$executeRaw`
            INSERT INTO product_accounts (bot_id, product_id, credential_encrypted, credential_hash, search_hint, updated_at)
            SELECT ${product.botId}, ${productId}, encrypted, hash, hint, CURRENT_TIMESTAMP
            FROM unnest(${toInsert.map(row => row.encrypted)}::text[], ${hashes}::text[],
              ${toInsert.map(row => row.hint)}::text[]) AS batch(encrypted, hash, hint)
          `;
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.meta?.code === '23505') {
            throw new BadRequestException('Tài khoản vừa trùng với hàng bán riêng. Hãy kiểm tra và nhập lại lô.');
          }
          throw error;
        }
        if (mode !== 'INFINITE') {
          // Repeat the check under lock even during rollout before triggers are installed.
          await lockCredentialHashes(tx, hashes);
          const [conflict] = await tx.$queryRaw<{ found: number }[]>`
            SELECT 1 AS found FROM product_accounts a JOIN products p ON p.id = a.product_id
            WHERE a.credential_hash = ANY(${hashes}::text[])
              AND (p.stock_mode <> 'INFINITE' OR a.status <> 'AVAILABLE' OR a.sold_at IS NOT NULL)
            GROUP BY a.credential_hash HAVING count(*) > 1 LIMIT 1
          `;
          if (conflict) throw new BadRequestException('Tài khoản trùng với hàng bán riêng.');
        }
      }
      return this.productsService.queueRestock(tx, productId, actorId, dto, totalAdded);
    }, { timeout: 120_000 });

    await this.audit.log({
      actorId,
      botId: product.botId,
      action: 'ACCOUNT_BULK_IMPORT',
      targetType: 'products',
      targetId: productId,
      metadataRedacted: {
        added: totalAdded,
        skippedDuplicates: totalDuplicates,
        skippedEmpty: parsed.emptyCount,
      },
    });

    return {
      added: totalAdded,
      skippedDuplicates: totalDuplicates,
      skippedEmpty: parsed.emptyCount,
      notifyQueued: notice.queuedCount > 0,
      notifyQueuedCount: notice.queuedCount,
      channelQueued: notice.channelQueued,
      warning: notice.warning,
      message: [`Đã thêm thành công ${totalAdded} tài khoản, bỏ qua ${totalDuplicates} dòng trùng và ${parsed.emptyCount} dòng rỗng.`, notice.message].join(' ').trim(),
    };
  }

  async reveal(accountId: bigint, actorId: bigint, ipAddress?: string) {
    const [account] = await this.revealMany(undefined, [accountId], actorId, ipAddress);
    return account;
  }

  async revealMany(productId: bigint | undefined, ids: bigint[], actorId: bigint, ipAddress?: string) {
    return this.prisma.$transaction(async tx => {
      const accounts = await tx.$queryRaw<{
        id: bigint; botId: bigint; productId: bigint; status: AccountStatus; credentialEncrypted: string;
      }[]>`
        SELECT id, bot_id AS "botId", product_id AS "productId", status::text AS status,
               credential_encrypted AS "credentialEncrypted"
        FROM product_accounts WHERE id IN (${Prisma.join(ids)})
        ${productId === undefined ? Prisma.empty : Prisma.sql`AND product_id = ${productId}`}
        ORDER BY id FOR SHARE
      `;
      const botId = accounts[0]?.botId;
      if (!botId || accounts.length !== ids.length || accounts.some(row => row.botId !== botId)) {
        throw new NotFoundException('Không tìm thấy tài khoản trong kho này.');
      }
      // Check current statuses under the same lock before decrypting any row.
      if (accounts.some(row => inventoryStatuses.includes(row.status))) {
        await assertBotAccess(tx, actorId, botId, inventoryRoles);
      }
      if (accounts.some(row => !inventoryStatuses.includes(row.status))) {
        await assertBotAccess(tx, actorId, botId, supportRoles);
      }
      await tx.auditLog.createMany({
        data: accounts.map(account => ({
          actorId, botId, action: 'ACCOUNT_REVEAL', targetType: 'product_accounts',
          targetId: String(account.id), metadataRedacted: { productId: String(account.productId), status: account.status },
          ipAddress,
        })),
      });
      return accounts.map(account => ({
        id: account.id,
        status: account.status,
        credential: this.crypto.decrypt(account.credentialEncrypted),
      }));
    });
  }

  async updateCredential(
    accountId: bigint,
    newCredential: string,
    actorId: bigint,
  ) {
    const account = await this.prisma.productAccount.findUnique({
      where: { id: accountId },
    });
    if (!account) throw new NotFoundException('Không tìm thấy tài khoản');
    await assertBotAccess(this.prisma, actorId, account.botId, inventoryRoles);

    if (account.status !== AccountStatus.AVAILABLE) {
      throw new BadRequestException(
        `Không thể sửa nội dung tài khoản ở trạng thái ${account.status}`,
      );
    }

    const normalized = this.crypto.normalizeCredential(newCredential);
    if (!normalized) {
      throw new BadRequestException('Nội dung tài khoản không được để trống');
    }

    const updated = await this.prisma.$transaction(async tx => {
      const mode = await this.assertLocalImport(tx, account.productId);
      const hash = supplierCredentialHash(this.crypto, normalized);
      if (mode !== 'INFINITE') {
        await lockCredentialHashes(tx, [hash]);
        if (await conflictsWithInventory(tx, [hash], [account.id])) throw new BadRequestException('Tài khoản trùng với hàng bán riêng.');
      }
      const duplicate = await tx.productAccount.findFirst({
        where: { productId: account.productId, credentialHash: hash, id: { not: account.id } },
        select: { id: true },
      });
      if (duplicate) {
        throw new BadRequestException('Nội dung tài khoản mới bị trùng trong kho sản phẩm');
      }
      const changes = await tx.productAccount.updateMany({
        where: { id: accountId, productId: account.productId, status: AccountStatus.AVAILABLE },
        data: {
          credentialEncrypted: this.crypto.encrypt(normalized),
          credentialHash: hash,
          searchHint: this.crypto.extractSearchHint(normalized),
        },
      });
      if (!changes.count) throw new BadRequestException('Tài khoản không còn khả dụng.');
      return tx.productAccount.findUniqueOrThrow({
        where: { id: accountId }, select: { id: true, status: true, updatedAt: true },
      });
    });

    await this.audit.log({
      actorId,
      botId: account.botId,
      action: 'ACCOUNT_UPDATE',
      targetType: 'product_accounts',
      targetId: account.id,
    });

    return updated;
  }

  async remove(accountId: bigint, actorId: bigint) {
    const account = await this.prisma.productAccount.findUnique({
      where: { id: accountId },
      select: { productId: true },
    });
    if (!account) throw new NotFoundException('Không tìm thấy tài khoản');
    await this.removeMany(account.productId, [accountId], actorId);
    return { deleted: true };
  }

  async removeMany(productId: bigint, ids: bigint[], actorId: bigint) {
    const product = await this.prisma.product.findUnique({ where: { id: productId }, select: { botId: true } });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    const { botId } = product;
    await assertBotAccess(this.prisma, actorId, botId, inventoryRoles);

    return this.prisma.$transaction(async tx => {
      const scope = { id: { in: ids }, productId, botId };
      // Recheck eligibility in the DELETE itself. A partial match rolls back the entire batch.
      const deleted = await tx.productAccount.deleteMany({
        where: {
          ...scope, status: 'AVAILABLE', orderId: null, partnerOrderId: null,
          soldAt: null, replacedFromId: null, reservedUntil: null,
        },
      });
      if (deleted.count !== ids.length) {
        const locked = await tx.productAccount.findMany({ where: scope, select: { id: true } });
        const reason = locked.length
          ? `Tài khoản ${locked.map(row => '#' + row.id).join(', ')} không còn đủ điều kiện xóa.`
          : 'Danh sách tài khoản đã thay đổi.';
        throw new ConflictException(reason + ' Chưa xóa tài khoản nào.');
      }
      await tx.auditLog.createMany({
        data: ids.map(id => ({
          actorId, botId, action: 'ACCOUNT_DELETE', targetType: 'product_accounts',
          targetId: String(id), metadataRedacted: { productId: String(productId) },
        })),
      });
      return { deletedCount: deleted.count };
    });
  }
}
