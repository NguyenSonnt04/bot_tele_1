import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { queueShopNotice } from '../telegram/shop-notices';
import { isNastele, SupplierApi } from './supplier-api';

export const SUPPLIER_PURCHASE = 'SUPPLIER_PURCHASE';
export const DELIVER_SUPPLIER_ORDER = 'DELIVER_SUPPLIER_ORDER';

export function supplierDeliveryPayload(order: { id: bigint; botUserId: bigint }) {
  return { orderId: String(order.id), botUserId: String(order.botUserId) };
}

@Injectable()
export class SupplierFulfillment {
  private readonly logger = new Logger(SupplierFulfillment.name);
  private polling = false;

  constructor(
    private readonly db: PrismaService,
    private readonly api: SupplierApi,
    private readonly crypto: CryptoService,
  ) {}

  @Cron('* * * * * *')
  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const jobs = await this.db.jobOutbox.findMany({
        where: { jobType: SUPPLIER_PURCHASE, status: { in: ['PENDING', 'PROCESSING'] }, nextRunAt: { lte: new Date() } },
        orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }], take: 5,
      });
      for (const job of jobs) await this.process(job);
    } catch {
      this.logger.error('Không thể xử lý hàng đợi đặt hàng API.');
    } finally {
      this.polling = false;
    }
  }

  private async process(job: { id: bigint; botId: bigint; attempts: number; payloadJson: Prisma.JsonValue }) {
    const attempts = job.attempts + 1;
    const ownsJob = { id: job.id, status: 'PROCESSING' as const, attempts };
    const lease = await this.db.jobOutbox.updateMany({
      where: { id: job.id, attempts: job.attempts, status: { in: ['PENDING', 'PROCESSING'] }, nextRunAt: { lte: new Date() } },
      data: { status: 'PROCESSING', attempts, nextRunAt: new Date(Date.now() + 60_000) },
    });
    if (!lease.count) return;

    const orderId = BigInt((job.payloadJson as { orderId: string }).orderId);
    const order = await this.db.order.findFirst({
      where: { id: orderId, botId: job.botId, status: 'PAID' },
      include: { supplierPurchase: { include: { supplier: true } } },
    });
    const purchase = order?.supplierPurchase;
    if (!order || !purchase || purchase.status !== 'QUEUED' || purchase.supplier.botId !== order.botId) {
      await this.db.jobOutbox.updateMany({ where: ownsJob, data: { status: 'DONE' } });
      return;
    }

    const nastele = isNastele(purchase.supplier.endpoint);
    let requested = Boolean(purchase.requestedAt);
    try {
      if (nastele && requested) throw new ConflictException('Đơn Nastele đang chờ đối soát.');
      if (!purchase.supplier.isActive) throw new ConflictException('Shop nguồn đang tạm ngừng bán.');
      if (!purchase.requestedAt) {
        const available = await this.api.availability(purchase.supplier, purchase, order.quantity);
        if (available < order.quantity) throw new ConflictException('Tồn nguồn hoặc số dư ví không đủ.');
        const marked = await this.db.$transaction(async tx => {
          const owned = await tx.jobOutbox.updateMany({
            where: ownsJob, data: { nextRunAt: new Date(Date.now() + 60_000) },
          });
          if (!owned.count) return false;
          await tx.supplierPurchase.update({ where: { orderId }, data: { requestedAt: new Date() } });
          return true;
        });
        if (!marked) return;
        requested = true;
      }
      const result = await this.api.buy(purchase.supplier, { ...purchase, quantity: order.quantity, orderCode: order.orderCode });
      await this.db.$transaction(async tx => {
        const owned = await tx.jobOutbox.updateMany({
          where: ownsJob, data: { status: 'DONE', lastError: result.issue },
        });
        if (!owned.count) return;
        await tx.supplierPurchase.update({
          where: { orderId },
          data: {
            status: result.issue ? 'REVIEW' : 'ACQUIRED', upstreamOrderId: result.upstreamOrderId,
            costVnd: result.costVnd, expiresAt: result.expiresAt, issue: result.issue,
          },
        });
        if (result.canSaveItems && result.items.length > 0 && await tx.productAccount.count({ where: { orderId } }) === 0) {
          await tx.productAccount.createMany({ data: result.items.map(credential => ({
            botId: order.botId, productId: order.productId, orderId, status: 'SOLD', soldAt: new Date(),
            credentialEncrypted: this.crypto.encrypt(credential),
            credentialHash: this.crypto.hashCredential(credential), searchHint: 'Hàng API',
          })) });
        }
        if (result.issue) {
          await queueShopNotice(tx, order.botId, 'orders', 'Đơn API ' + order.orderCode + ' cần kiểm tra. ' + result.issue);
          return;
        }
        await tx.jobOutbox.create({ data: {
          botId: order.botId, jobType: DELIVER_SUPPLIER_ORDER, payloadJson: supplierDeliveryPayload(order),
        } });
      });
    } catch (err) {
      const needsReconciliation = nastele && requested;
      const issue = needsReconciliation
        ? 'Chưa xác định được kết quả lệnh mua. Kiểm tra lịch sử Nastele trước khi xử lý tiếp.'
        : err instanceof ConflictException ? err.message : 'Lỗi xử lý dữ liệu đơn hàng API.';
      const terminal = needsReconciliation || attempts >= 3;
      // Only shorten retries before any purchase request has been made.
      const retryMs = requested ? 15_000 : 3_000;
      await this.db.$transaction(async tx => {
        const owned = await tx.jobOutbox.updateMany({
          where: ownsJob,
          data: { status: terminal ? 'FAILED' : 'PENDING', lastError: issue, nextRunAt: new Date(Date.now() + attempts * retryMs) },
        });
        if (!owned.count) return;
        await tx.supplierPurchase.update({ where: { orderId }, data: { issue, ...(terminal ? { status: 'REVIEW' } : {}) } });
        if (terminal) await queueShopNotice(tx, order.botId, 'orders', 'Đơn API ' + order.orderCode + ' cần kiểm tra. ' + issue);
      });
    }
  }
}
