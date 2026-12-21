import { assertBotAccess, hasBotAccess, inventoryRoles, supportRoles } from '../../common/guards/bot-access';
import {
  BadRequestException,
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

const BULK_CHUNK_SIZE = 1000;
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

  async addSingle(
    productId: bigint,
    dto: RestockOptionsDto & {
      credential: string;
      checkDuplicate?: boolean;
    },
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

    const canCheckDuplicate = this.planService
      ? await this.planService.hasFeature(actorId, 'duplicateCheck')
      : true;
    const effectiveCheckDuplicate = canCheckDuplicate
      ? (dto.checkDuplicate ?? true)
      : false;

    const { account, notice } = await this.prisma.$transaction(async tx => {
      const mode = await this.assertLocalImport(tx, productId);
      const hash = supplierCredentialHash(this.crypto, normalized);
      if (mode !== 'INFINITE') {
        await lockCredentialHashes(tx, [hash], true);
        if (await conflictsWithInventory(tx, [hash], [], true)) throw new BadRequestException('Tài khoản trùng với hàng API.');
      }
      if (effectiveCheckDuplicate && await tx.productAccount.findFirst({
        where: { productId, credentialHash: hash },
        select: { id: true },
      })) {
        throw new BadRequestException('Tài khoản này đã tồn tại trong kho sản phẩm');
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
    });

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
    dto: RestockOptionsDto & {
      rawText: string;
      checkDuplicate?: boolean;
    },
    actorId: bigint,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    await assertBotAccess(this.prisma, actorId, product.botId, inventoryRoles);

    const canCheckDuplicate = this.planService
      ? await this.planService.hasFeature(actorId, 'duplicateCheck')
      : true;
    const checkDuplicate = canCheckDuplicate
      ? (dto.checkDuplicate ?? true)
      : false;
    const parsed = this.crypto.parseBulkLines(dto.rawText, checkDuplicate);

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

    let dbDuplicateCount = 0;
    let totalAdded = 0;

    const notice = await this.prisma.$transaction(async tx => {
      const mode = await this.assertLocalImport(tx, productId);
      const hashed = parsed.uniqueLines.map(line => ({ line, hash: this.crypto.hashCredential(line) }));
      const toInsert: { encrypted: string; hash: string; hint: string }[] = [];
      for (let i = 0; i < hashed.length; i += BULK_CHUNK_SIZE) {
        const hashedChunk = hashed.slice(i, i + BULK_CHUNK_SIZE);

        let existingHashes = new Set<string>();
        if (checkDuplicate || mode !== 'INFINITE') {
          const found = await tx.productAccount.findMany({
            where: {
              OR: [
                ...(checkDuplicate ? [{ productId }] : []),
                ...(mode !== 'INFINITE' ? [{ product: { stockMode: 'SUPPLIER_API' as const } }] : []),
              ],
              credentialHash: { in: hashedChunk.map((x) => x.hash) },
            },
            select: { credentialHash: true },
          });
          existingHashes = new Set(found.map((f) => f.credentialHash));
        }

        for (const item of hashedChunk) {
          if (existingHashes.has(item.hash)) {
            dbDuplicateCount++;
            continue;
          }
          toInsert.push({
            encrypted: this.crypto.encrypt(item.line),
            hash: item.hash,
            hint: this.crypto.extractSearchHint(item.line),
          });
        }

      }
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
            throw new BadRequestException('Tài khoản vừa trùng với hàng API. Hãy kiểm tra và nhập lại lô.');
          }
          throw error;
        }
        if (mode !== 'INFINITE') {
          // Repeat the check under lock even during rollout before triggers are installed.
          await lockCredentialHashes(tx, hashes, true);
          for (let i = 0; i < hashes.length; i += BULK_CHUNK_SIZE) {
            if (await conflictsWithInventory(tx, hashes.slice(i, i + BULK_CHUNK_SIZE), [], true)) {
              throw new BadRequestException('Tài khoản trùng với hàng API.');
            }
          }
        }
      }
      return this.productsService.queueRestock(tx, productId, actorId, dto, totalAdded);
    }, { timeout: 120_000 });

    const totalDuplicates = parsed.intraBatchDuplicateCount + dbDuplicateCount;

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
    return this.prisma.$transaction(async tx => {
      const [account] = await tx.$queryRaw<{
        id: bigint; botId: bigint; productId: bigint; status: AccountStatus; credentialEncrypted: string;
      }[]>`
        SELECT id, bot_id AS "botId", product_id AS "productId", status::text AS status,
               credential_encrypted AS "credentialEncrypted"
        FROM product_accounts WHERE id = ${accountId} FOR SHARE
      `;
      if (!account) throw new NotFoundException('Không tìm thấy tài khoản');
      const roles = inventoryStatuses.includes(account.status) ? inventoryRoles : supportRoles;
      await assertBotAccess(tx, actorId, account.botId, roles);
      await tx.auditLog.create({ data: {
        actorId, botId: account.botId, action: 'ACCOUNT_REVEAL', targetType: 'product_accounts',
        targetId: String(account.id), metadataRedacted: { productId: String(account.productId), status: account.status },
        ipAddress,
      } });
      return {
        id: account.id,
        status: account.status,
        credential: this.crypto.decrypt(account.credentialEncrypted),
      };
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
        await lockCredentialHashes(tx, [hash], true);
        if (await conflictsWithInventory(tx, [hash], [], true)) throw new BadRequestException('Tài khoản trùng với hàng API.');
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
    });
    if (!account) throw new NotFoundException('Không tìm thấy tài khoản');
    await assertBotAccess(this.prisma, actorId, account.botId, inventoryRoles);

    if (account.status !== AccountStatus.AVAILABLE) {
      throw new BadRequestException(
        `Cấm xoá cứng tài khoản ở trạng thái ${account.status} để bảo toàn đối soát kho`,
      );
    }

    await this.prisma.productAccount.delete({ where: { id: accountId, status: AccountStatus.AVAILABLE } });
    await this.audit.log({
      actorId,
      botId: account.botId,
      action: 'ACCOUNT_DELETE',
      targetType: 'product_accounts',
      targetId: account.id,
      metadataRedacted: { productId: Number(account.productId) },
    });

    return { deleted: true };
  }
}
