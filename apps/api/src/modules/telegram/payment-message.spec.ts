import { expect, it } from 'vitest';
import { binanceQuote } from '../payments/payment-settings';
import { binanceDepositMessage } from './payment-message';

const expiresAt = new Date('2026-12-27T06:26:39Z');

it.each([true, false])('renders a copyable Binance ID and preserves deposit actions (English: %s)', english => {
  const quote = binanceQuote({ method: 'UID', enabled: true, destination: '12345678' },
    1020n, 25500, 'A & B <shop>', expiresAt);
  const message = binanceDepositMessage({ id: 10n, quote, expiresAt }, 1020, english);
  expect(message.parse_mode).toBe('HTML');
  expect(message.text).toContain(english ? 'BINANCE DEPOSIT #10' : 'NẠP VÍ BINANCE #10');
  expect(message.text).toContain('<code>0.04</code> USDT');
  expect(message.text).toContain(english ? '<b>1,020 VND</b>' : '<b>1,020đ</b>');
  expect(message.text).toContain('1 USDT = 25,500');
  expect(message.text).toContain('Binance ID: <code>12345678</code>');
  expect(message.text).toContain('A &amp; B &lt;shop&gt;');
  expect(message.text).toContain('27/12/2026, 13:26:39</b> (GMT+7)');
  expect(message.text).not.toContain('TxID');
  expect(message.reply_markup.inline_keyboard).toMatchObject([
    [{ text: english ? '✅ Submit transaction ID' : '✅ Gửi mã giao dịch', callback_data: 'deposit:ref:10' }],
    [{ callback_data: 'menu:deposit' }, { callback_data: 'menu:support' }],
  ]);
});

it.each(['BSC', 'TRX', 'ETH'] as const)('keeps the %s QR caption and TxID action together', method => {
  const destination = method === 'TRX' ? 'T' + 'A'.repeat(33) : '0x' + 'a'.repeat(40);
  const quote = binanceQuote({ method, enabled: true, destination }, 75250n, 25000, '', expiresAt);
  for (const english of [false, true]) {
    const { text, reply_markup } = binanceDepositMessage({ id: 42n, quote, expiresAt }, 75250, english);
    expect(text).toContain('<code>3.01</code> USDT');
    expect(text).toContain(quote.network);
    expect(text).toContain('<code>' + destination + '</code>');
    expect(text).toContain(english ? 'after fees' : 'sau phí');
    expect(text).not.toContain('Binance ID');
    expect(text.length).toBeLessThan(1024);
    expect(reply_markup.inline_keyboard[0][0]).toMatchObject({
      text: english ? '✅ Submit TxID' : '✅ Gửi TxID', callback_data: 'deposit:ref:42',
    });
  }
});
