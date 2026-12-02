import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(botId: bigint) {
    return this.prisma.category.findMany({
      where: { botId },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: {
        parent: { select: { id: true, name: true } },
        _count: { select: { products: true, children: true } },
      },
    });
  }

  async create(
    dto: {
      botId: number;
      parentId?: number | null;
      name: string;
      description?: string | null;
      descriptionEn?: string | null;
      imageUrl?: string | null;
      iconEmoji?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    },
    actorId: bigint,
  ) {
    const botId = BigInt(dto.botId);
    if (dto.parentId != null) throw new BadRequestException('Chỉ hỗ trợ danh mục cấp gốc.');

    const created = await this.prisma.category.create({
      data: {
        botId,
        parentId: null,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        descriptionEn: dto.descriptionEn?.trim() || null,
        imageUrl: dto.imageUrl?.trim() || null,
        iconEmoji: dto.iconEmoji?.trim() || null,
        sortOrder: dto.sortOrder ?? 0,
        isActive: dto.isActive ?? true,
      },
    });

    await this.audit.log({
      actorId,
      botId,
      action: 'CATEGORY_CREATE',
      targetType: 'categories',
      targetId: created.id,
      metadataRedacted: { name: created.name },
    });

    return created;
  }

  async update(
    id: bigint,
    dto: {
      parentId?: number | null;
      name?: string;
      description?: string | null;
      descriptionEn?: string | null;
      imageUrl?: string | null;
      iconEmoji?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    },
    actorId: bigint,
  ) {
    const existing = await this.prisma.category.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Không tìm thấy danh mục');

    if (dto.parentId != null) throw new BadRequestException('Chỉ hỗ trợ danh mục cấp gốc.');

    const updated = await this.prisma.category.update({
      where: { id },
      data: {
        ...(dto.parentId === null ? { parentId: null } : {}),
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn?.trim() || null } : {}),
        ...(dto.imageUrl !== undefined
          ? { imageUrl: dto.imageUrl?.trim() || null }
          : {}),
        ...(dto.iconEmoji !== undefined
          ? { iconEmoji: dto.iconEmoji?.trim() || null }
          : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await this.audit.log({
      actorId,
      botId: existing.botId,
      action: 'CATEGORY_UPDATE',
      targetType: 'categories',
      targetId: id,
    });

    return updated;
  }

  async reorder(botId: bigint, orderedIds: number[]) {
    await this.prisma.$transaction(
      orderedIds.map((catId, index) =>
        this.prisma.category.updateMany({
          where: { id: BigInt(catId), botId },
          data: { sortOrder: index },
        }),
      ),
    );
    return { updated: orderedIds.length };
  }

  async remove(id: bigint, actorId: bigint) {
    const existing = await this.prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { products: true, children: true } } },
    });
    if (!existing) throw new NotFoundException('Không tìm thấy danh mục');
    if (existing._count.products > 0 || existing._count.children > 0) {
      throw new BadRequestException(
        'Danh mục đang chứa sản phẩm hoặc danh mục con. Hãy chuyển sản phẩm sang danh mục khác hoặc tắt trạng thái.',
      );
    }

    await this.prisma.category.delete({ where: { id } });
    await this.audit.log({
      actorId,
      botId: existing.botId,
      action: 'CATEGORY_DELETE',
      targetType: 'categories',
      targetId: id,
    });
    return { deleted: true };
  }
}
