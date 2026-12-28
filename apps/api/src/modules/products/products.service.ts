import { assertBotAccess, hasBotAccess, inventoryRoles } from '../../common/guards/bot-access';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma, StockMode } from '@prisma/client';
import type { ProductNoticeDto } from './restock-options.dto';
import { queueRestock } from '../telegram/community';
import { recentProductNotices } from '../telegram/product-notice-queue';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuditService } from '../../common/audit/audit.service';
import { PlanService } from '../../common/plan/plan.service';

import { BotUiConfig, ProductSettings, readProductSettings, validateProductSettings } from '@bot/shared';
import { supplierFormat, nasteleProductId } from '../suppliers/supplier-api';
import { roboticSku } from '../suppliers/roboticvn';
import { hasConflictingSharedStock } from '../suppliers/supplier-credentials';

type SupplierMapping = {
  supplierId?: number | null;
  supplierSku?: string | null;
  supplierMinMinutes?: number;
  supplierMaxCostVnd?: number | null;
};

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    @Optional() private readonly planService?: PlanService,
  ) {}

  async list(actorId: bigint, params: {
    botId: bigint;
    categoryId?: bigint;
    isActive?: boolean;
    search?: string;
  }) {
    await assertBotAccess(this.prisma, actorId, params.botId);
    const where: Prisma.ProductWhereInput = {
      botId: params.botId,
      isArchived: false,
      ...(params.categoryId ? { categoryId: params.categoryId } : {}),
      ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      ...(params.search
        ? { name: { contains: params.search.trim(), mode: 'insensitive' } }
        : {}),
    };

    const products = await this.prisma.product.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        botId: true,
        categoryId: true,
        name: true,
        description: true,
        priceVnd: true,
        stockMode: true,
        settingsJson: true,
        warrantyCode: true,
        warrantyHours: true,
        maxQuantityPerOrder: true,
        isFeatured: true,
        isActive: true,
        sortOrder: true,
        availableCount: true,
        reservedCount: true,
        soldCount: true,
        warrantyReplacedCount: true,
        defectiveCount: true,
        lastRestockNotifiedAt: true,
        createdAt: true,
        updatedAt: true,
        category: { select: { id: true, name: true, iconEmoji: true } },
        _count: {
          select: {
            restockSubscriptions: { where: { status: 'WAITING' } },
          },
        },
      },
    });
    return products.map(({ settingsJson, ...product }) => {
      const form = readProductSettings(settingsJson).orderForm;
      return form ? { ...product, formRemaining: form.remaining } : product;
    });
  }

  async priceGroups(botId: bigint, actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId);
    return this.readPriceGroups(botId);
  }

  private readPriceGroups(botId: bigint) {
    return this.prisma.customerGroup.findMany({
      where: { botId, name: { not: 'Khách hàng' } },
      select: { id: true, name: true }, orderBy: { name: 'asc' },
    });
  }

  private async validateSettings(settings: ProductSettings, max: number, botId: bigint) {
    const error = validateProductSettings(settings, max);
    if (error) throw new BadRequestException(error);
    if (settings.groupPrices.length) {
      const groups = await this.readPriceGroups(botId);
      const valid = new Set(groups.map(group => Number(group.id)));
      if (settings.groupPrices.some(item => !valid.has(item.groupId))) {
        throw new BadRequestException('Nhóm giá không thuộc bot này.');
      }
    }
  }

  private validateSupplierPrices(maxCost: bigint | null, settings: ProductSettings) {
    if (!maxCost) return;
    const offers = [...settings.groupPrices, ...settings.wholesale, ...(settings.flash ? [settings.flash] : [])];
    if (offers.some(offer => BigInt(offer.price.vnd) < maxCost)) {
      throw new BadRequestException('Giá nhóm, giá sỉ và Flash sale không được thấp hơn giá vốn tối đa của nguồn hàng.');
    }
  }

  private async supplierMapping(mode: StockMode, botId: bigint, priceVnd: bigint, maxQuantity: number, input: {
    id: bigint | null; sku: string | null; minMinutes?: number; maxCost: bigint | null;
  }) {
    if (mode !== StockMode.SUPPLIER_API) {
      return { supplierId: null, supplierSku: null, supplierMinMinutes: 0, supplierMaxCostVnd: null };
    }
    if (!input.id || !input.sku || !input.maxCost || input.maxCost > priceVnd || maxQuantity > 100) {
      throw new BadRequestException('Chọn shop và mã hàng, đặt giá vốn tối đa không vượt giá bán và số lượng tối đa không quá 100.');
    }
    const supplier = await this.prisma.supplierConnection.findFirst({ where: { id: input.id, botId }, select: { id: true, endpoint: true, apiFormat: true } });
    if (!supplier) throw new BadRequestException('Shop nguồn không thuộc bot này.');
    const format = supplierFormat(supplier);
    if (format === 'NASTELE') nasteleProductId(input.sku);
    if (format === 'ROBOTICVN') roboticSku(input.sku);
    if (format !== 'GENERIC' && input.minMinutes !== 0) {
      throw new BadRequestException('Chỉ gắn mã hàng tính hạn từ lúc kích hoạt. Hãy đặt hạn tối thiểu bằng 0.');
    }
    return { supplierId: supplier.id, supplierSku: input.sku, supplierMinMinutes: input.minMinutes ?? 0, supplierMaxCostVnd: input.maxCost };
  }

  async getById(id: bigint, actorId: bigint) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        category: { select: { id: true, name: true, iconEmoji: true } },
      },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    await assertBotAccess(this.prisma, actorId, product.botId, inventoryRoles);
    return {
      ...product,
      infiniteContent:
        product.infiniteContentEncrypted
          ? this.crypto.decrypt(product.infiniteContentEncrypted)
          : null,
      infiniteContentEncrypted: undefined,
    };
  }

  async create(
    dto: SupplierMapping & {
      botId: number;
      categoryId?: number | null;
      name: string;
      description?: string | null;
      priceVnd: number;
      stockMode?: StockMode;
      infiniteContent?: string | null;
      settingsJson?: ProductSettings;
      warrantyCode?: string | null;
      warrantyHours?: number;
      maxQuantityPerOrder?: number;
      isFeatured?: boolean;
      isActive?: boolean;
      sortOrder?: number;
    },
    actorId: bigint,
  ) {
    if (dto.priceVnd <= 0) {
      throw new BadRequestException('Giá sản phẩm phải lớn hơn 0 VND');
    }
    if (this.planService) {
      await this.planService.assertCanCreateProduct(actorId);
    }

    const botId = BigInt(dto.botId);
    await assertBotAccess(this.prisma, actorId, botId, inventoryRoles);
    if (dto.settingsJson) await this.validateSettings(dto.settingsJson, dto.maxQuantityPerOrder ?? 20, botId);
    if (dto.categoryId != null) {
      const category = await this.prisma.category.findFirst({ where: { id: BigInt(dto.categoryId), botId } });
      if (!category) throw new BadRequestException('Danh mục không thuộc bot này');
    }

    const stockMode = dto.stockMode ?? StockMode.ACCOUNT_POOL;
    if (dto.settingsJson?.orderForm && (stockMode !== StockMode.INFINITE || dto.infiniteContent?.trim())) {
      throw new BadRequestException('Đơn nhập thông tin do shop xử lý, không dùng kho giao tự động.');
    }
    const mapping = await this.supplierMapping(stockMode, botId, BigInt(dto.priceVnd), dto.maxQuantityPerOrder ?? 20, {
      id: dto.supplierId ? BigInt(dto.supplierId) : null,
      sku: dto.supplierSku?.trim() || null,
      minMinutes: dto.supplierMinMinutes,
      maxCost: dto.supplierMaxCostVnd ? BigInt(dto.supplierMaxCostVnd) : null,
    });
    this.validateSupplierPrices(mapping.supplierMaxCostVnd, readProductSettings(dto.settingsJson));
    const infiniteContentEncrypted =
      stockMode === StockMode.INFINITE && dto.infiniteContent?.trim()
        ? this.crypto.encrypt(dto.infiniteContent.trim())
        : null;

    const created = await this.prisma.product.create({
      data: {
        botId,
        categoryId: dto.categoryId == null ? null : BigInt(dto.categoryId),
        settingsJson: dto.settingsJson,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        priceVnd: BigInt(Math.trunc(dto.priceVnd)),
        stockMode,
        ...mapping,
        infiniteContentEncrypted,
        warrantyCode: dto.warrantyCode?.trim() || null,
        warrantyHours: dto.warrantyHours ?? 0,
        maxQuantityPerOrder: dto.maxQuantityPerOrder ?? 20,
        isFeatured: dto.isFeatured ?? false,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    await this.audit.log({
      actorId,
      botId,
      action: 'PRODUCT_CREATE',
      targetType: 'products',
      targetId: created.id,
      metadataRedacted: {
        name: created.name,
        priceVnd: Number(created.priceVnd),
        stockMode: created.stockMode,
      },
    });

    const { infiniteContentEncrypted: _hidden, ...result } = created;
    return result;
  }

  async update(
    id: bigint,
    dto: SupplierMapping & {
      previousFormRemaining?: number | null;
      categoryId?: number | null;
      name?: string;
      description?: string | null;
      priceVnd?: number;
      stockMode?: StockMode;
      infiniteContent?: string | null;
      settingsJson?: ProductSettings;
      warrantyCode?: string | null;
      warrantyHours?: number;
      maxQuantityPerOrder?: number;
      isFeatured?: boolean;
      isActive?: boolean;
      sortOrder?: number;
    },
    actorId: bigint,
  ) {
    const existing = await this.prisma.product.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Không tìm thấy sản phẩm');
    await assertBotAccess(this.prisma, actorId, existing.botId, inventoryRoles);

    if (dto.priceVnd !== undefined && dto.priceVnd <= 0) {
      throw new BadRequestException('Giá sản phẩm phải lớn hơn 0 VND');
    }

    if (dto.settingsJson || dto.maxQuantityPerOrder !== undefined) {
      await this.validateSettings(dto.settingsJson ?? readProductSettings(existing.settingsJson), dto.maxQuantityPerOrder ?? existing.maxQuantityPerOrder, existing.botId);
    }

    if (dto.categoryId != null) {
      const cat = await this.prisma.category.findFirst({
        where: { id: BigInt(dto.categoryId), botId: existing.botId },
      });
      if (!cat) throw new BadRequestException('Danh mục không thuộc bot này');
    }

    const stockMode = dto.stockMode ?? existing.stockMode;
    const form = readProductSettings(dto.settingsJson ?? existing.settingsJson).orderForm;
    if (form && (stockMode !== StockMode.INFINITE || dto.infiniteContent?.trim())) {
      throw new BadRequestException('Đơn nhập thông tin do shop xử lý, không dùng kho giao tự động.');
    }
    const changesApiMode = stockMode !== existing.stockMode
      && (stockMode === StockMode.SUPPLIER_API || existing.stockMode === StockMode.SUPPLIER_API);
    const mapping = await this.supplierMapping(stockMode, existing.botId,
      dto.priceVnd === undefined ? existing.priceVnd : BigInt(dto.priceVnd), dto.maxQuantityPerOrder ?? existing.maxQuantityPerOrder, {
        id: dto.supplierId === undefined ? existing.supplierId : dto.supplierId ? BigInt(dto.supplierId) : null,
        sku: dto.supplierSku === undefined ? existing.supplierSku : dto.supplierSku?.trim() || null,
        minMinutes: dto.supplierMinMinutes ?? (dto.supplierId == null || BigInt(dto.supplierId) === existing.supplierId ? existing.supplierMinMinutes : undefined),
        maxCost: dto.supplierMaxCostVnd === undefined ? existing.supplierMaxCostVnd : dto.supplierMaxCostVnd ? BigInt(dto.supplierMaxCostVnd) : null,
      });

    this.validateSupplierPrices(mapping.supplierMaxCostVnd, readProductSettings(dto.settingsJson ?? existing.settingsJson));
    const updateData: Prisma.ProductUncheckedUpdateInput = {
        ...(dto.categoryId !== undefined
          ? { categoryId: dto.categoryId === null ? null : BigInt(dto.categoryId) }
          : {}),
        ...(dto.settingsJson ? { settingsJson: dto.settingsJson } : {}),
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description?.trim() || null }
          : {}),
        ...(dto.priceVnd !== undefined
          ? { priceVnd: BigInt(Math.trunc(dto.priceVnd)) }
          : {}),
        ...(dto.stockMode !== undefined ? { stockMode: dto.stockMode } : {}),
        ...mapping,
        ...(form ? { infiniteContentEncrypted: null } : dto.infiniteContent !== undefined
          ? {
              infiniteContentEncrypted: dto.infiniteContent?.trim()
                ? this.crypto.encrypt(dto.infiniteContent.trim())
                : null,
            }
          : {}),
        ...(dto.warrantyCode !== undefined
          ? { warrantyCode: dto.warrantyCode?.trim() || null }
          : {}),
        ...(dto.warrantyHours !== undefined
          ? { warrantyHours: dto.warrantyHours }
          : {}),
        ...(dto.maxQuantityPerOrder !== undefined
          ? { maxQuantityPerOrder: dto.maxQuantityPerOrder }
          : {}),
        ...(dto.isFeatured !== undefined ? { isFeatured: dto.isFeatured } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
    };
    const updated = await this.prisma.$transaction(async tx => {
      const [current] = await tx.$queryRaw<{ stockMode: StockMode }[]>`SELECT stock_mode AS "stockMode" FROM products WHERE id = ${id} FOR UPDATE`;
      if (!current) throw new NotFoundException('Không tìm thấy sản phẩm');
      if (current.stockMode !== existing.stockMode) throw new BadRequestException('Loại kho đã thay đổi. Tải lại sản phẩm.');
      if (current.stockMode === 'INFINITE' && stockMode === 'ACCOUNT_POOL' && await hasConflictingSharedStock(tx, id)) {
        throw new ConflictException('Kho có tài khoản trùng. Hãy kiểm tra trước khi chuyển sang kho bán riêng.');
      }
      if (dto.settingsJson) {
        const latest = await tx.product.findUniqueOrThrow({ where: { id }, select: { settingsJson: true } });
        const expected = dto.previousFormRemaining === undefined
          ? readProductSettings(existing.settingsJson).orderForm?.remaining : dto.previousFormRemaining;
        if (readProductSettings(latest.settingsJson).orderForm?.remaining !== expected) {
          throw new BadRequestException('Số lượng có thể nhận vừa thay đổi. Hãy mở lại sản phẩm trước khi lưu.');
        }
      }
      if (changesApiMode) {
        const [order, account] = await Promise.all([
          tx.order.findFirst({ where: { productId: id }, select: { id: true } }),
          tx.productAccount.findFirst({ where: { productId: id }, select: { id: true } }),
        ]);
        if (order || account) throw new BadRequestException('Sản phẩm đã có tài khoản hoặc lịch sử đơn. Hãy tạo sản phẩm mới để đổi sang loại kho khác.');
      }
      return tx.product.update({ where: { id }, data: updateData });
    });

    await this.audit.log({
      actorId,
      botId: existing.botId,
      action: 'PRODUCT_UPDATE',
      targetType: 'products',
      targetId: id,
    });

    const { infiniteContentEncrypted: _hidden, ...result } = updated;
    return result;
  }

  async reorder(botId: bigint, orderedIds: number[], actorId: bigint) {
    await assertBotAccess(this.prisma, actorId, botId, inventoryRoles);
    await this.prisma.$transaction(
      orderedIds.map((productId, index) =>
        this.prisma.product.updateMany({
          where: { id: BigInt(productId), botId },
          data: { sortOrder: index },
        }),
      ),
    );
    return { updated: orderedIds.length };
  }

  async remove(id: bigint, actorId: bigint) {
    const existing = await this.prisma.product.findUnique({
      where: { id },
      include: { _count: { select: { orders: true, accounts: true, inviterRewards: true, newcomerRewards: true, inviterConfigurations: true, newcomerConfigurations: true } } },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy sản phẩm');
    await assertBotAccess(this.prisma, actorId, existing.botId, inventoryRoles);

    if (Object.values(existing._count).some(count => count > 0)) {
      // Soft-archive to preserve historical revenue & inventory audit trail
      await this.prisma.product.update({
        where: { id },
        data: { isActive: false, isArchived: true },
      });
      await this.audit.log({
        actorId,
        botId: existing.botId,
        action: 'PRODUCT_ARCHIVE',
        targetType: 'products',
        targetId: id,
      });
      return { archived: true, deleted: false };
    }

    await this.prisma.product.delete({ where: { id } });
    await this.audit.log({
      actorId,
      botId: existing.botId,
      action: 'PRODUCT_DELETE',
      targetType: 'products',
      targetId: id,
    });
    return { archived: false, deleted: true };
  }

  async restockOptions(productId: bigint, actorId: bigint) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { botId: true, bot: { select: { channelChat: true, postRestocks: true, uiConfigJson: true } } },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    await assertBotAccess(this.prisma, actorId, product.botId, inventoryRoles);
    const [customerCount, canBroadcast, history] = await Promise.all([
      this.prisma.botUser.count({ where: { botId: product.botId, isBlocked: false, adminBlocked: false } }),
      hasBotAccess(this.prisma, actorId, product.botId, ['OWNER']),
      recentProductNotices(this.prisma, product.botId, productId),
    ]);
    const { channelChat, postRestocks, uiConfigJson } = product.bot;
    return { channelChat, postRestocks, customerCount, canBroadcast, history, currencyLabel: (uiConfigJson as Partial<BotUiConfig>)?.currencyLabel };
  }

  async notifyRestock(productId: bigint, actorId: bigint, options: ProductNoticeDto = {}) {
    // The original no-body endpoint sends to customers only.
    const notifyRestock = options.notifyRestock ?? !options.notifyChannel;
    if (!notifyRestock && !options.notifyChannel) throw new BadRequestException('Chọn nơi gửi thông báo.');
    return this.prisma.$transaction(async tx => {
      // Serialize whole batches with other manual sends and stock imports.
      const [product] = await tx.$queryRaw<{ botId: bigint }[]>`
        SELECT bot_id AS "botId" FROM products WHERE id = ${productId} FOR UPDATE`;
      if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
      // Free-form broadcasts follow the same permissions as the broadcast page.
      const broadcast = (options.noticeType ?? 'RESTOCK') !== 'RESTOCK' || options.message || options.title;
      await assertBotAccess(tx, actorId, product.botId, broadcast ? ['OWNER'] : inventoryRoles);
      return this.queueRestock(tx, productId, actorId, { ...options, notifyRestock });
    });
  }

  async queueRestock(
    tx: Prisma.TransactionClient, productId: bigint, actorId: bigint, options: ProductNoticeDto, added?: number,
  ) {
    const { botId, ...result } = await queueRestock(tx, productId, options, added);
    if (result.queuedCount || result.channelQueued) {
      await tx.auditLog.create({ data: {
        actorId, botId, action: 'PRODUCT_NOTIFY_' + (options.noticeType ?? 'RESTOCK'),
        targetType: 'products', targetId: String(productId),
          metadataRedacted: { batchId: result.batchId, queuedCount: result.queuedCount, channelQueued: result.channelQueued },
      } });
    }
    return result;
  }
}
