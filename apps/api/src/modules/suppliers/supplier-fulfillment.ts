import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { queueShopNotice } from '../telegram/shop-notices';
import { fulfillmentPaid } from '../orders/fulfillment-proof';
import { requiresOrderLookup, supplierFormat, SupplierApi, SupplierLookupReview } from './supplier-api';
import { DUPLICATE_SUPPLIER_ITEMS, saveSupplierItems } from './supplier-credentials';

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

    const robotic = supplierFormat(purchase.supplier) === 'ROBOTICVN';
    const noReplay = requiresOrderLookup(purchase.supplier);
    let upstreamOrderId = purchase.upstreamOrderId;
    let requested = Boolean(purchase.requestedAt);
    let receipt: Awaited<ReturnType<SupplierApi['buy']>> | undefined;
    try {
      if (noReplay && requested && !(robotic && upstreamOrderId)) throw new ConflictException('Đơn nguồn đang chờ đối soát.');
      if (!purchase.supplier.isActive) throw new ConflictException('Shop nguồn đang tạm ngừng bán.');
      if (!purchase.requestedAt) {
        const available = await this.api.availability(purchase.supplier, purchase, order.quantity);
        if (available < order.quantity) throw new ConflictException('Tồn nguồn hoặc số dư ví không đủ.');
        const marked = await this.db.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
          const current = await tx.order.findFirst({ where: { id: orderId, botId: job.botId } });
          if (!current || !await fulfillmentPaid(tx, current)) {
            throw new SupplierLookupReview();
          }
          const owned = await tx.jobOutbox.updateMany({
            where: ownsJob, data: { nextRunAt: new Date(Date.now() + 60_000) },
          });
          if (!owned.count) return false;
          const claimed = await tx.supplierPurchase.updateMany({
            where: { orderId, status: 'QUEUED', requestedAt: null }, data: { requestedAt: new Date() },
          });
          if (!claimed.count) {
            await tx.jobOutbox.updateMany({ where: ownsJob, data: { status: 'DONE' } });
            return false;
          }
          return true;
        });
        if (!marked) return;
        requested = true;
      }
      if (robotic && !upstreamOrderId) {
        const id = await this.api.robotic(purchase.supplier).placeOrder(purchase.sku, order.quantity);
        // Never repeat a wallet debit. Persist the ID before the first delivery lookup.
        const saved = await this.db.supplierPurchase.updateMany({
          where: { orderId, status: 'QUEUED', upstreamOrderId: null }, data: { upstreamOrderId: id },
        });
        if (!saved.count) throw new ConflictException('Cần đối soát mã đơn RoboticVN.');
        upstreamOrderId = id;
      }
      const result = await this.api.buy(purchase.supplier, {
        ...purchase, upstreamOrderId, quantity: order.quantity, orderCode: order.orderCode,
      }, Boolean(purchase.requestedAt));
      receipt = result;
      await this.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
        const owned = await tx.jobOutbox.updateMany({
          where: ownsJob, data: { status: 'DONE' },
        });
        if (!owned.count) return;
        const current = await tx.supplierPurchase.findUnique({ where: { orderId }, select: { status: true } });
        if (current?.status !== 'QUEUED') return;
        let issue = result.issue;
        if (result.canSaveItems && (await tx.productAccount.count({ where: { orderId } }) ||
          !await saveSupplierItems(tx, this.crypto, order, result.items))) {
          issue = DUPLICATE_SUPPLIER_ITEMS;
        }
        await tx.supplierPurchase.update({
          where: { orderId },
          data: {
            status: issue ? 'REVIEW' : 'ACQUIRED', upstreamOrderId: result.upstreamOrderId,
            costVnd: result.costVnd, expiresAt: result.expiresAt, issue,
          },
        });
        await tx.jobOutbox.update({ where: { id: job.id }, data: { lastError: issue } });
        if (issue) {
          if (issue === DUPLICATE_SUPPLIER_ITEMS) await tx.auditLog.create({ data: {
            botId: order.botId, targetType: 'orders', targetId: String(orderId), action: 'SUPPLIER_DUPLICATE_REVIEW',
            metadataRedacted: { quantity: order.quantity, costVnd: String(result.costVnd) },
          } });
          await queueShopNotice(tx, order.botId, 'orders', 'Đơn API ' + order.orderCode + ' cần kiểm tra. ' + issue);
          return;
        }
        await tx.jobOutbox.create({ data: {
          botId: order.botId, jobType: DELIVER_SUPPLIER_ORDER, payloadJson: supplierDeliveryPayload(order),
        } });
      });
    } catch (err) {
      const needsReconciliation = noReplay && requested && !upstreamOrderId;
      const issue = receipt ? 'Đã nhận mã đơn nguồn nhưng chưa lưu được hàng. Đối soát trước khi xử lý.'
        : needsReconciliation
        ? 'Chưa xác định được kết quả lệnh mua. Kiểm tra lịch sử shop nguồn trước khi xử lý tiếp.'
        : err instanceof ConflictException ? err.message : 'Lỗi xử lý dữ liệu đơn hàng API.';
      const terminal = !!receipt || needsReconciliation || err instanceof SupplierLookupReview || attempts >= 3;
      // Only shorten retries before any purchase request has been made.
      const retryMs = requested ? 15_000 : 3_000;
      await this.db.$transaction(async tx => {
        const owned = await tx.jobOutbox.updateMany({
          where: ownsJob,
          data: { status: terminal ? 'FAILED' : 'PENDING', lastError: issue, nextRunAt: new Date(Date.now() + attempts * retryMs) },
        });
        if (!owned.count) return;
        const updated = await tx.supplierPurchase.updateMany({
          where: { orderId, status: 'QUEUED' },
          data: { issue, ...(terminal ? { status: 'REVIEW' } : {}), ...(receipt ? {
            upstreamOrderId: receipt.upstreamOrderId, costVnd: receipt.costVnd, expiresAt: receipt.expiresAt,
          } : {}) },
        });
        if (!updated.count) return;
        if (terminal) await queueShopNotice(tx, order.botId, 'orders', 'Đơn API ' + order.orderCode + ' cần kiểm tra. ' + issue);
      });
    }
  }
}
