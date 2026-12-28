import { expect, it } from 'vitest';
import { appendAnswer } from '../orders/order-form';
import { depositNotice, queueNewOrderNotice, submittedFormNotice } from './shop-notices';

const buyer = {
  bot: { name: 'Shop <A> & B' }, username: 'khach', firstName: 'An', lastName: 'Trần',
  telegramUserId: 123456789n, pointsBalance: 7000n,
};
const at = new Date('2026-12-22T17:01:02Z');

it('keeps icons only on the new order heading and total', async () => {
  let text = '';
  const tx = {
    botUser: { findUniqueOrThrow: async () => buyer },
    notificationRecipient: { findMany: async () => [{ id: 1n }] },
    jobOutbox: { createMany: async ({ data }: { data: { payloadJson: { text: string } }[] }) => {
      text = data[0].payloadJson.text;
    } },
  } as unknown as Parameters<typeof queueNewOrderNotice>[0];
  await queueNewOrderNotice(tx, {
    botId: 1n, botUserId: 2n, orderCode: 'DH123', quantity: 5, totalVnd: 225000n, createdAt: at,
    productSnapshotJson: { requireDeliveryAnswer: true, orderForm: { fields: ['Email'], perItem: true } },
  }, 'Gói A');
  expect(text).toBe([
    '🆕 <b>Đơn hàng mới #DH123</b>', '',
    'Bot: Shop &lt;A&gt; &amp; B', 'Khách: @khach',
    'Sản phẩm: <b>Gói A</b>', 'Số lượng: <b>5</b> · 5 bộ thông tin',
    '💰 Tổng tiền: <b>225,000 VNĐ</b>', 'Thời gian: 23/12/2026 00:01:02', '',
    'Số trường cần nhập: <b>5</b>', 'Khách nhập thông tin sau khi thanh toán.',
  ].join('\n'));
});

function renderForm(fields: string[], answers: string[], includeAnswer = true) {
  const orderForm = { fields, perItem: true };
  const deliveryAnswer = answers.reduce((draft, value, step) => appendAnswer(orderForm, step, value, draft), '');
  const order = {
    orderCode: 'DH123', botUser: buyer, quantity: answers.length / fields.length, deliveryAnswer,
    productSnapshotJson: { name: 'Gói <A>', orderForm },
  };
  const db = { order: { findFirst: async () => order } } as unknown as Parameters<typeof submittedFormNotice>[0];
  return submittedFormNotice(db, 1n, 2n, includeAnswer);
}

it('groups five emails under one label with one copyable value per item', async () => {
  const emails = Array.from({ length: 5 }, (_, i) => 'buyer' + (i + 1) + '@gmail.com');
  expect(await renderForm(['Email nhận hàng'], emails)).toBe([
    '✅ <b>Khách đã gửi đủ thông tin</b>', 'Đơn <b>#DH123</b>', '',
    '🤖 Bot: Shop &lt;A&gt; &amp; B', '👤 Khách: @khach',
    '📦 Sản phẩm: <b>Gói &lt;A&gt;</b>', '🔢 Số lượng: <b>5</b> · 5 bộ thông tin', '',
    '📧 <b>Email nhận hàng</b>',
    ...emails.map((email, index) => '<b>' + (index + 1) + '.</b> <code>' + email + '</code>'),
    '', '<i>Xem chi tiết trong trang quản trị đơn hàng.</i>',
  ].join('\n'));
  const hidden = await renderForm(['Email nhận hàng'], emails, false);
  expect(hidden).not.toContain('@gmail.com');
  expect(hidden).not.toContain('Email nhận hàng');
});

it('separates multiple fields by item and treats multiline answers as customer text', async () => {
  const text = await renderForm(['Tên & họ', 'Ghi chú'], ['An', '<b>abc</b>\nSản phẩm 9', 'Bình', 'A & B']);
  expect(text).toContain('<b>Sản phẩm 1</b>\nTên &amp; họ: <code>An</code>');
  expect(text).toContain('Ghi chú: <code>&lt;b&gt;abc&lt;/b&gt;\nSản phẩm 9</code>');
  expect(text).toContain('<b>Sản phẩm 2</b>\nTên &amp; họ: <code>Bình</code>\nGhi chú: <code>A &amp; B</code>');
});

it('formats the credited wallet snapshot in Vietnam time and escapes Telegram HTML', () => {
  expect(depositNotice(buyer, 2634n, 2000n, at)).toBe([
    '<b>USER NẠP TIỀN THÀNH CÔNG</b> #DEP2634', '',
    'Bot: Shop &lt;A&gt; &amp; B', 'User: @khach', '',
    'Tiền nạp: <b>2,000 VNĐ</b>', '',
    'Số dư trước: 5,000 VNĐ', 'Số dư sau: <b>7,000 VNĐ</b>', '',
    'Thời gian: 23/12/2026 00:01:02',
  ].join('\n'));
});

it('falls back to a single-line display name or Telegram ID and preserves bigint amounts', () => {
  const user = { ...buyer, username: null, firstName: 'An\n<i>', pointsBalance: 9007199254740993n };
  const text = depositNotice(user, 1n, 1000n, at);
  expect(text).toContain('User: An &lt;i&gt; Trần');
  expect(text).toContain('Số dư trước: 9,007,199,254,739,993 VNĐ');
  expect(depositNotice({ ...user, firstName: null, lastName: null }, 2n, 1000n, at)).toContain('User: 123456789');
});
