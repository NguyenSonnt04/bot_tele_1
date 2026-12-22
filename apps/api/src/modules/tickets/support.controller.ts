import { customerOrders } from '../orders/sales-filter';
import { BadRequestException, Body, Controller, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TicketsService } from './tickets.service';

const expired = () => new UnauthorizedException('Vui lòng mở lại mục Hỗ trợ từ bot Telegram.');

export function verifyTelegramUser(raw: unknown, token: string): bigint {
  if (typeof raw !== 'string' || raw.length > 16384) throw expired();
  const fields = new URLSearchParams(raw);
  const hash = fields.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/.test(hash) || new Set(fields.keys()).size !== fields.size) throw expired();
  fields.delete('hash');
  fields.sort();
  const data = Array.from(fields, ([key, value]) => key + '=' + value).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = createHmac('sha256', key).update(data).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) throw expired();
  const age = Math.floor(Date.now() / 1000) - Number(fields.get('auth_date'));
  if (!Number.isInteger(age) || age < -30 || age > 3600) throw expired();
  let id: number;
  try {
    id = JSON.parse(fields.get('user') ?? '').id;
  } catch {
    throw expired();
  }
  if (!Number.isSafeInteger(id) || id <= 0) throw expired();
  return BigInt(id);
}

function parseId(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n)
    throw new BadRequestException('Mã không hợp lệ.');
  return BigInt(value);
}

function required(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit)
    throw new BadRequestException('Vui lòng kiểm tra lại nội dung.');
  return value.trim();
}

@Controller('support/:bot')
export class SupportController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly tickets: TicketsService,
  ) {}

  private async session(bot: string, raw: unknown) {
    const botId = parseId(bot);
    const shop = await this.prisma.bot.findFirst({
      where: { id: botId, isActive: true }, select: { tokenEncrypted: true, name: true },
    });
    if (!shop) throw expired();
    const telegramUserId = verifyTelegramUser(raw, this.crypto.decrypt(shop.tokenEncrypted));
    const user = await this.prisma.botUser.findFirst({
      where: { botId, telegramUserId, isBlocked: false }, select: { id: true },
    });
    if (!user) throw expired();
    return { name: shop.name, owner: { botId, botUserId: user.id } };
  }

  @Post('list')
  async list(@Param('bot') bot: string, @Body('initData') raw: unknown) {
    const { name, owner } = await this.session(bot, raw);
    const [orders, tickets] = await Promise.all([
      this.prisma.order.findMany({
        where: { ...owner, ...customerOrders }, orderBy: { id: 'desc' },
        select: { id: true, orderCode: true, product: { select: { name: true } } },
      }),
      this.prisma.ticket.findMany({
        where: { ...owner, order: customerOrders }, orderBy: { updatedAt: 'desc' },
        select: {
          id: true, subject: true, status: true, updatedAt: true, order: { select: { orderCode: true } },
          messages: { where: { senderType: { not: 'SYSTEM' } }, orderBy: { id: 'desc' }, take: 1, select: { content: true } },
        },
      }),
    ]);
    return {
      name, orders: orders.map(o => ({ ...o, id: String(o.id) })),
      tickets: tickets.map(({ messages, ...t }) => ({ ...t, id: String(t.id), preview: messages[0]?.content ?? '' })),
    };
  }

  @Post('create')
  async create(@Param('bot') bot: string, @Body() body: Record<string, unknown>) {
    const { owner } = await this.session(bot, body.initData);
    const ticket = await this.tickets.createCustomerTicket({
      ...owner, orderId: parseId(body.orderId), subject: required(body.subject, 120), message: required(body.message, 3000),
    });
    return { id: String(ticket.id) };
  }

  @Post(':id/messages')
  async messages(@Param('bot') bot: string, @Param('id') id: string, @Body('initData') raw: unknown) {
    const { owner } = await this.session(bot, raw);
    const ticket = await this.prisma.ticket.findFirst({
      where: { ...owner, order: customerOrders, id: parseId(id) },
      select: {
        subject: true, status: true, order: { select: { orderCode: true } },
        messages: {
          where: { senderType: { not: 'SYSTEM' } }, orderBy: { id: 'asc' },
          select: { senderType: true, content: true, createdAt: true },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Không tìm thấy yêu cầu.');
    return { ...ticket, id };
  }

  @Post(':id/reply')
  async reply(@Param('bot') bot: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const { owner } = await this.session(bot, body.initData);
    const ticketId = parseId(id);
    const content = required(body.message, 3000);
    await this.prisma.$transaction(async tx => {
      const result = await tx.ticket.updateMany({
        where: { ...owner, order: customerOrders, id: ticketId, status: { not: 'CLOSED' } },
        data: { status: 'NEED_REPLY', hasUnreadCustomerMsg: true },
      });
      if (!result.count) throw new BadRequestException('Yêu cầu đã đóng hoặc không tồn tại.');
      await tx.ticketMessage.create({ data: { ticketId, senderType: 'CUSTOMER', content } });
    });
    return { id };
  }
}
