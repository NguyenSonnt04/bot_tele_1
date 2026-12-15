import { assertBotAccess, inventoryRoles } from '../../common/guards/bot-access';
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

import { queueRestock } from '../telegram/community';

const BULK_CHUNK_SIZE = 1000;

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

    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));

    const where: Prisma.ProductAccountWhereInput = {
      productId: params.productId,
      ...(params.status ? { status: params.status } : {}),
      ...(params.search
        ? {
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
          searchHint: true,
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
        searchHint: row.searchHint,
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
    dto: {
      credential: string;
      checkDuplicate?: boolean;
      notifyRestock?: boolean;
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

    const hash = this.crypto.hashCredential(normalized);
    if (effectiveCheckDuplicate) {
      const exists = await this.prisma.productAccount.findFirst({
        where: { productId, credentialHash: hash },
        select: { id: true },
      });
      if (exists) {
        throw new BadRequestException('Tài khoản này đã tồn tại trong kho sản phẩm');
      }
    }

    const created = await this.prisma.$transaction(async tx => {
      await this.assertLocalImport(tx, productId);
      const account = await tx.productAccount.create({
        data: {
          botId: product.botId,
          productId,
          credentialEncrypted: this.crypto.encrypt(normalized),
          credentialHash: hash,
          searchHint: this.crypto.extractSearchHint(normalized),
          status: AccountStatus.AVAILABLE,
        },
        select: { id: true, status: true, searchHint: true, createdAt: true },
      });
      await queueRestock(tx, productId, 1);
      return account;
    });

    await this.audit.log({
      actorId,
      botId: product.botId,
      action: 'ACCOUNT_ADD_SINGLE',
      targetType: 'product_accounts',
      targetId: created.id,
      metadataRedacted: { productId: Number(productId) },
    });

    let notifyQueuedCount = 0;
    if (dto.notifyRestock && product.isActive) {
      try {
        const res = await this.productsService.notifyRestock(productId, actorId);
        notifyQueuedCount = res.queuedCount;
      } catch {
        // Cooldown or no subscribers shouldn't fail the stock insert
      }
    }

    return {
      added: 1,
      skippedDuplicates: 0,
      skippedEmpty: 0,
      notifyQueued: notifyQueuedCount > 0,
      notifyQueuedCount,
      account: created,
    };
  }

  async addBulk(
    productId: bigint,
    dto: {
      rawText: string;
      checkDuplicate?: boolean;
      notifyRestock?: boolean;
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
        message: `Đã thêm thành công 0 tài khoản, bỏ qua ${parsed.intraBatchDuplicateCount} dòng trùng và ${parsed.emptyCount} dòng rỗng`,
      };
    }

    let dbDuplicateCount = 0;
    let totalAdded = 0;

    await this.prisma.$transaction(async tx => {
      await this.assertLocalImport(tx, productId);
      for (let i = 0; i < parsed.uniqueLines.length; i += BULK_CHUNK_SIZE) {
        const chunk = parsed.uniqueLines.slice(i, i + BULK_CHUNK_SIZE);
        const hashedChunk = chunk.map((line) => ({
          line,
          hash: this.crypto.hashCredential(line),
        }));

        let existingHashes = new Set<string>();
        if (checkDuplicate) {
          const found = await tx.productAccount.findMany({
            where: {
              productId,
              credentialHash: { in: hashedChunk.map((x) => x.hash) },
            },
            select: { credentialHash: true },
          });
          existingHashes = new Set(found.map((f) => f.credentialHash));
        }

        const toInsert: Prisma.ProductAccountCreateManyInput[] = [];
        for (const item of hashedChunk) {
          if (checkDuplicate && existingHashes.has(item.hash)) {
            dbDuplicateCount++;
            continue;
          }
          toInsert.push({
            botId: product.botId,
            productId,
            credentialEncrypted: this.crypto.encrypt(item.line),
            credentialHash: item.hash,
            searchHint: this.crypto.extractSearchHint(item.line),
            status: AccountStatus.AVAILABLE,
          });
        }

        if (toInsert.length > 0) {
          const res = await tx.productAccount.createMany({
            data: toInsert,
          });
          totalAdded += res.count;
        }
      }
      await queueRestock(tx, productId, totalAdded);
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

    let notifyQueuedCount = 0;
    if (dto.notifyRestock && totalAdded > 0 && product.isActive) {
      try {
        const res = await this.productsService.notifyRestock(productId, actorId);
        notifyQueuedCount = res.queuedCount;
      } catch {
        // Cooldown shouldn't fail bulk import
      }
    }

    return {
      added: totalAdded,
      skippedDuplicates: totalDuplicates,
      skippedEmpty: parsed.emptyCount,
      notifyQueued: notifyQueuedCount > 0,
      notifyQueuedCount,
      message: `Đã thêm thành công ${totalAdded} tài khoản, bỏ qua ${totalDuplicates} dòng trùng và ${parsed.emptyCount} dòng rỗng`,
    };
  }

  async reveal(accountId: bigint, actorId: bigint, ipAddress?: string) {
    const account = await this.prisma.productAccount.findUnique({
      where: { id: accountId },
    });
    if (!account) throw new NotFoundException('Không tìm thấy tài khoản');
    await assertBotAccess(this.prisma, actorId, account.botId, inventoryRoles);

    await this.audit.log({
      actorId,
      botId: account.botId,
      action: 'ACCOUNT_REVEAL',
      targetType: 'product_accounts',
      targetId: account.id,
      metadataRedacted: {
        productId: Number(account.productId),
        status: account.status,
      },
      ipAddress,
    });

    return {
      id: account.id,
      status: account.status,
      credential: this.crypto.decrypt(account.credentialEncrypted),
    };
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

    const hash = this.crypto.hashCredential(normalized);
    const duplicate = await this.prisma.productAccount.findFirst({
      where: {
        productId: account.productId,
        credentialHash: hash,
        id: { not: account.id },
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new BadRequestException('Nội dung tài khoản mới bị trùng trong kho sản phẩm');
    }

    const updated = await this.prisma.productAccount.update({
      where: { id: accountId, status: AccountStatus.AVAILABLE },
      data: {
        credentialEncrypted: this.crypto.encrypt(normalized),
        credentialHash: hash,
        searchHint: this.crypto.extractSearchHint(normalized),
      },
      select: { id: true, status: true, searchHint: true, updatedAt: true },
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
