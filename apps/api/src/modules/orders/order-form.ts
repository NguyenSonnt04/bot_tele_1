import type { Order, Prisma } from '@prisma/client';
import { readProductSettings, type OrderForm, type ProductSettings } from '@bot/shared';

export type DeliverySnapshot = {
  orderForm?: Pick<OrderForm, 'fields' | 'perItem'>;
  formProgress?: { step: number; encrypted: string };
  deliveryPrompt?: string;
  requireDeliveryAnswer?: boolean;
};

export function deliverySettings(settings: ProductSettings) {
  const form = settings.orderForm;
  const deliveryPrompt = form ? form.fields[0] : settings.deliveryPrompt.trim();
  return {
    deliveryPrompt, requireDeliveryAnswer: !!deliveryPrompt,
    ...(form ? { orderForm: { fields: form.fields, perItem: form.perItem } } : {}),
  };
}

export function deliveryStep(order: Pick<Order, 'productSnapshotJson' | 'quantity' | 'deliveryAnswer' | 'status'>, english = false) {
  if (order.deliveryAnswer) return null;
  const { orderForm, formProgress, deliveryPrompt } = order.productSnapshotJson as DeliverySnapshot;
  if (!orderForm) return deliveryPrompt ? { prompt: deliveryPrompt, step: undefined } : null;
  if (order.status !== 'PAID') return null;
  const step = formProgress?.step ?? 0;
  const { fields, perItem } = orderForm;
  const index = step % fields.length;
  const item = perItem ? (english ? 'Item ' : 'Sản phẩm ') + (Math.floor(step / fields.length) + 1) + '/' + order.quantity + ' · ' : '';
  return { step, prompt: item + (english ? 'Step ' : 'Bước ') + (index + 1) + '/' + fields.length + ' — ' + fields[index] };
}

export function appendAnswer(form: NonNullable<DeliverySnapshot['orderForm']>, step: number, answer: string, draft: string) {
  const index = step % form.fields.length;
  const item = form.perItem && index === 0 ? 'Sản phẩm ' + (1 + Math.floor(step / form.fields.length)) + '\n' : '';
  return draft + (draft ? '\n' : '') + item + form.fields[index] + ': ' + answer.replace(/\r?\n/g, '\n  ');
}

export function deliveryQuestion(code: string, prompt: string, step?: number, english = false) {
  return (english ? 'Delivery details ' : 'Thông tin nhận hàng ') + code + (step === undefined ? '' : ' · #' + (step + 1)) + '\n' + prompt;
}

// Both immediate wallet payments and later confirmations must charge the current capacity under the same lock.
export async function consumeFormCapacity(tx: Prisma.TransactionClient, productId: bigint, quantity: number) {
  await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} FOR UPDATE`;
  const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { settingsJson: true } });
  const settings = readProductSettings(product.settingsJson);
  const form = settings.orderForm;
  if (!form) return false;
  if (form.remaining === null) return true;
  if (form.remaining < quantity) return false;
  await tx.product.update({ where: { id: productId }, data: {
    settingsJson: { ...settings, orderForm: { ...form, remaining: form.remaining - quantity } },
  } });
  return true;
}
