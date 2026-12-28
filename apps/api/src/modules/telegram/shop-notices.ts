import type { BotUser, Order, Prisma } from '@prisma/client';
import type { DeliverySnapshot } from '../orders/order-form';

export const noticeTopics = ['orders', 'forms', 'restocks', 'newOrders', 'deposits', 'financialAlerts'] as const;
export type NoticeTopic = typeof noticeTopics[number];

export async function queueShopNotice(
  tx: Pick<Prisma.TransactionClient, 'notificationRecipient' | 'jobOutbox'>,
  botId: bigint,
  topic: NoticeTopic,
  message: string | (() => Promise<string>) | { formOrderId: bigint },
) {
  const recipients = await tx.notificationRecipient.findMany({
    where: { botId, [topic]: true }, select: { id: true, threadId: true, includeFormAnswer: true },
  });
  if (!recipients.length) return;
  const content = typeof message === 'function' ? await message() : message;
  await tx.jobOutbox.createMany({
    data: recipients.map(recipient => ({
      botId, jobType: 'SHOP_NOTICE', payloadJson: {
        recipientId: String(recipient.id), threadId: recipient.threadId, topic,
        // Do not copy customer answers into the outbox. Recheck consent at delivery.
        ...(typeof content === 'string' ? { text: content }
          : { formOrderId: String(content.formOrderId), includeAnswer: recipient.includeFormAnswer }),
      },
    })),
  });
}

const dateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
});

function timestamp(at: Date) {
  return dateTime.format(at).replace(',', '');
}

function field(value: string, limit = 240) {
  return Array.from(value.replace(/[\s\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()).slice(0, limit).join('')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function money(amount: bigint) {
  return amount.toLocaleString('en-US') + ' VNĐ';
}

type Customer = Pick<BotUser, 'username' | 'firstName' | 'lastName' | 'telegramUserId'>;

function customerName(user: Customer) {
  if (user.username?.trim()) return '@' + field(user.username.trim().replace(/^@/, ''));
  return field([user.firstName, user.lastName].filter(Boolean).join(' ')) || String(user.telegramUserId);
}

export const noticeCustomer = {
  username: true, firstName: true, lastName: true, telegramUserId: true, bot: { select: { name: true } },
} as const;

type Purchase = Pick<Order, 'orderCode' | 'quantity' | 'totalVnd' | 'createdAt' | 'botId'> &
  ({ botUserId: bigint; productSnapshotJson?: Prisma.JsonValue } | { botUserId: null; partnerName: string });

function orderSummary(kind: 'new' | 'submitted', botName: string, user: string, productName: string, quantity: number, form?: DeliverySnapshot['orderForm']) {
  const icon = (symbol: string) => kind === 'submitted' ? symbol + ' ' : '';
  return [
    icon('🤖') + 'Bot: ' + field(botName),
    icon('👤') + 'Khách: ' + user,
    icon('📦') + 'Sản phẩm: <b>' + field(productName) + '</b>',
    icon('🔢') + 'Số lượng: <b>' + quantity + '</b>' + (form ? ' · ' + (form.perItem ? quantity : 1) + ' bộ thông tin' : ''),
  ];
}

export function queueNewOrderNotice(tx: Prisma.TransactionClient, order: Purchase, productName: string) {
  return queueShopNotice(tx, order.botId, 'newOrders', async () => {
    const { botId, botUserId } = order;
    const buyer = botUserId === null
      ? { bot: await tx.bot.findUniqueOrThrow({ where: { id: botId }, select: { name: true } }), partnerName: order.partnerName }
      : await tx.botUser.findUniqueOrThrow({ where: { id_botId: { id: botUserId, botId } }, select: noticeCustomer });
    const code = '#' + field(order.orderCode);
    const user = 'partnerName' in buyer ? 'API · ' + field(buyer.partnerName) : customerName(buyer);
    const snapshot = botUserId === null ? null : order.productSnapshotJson as DeliverySnapshot | undefined;
    const form = snapshot?.orderForm;
    const lines = [
      '🆕 <b>Đơn hàng mới ' + code + '</b>', '',
      ...orderSummary('new', buyer.bot.name, user, productName, order.quantity, form),
      '💰 Tổng tiền: <b>' + money(order.totalVnd) + '</b>',
      'Thời gian: ' + timestamp(order.createdAt),
    ];
    if (snapshot?.requireDeliveryAnswer) {
      const count = form ? form.fields.length * (form.perItem ? order.quantity : 1) : 1;
      lines.push('', 'Số trường cần nhập: <b>' + count + '</b>',
        form ? 'Khách nhập thông tin sau khi thanh toán.' : 'Đang chờ khách gửi đủ thông tin.');
    }
    return lines.join('\n');
  });
}

function answerHeading(label: string) {
  const title = field(label).replace(/[:?]+$/, '').trim() || 'Thông tin nhận hàng';
  return (/\b(?:g?mail|e-?mail)\b/i.test(title) ? '📧 ' : '📋 ') + '<b>' + title + '</b>';
}

function answerValue(value: string) {
  return '<code>' + value.split('\n').map(line => field(line, 1000)).join('\n') + '</code>';
}

function answerLines(snapshot: DeliverySnapshot, answer: string) {
  const form = snapshot.orderForm;
  if (!form) return [answerHeading(snapshot.deliveryPrompt || ''), answerValue(answer)];

  const single = form.fields.length === 1;
  const lines = [answerHeading(single ? form.fields[0] : 'Thông tin nhận hàng')];
  let prefix = '';
  // appendAnswer indents continuation lines, so customer text stays inside its own answer.
  for (const entry of answer.slice(0, 1000).split(/\n(?!  )/)) {
    const item = form.perItem && /^Sản phẩm (\d+)$/.exec(entry);
    if (item) {
      if (single) prefix = '<b>' + item[1] + '.</b> ';
      else lines.push('', '<b>' + entry + '</b>');
      continue;
    }
    const label = form.fields.find(name => entry.startsWith(name + ': '));
    if (!label) {
      lines.push(answerValue(entry));
      continue;
    }
    const value = entry.slice(label.length + 2);
    lines.push((single ? prefix : field(label) + ': ') + answerValue(value));
  }
  if (answer.length > 1000) lines.push('…');
  return lines;
}

export async function submittedFormNotice(
  db: Pick<Prisma.TransactionClient, 'order'>, botId: bigint, orderId: bigint, includeAnswer: boolean,
) {
  const order = await db.order.findFirst({
    where: { id: orderId, botId, deliveryAnswer: { not: null } },
    select: {
      orderCode: true, quantity: true, productSnapshotJson: true, deliveryAnswer: includeAnswer,
      botUser: { select: noticeCustomer },
    },
  });
  if (!order) return null;
  const snapshot = order.productSnapshotJson as DeliverySnapshot & { name?: string };
  const lines = [
    '✅ <b>Khách đã gửi đủ thông tin</b>',
    'Đơn <b>#' + field(order.orderCode) + '</b>', '',
    ...orderSummary('submitted', order.botUser.bot.name, customerName(order.botUser), snapshot.name || '—', order.quantity, snapshot.orderForm),
  ];
  if (includeAnswer && order.deliveryAnswer) {
    lines.push('', ...answerLines(snapshot, order.deliveryAnswer));
  }
  lines.push('', '<i>Xem chi tiết trong trang quản trị đơn hàng.</i>');
  return lines.join('\n');
}

export function depositNotice(
  user: Customer & { bot: { name: string }; pointsBalance: bigint },
  depositId: bigint, amountVnd: bigint, creditedAt: Date,
) {
  return [
    '<b>USER NẠP TIỀN THÀNH CÔNG</b> #DEP' + depositId, '',
    'Bot: ' + field(user.bot.name),
    'User: ' + customerName(user), '',
    'Tiền nạp: <b>' + money(amountVnd) + '</b>', '',
    'Số dư trước: ' + money(user.pointsBalance - amountVnd),
    'Số dư sau: <b>' + money(user.pointsBalance) + '</b>', '',
    'Thời gian: ' + timestamp(creditedAt),
  ].join('\n');
}
