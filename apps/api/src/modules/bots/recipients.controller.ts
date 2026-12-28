import { applyDecorators, BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { Prisma } from '@prisma/client';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { assertBotAccess } from '../../common/guards/bot-access';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TelegramManagerService } from '../telegram/telegram-manager.service';

// Global implicit conversion would turn the string "false" into a consent grant.
function OptionalFlag() {
  return applyDecorators(
    Transform(({ obj, key }) => (obj as Record<string, unknown>)[key]),
    ValidateIf((_dto, value: unknown) => value !== undefined),
    IsBoolean(),
  );
}

class Topics {
  @OptionalFlag() includeFormAnswer?: boolean;
  @OptionalFlag() newOrders?: boolean;
  @OptionalFlag() deposits?: boolean;
  @OptionalFlag() financialAlerts?: boolean;
  @OptionalFlag() orders?: boolean;
  @OptionalFlag() forms?: boolean;
  @OptionalFlag() restocks?: boolean;
}

const chatAddressPattern = /^(?:-?[1-9]\d{0,15}|(?:@|(?:https?:\/\/)?t\.me\/)[a-zA-Z][a-zA-Z0-9_]{3,31}\/?)$/;
const chatAddressHint = 'Nhập Chat ID, @username hoặc link t.me công khai.';

class ChatAddress {
  @IsString() @Matches(chatAddressPattern, { message: chatAddressHint })
  address!: string;
}

class ImportThread extends ChatAddress {
  @IsString() @MaxLength(500) link!: string;
}

function parseTopicLink(link: string) {
  const match = /^(?:https?:\/\/)?t\.me\/(?:c\/([1-9]\d{0,12})|([a-z][a-z0-9_]{3,31}))\/([1-9]\d{0,9})(?:\/([1-9]\d{0,9}))?\/?(?:\?([^#\s]*))?$/i.exec(link.trim());
  if (!match) throw new BadRequestException('Hãy sao chép liên kết của chủ đề trong Telegram.');
  const query = new URLSearchParams(match[5]);
  const queryThread = query.get('thread');
  if (query.has('comment') || (queryThread !== null && (!/^[1-9]\d{0,9}$/.test(queryThread) || (match[4] && queryThread !== match[3]))))
    throw new BadRequestException('Liên kết chủ đề không hợp lệ.');
  const threadId = Number(queryThread ?? match[3]);
  if (threadId > 2147483647) throw new BadRequestException('ID chủ đề không hợp lệ.');
  return { address: match[1] ? String(-1000000000000n - BigInt(match[1])) : '@' + match[2], threadId };
}

class AddRecipient extends Topics {
  @IsString() @Matches(chatAddressPattern, { message: chatAddressHint })
  address!: string;
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) threadId?: number;
}

class ChangeThread {
  @IsInt() @Min(0) @Max(2147483647) threadId!: number;
}

type Admin = { id: bigint };

@Controller('admin/bots/:id/recipients')
@UseGuards(JwtAuthGuard)
export class RecipientsController {
  constructor(private prisma: PrismaService, private telegram: TelegramManagerService) {}

  private async authorize(id: string, admin: Admin) {
    const botId = BigInt(id);
    await assertBotAccess(this.prisma, admin.id, botId, ['OWNER']);
    return botId;
  }

  private async verify(botId: bigint, address: string) {
    const target = address.replace(/^(?:https?:\/\/)?t\.me\//, '@').replace(/\/$/, '');
    try {
      const bot = await this.telegram.getOrCreateBot(botId);
      const chat = await bot.api.getChat(target);
      if (chat.type === 'channel') throw new BadRequestException('Chọn nhóm hoặc cuộc trò chuyện cá nhân.');
      if (chat.type !== 'private') {
        if (!bot.isInited()) await bot.init();
        const member = await bot.api.getChatMember(chat.id, bot.botInfo.id);
        const canSend = member.status === 'creator' || member.status === 'administrator'
          || (member.status === 'member' && chat.permissions?.can_send_messages !== false)
          || (member.status === 'restricted' && member.is_member && member.can_send_messages);
        if (!canSend) throw new BadRequestException('Hãy thêm bot vào nhóm và cấp quyền gửi tin nhắn.');
      }
      return { chatId: String(chat.id), chatType: chat.type, isForum: chat.type === 'supergroup' && !!chat.is_forum,
        title: chat.type === 'private' ? [chat.first_name, chat.last_name].filter(Boolean).join(' ') : chat.title };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException('Bot chưa truy cập được nơi nhận. Kiểm tra Chat ID, thêm bot vào nhóm hoặc bấm Start trong chat riêng.');
    }
  }

  @Post('threads')
  async threads(@Param('id') id: string, @CurrentAdmin() admin: Admin, @Body() dto: ChatAddress) {
    const botId = await this.authorize(id, admin);
    const { chatId, isForum } = await this.verify(botId, dto.address);
    const threads = isForum ? await this.prisma.telegramForumTopic.findMany({
      where: { botId, chatId }, orderBy: { threadId: 'asc' }, select: { threadId: true, name: true },
    }) : [];
    return { chatId, isForum, threads };
  }

  @Post('threads/import')
  async importThread(@Param('id') id: string, @CurrentAdmin() admin: Admin, @Body() dto: ImportThread) {
    const botId = await this.authorize(id, admin);
    const target = parseTopicLink(dto.link);
    const group = await this.verify(botId, dto.address);
    const linkedChatId = target.address.startsWith('@') ? (await this.verify(botId, target.address)).chatId : target.address;
    if (!group.isForum || group.chatId !== linkedChatId) throw new BadRequestException('Liên kết phải thuộc chủ đề trong nhóm đang chọn.');
    if (target.threadId === 1) return { threadId: 0, name: null };
    await this.checkThread(botId, group.chatId, target.threadId);
    const key = { botId, chatId: group.chatId, threadId: target.threadId };
    return this.prisma.telegramForumTopic.upsert({ where: { botId_chatId_threadId: key }, create: key, update: {},
      select: { threadId: true, name: true },
    });
  }

  private async destination(botId: bigint, address: string, threadId: number) {
    const { isForum, ...chat } = await this.verify(botId, address);
    if (!threadId) return { ...chat, threadId: 0, threadName: null };
    if (!isForum) throw new BadRequestException('Nhóm này chưa bật chủ đề.');
    const thread = await this.prisma.telegramForumTopic.findUnique({
      where: { botId_chatId_threadId: { botId, chatId: chat.chatId, threadId } },
    });
    if (!thread) throw new BadRequestException('Gửi /chat_id trong chủ đề cần chọn rồi tải lại danh sách chủ đề.');
    await this.checkThread(botId, chat.chatId, threadId);
    return { ...chat, threadId, threadName: thread.name };
  }

  private async checkThread(botId: bigint, chatId: string, threadId: number) {
    try {
      const bot = await this.telegram.getOrCreateBot(botId);
      await bot.api.sendChatAction(chatId, 'typing', { message_thread_id: threadId });
    } catch {
      throw new BadRequestException('Bot chưa truy cập được chủ đề. Kiểm tra liên kết, trạng thái chủ đề và quyền gửi tin của bot.');
    }
  }

  private handleConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new ConflictException('Nơi nhận và chủ đề này đã có trong danh sách.');
    throw error;
  }

  @Get()
  async list(@Param('id') id: string, @CurrentAdmin() admin: Admin) {
    const botId = await this.authorize(id, admin);
    return this.prisma.notificationRecipient.findMany({ where: { botId }, orderBy: { id: 'asc' } });
  }

  @Post()
  async add(@Param('id') id: string, @CurrentAdmin() admin: Admin, @Body() dto: AddRecipient) {
    const botId = await this.authorize(id, admin);
    const { address, threadId, ...topics } = dto;
    const chat = await this.destination(botId, address, threadId ?? 0);
    try {
      return await this.prisma.notificationRecipient.create({ data: {
        botId, ...chat, ...topics, includeFormAnswer: topics.forms !== false && topics.includeFormAnswer === true,
      } });
    } catch (error) {
      return this.handleConflict(error);
    }
  }

  private async recipient(id: string, key: string, admin: Admin) {
    const botId = await this.authorize(id, admin);
    const row = await this.prisma.notificationRecipient.findFirst({ where: { botId, id: BigInt(key) } });
    if (!row) throw new NotFoundException('Không tìm thấy nơi nhận của bot.');
    return row;
  }

  @Patch(':key')
  async update(@Param('id') id: string, @Param('key') key: string, @CurrentAdmin() admin: Admin, @Body() topics: Topics) {
    const row = await this.recipient(id, key, admin);
    return this.prisma.$transaction(async tx => {
      const [current] = await tx.$queryRaw<{ forms: boolean }[]>`
        SELECT forms FROM notification_recipients
        WHERE id = ${row.id} AND bot_id = ${row.botId} AND thread_id = ${row.threadId} FOR UPDATE
      `;
      if (!current) throw new NotFoundException('Không tìm thấy nơi nhận của bot.');
      const enabled = topics.forms ?? current.forms;
      // Clear legacy hidden grants as well as grants revoked by this request.
      const includeFormAnswer = enabled && (current.forms || topics.includeFormAnswer === true)
        ? topics.includeFormAnswer : false;
      return tx.notificationRecipient.update({ where: { id: row.id }, data: { ...topics, includeFormAnswer } });
    });
  }

  @Patch(':key/thread')
  async changeThread(@Param('id') id: string, @Param('key') key: string, @CurrentAdmin() admin: Admin, @Body() dto: ChangeThread) {
    const row = await this.recipient(id, key, admin);
    const chat = await this.destination(row.botId, row.chatId, dto.threadId);
    try {
      return await this.prisma.notificationRecipient.update({
        where: { id: row.id, threadId: row.threadId },
        data: { ...chat, testedAt: null, ...(row.threadId !== chat.threadId && { includeFormAnswer: false, financialAlerts: false }) },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')
        throw new ConflictException('Nơi nhận đã thay đổi. Vui lòng tải lại trước khi chọn chủ đề.');
      return this.handleConflict(error);
    }
  }

  @Post(':key/check')
  async check(@Param('id') id: string, @Param('key') key: string, @CurrentAdmin() admin: Admin) {
    const row = await this.recipient(id, key, admin);
    const chat = await this.destination(row.botId, row.chatId, row.threadId);
    await this.prisma.notificationRecipient.updateMany({ where: { id: row.id, threadId: row.threadId }, data: { title: chat.title, threadName: chat.threadName } });
    return chat;
  }

  @Post(':key/test')
  async test(@Param('id') id: string, @Param('key') key: string, @CurrentAdmin() admin: Admin) {
    const row = await this.recipient(id, key, admin);
    try {
      const bot = await this.telegram.getOrCreateBot(row.botId);
      await bot.api.sendMessage(row.chatId, 'Tin nhắn kiểm tra từ trang cài đặt của shop.', { message_thread_id: row.threadId || undefined });
    } catch {
      throw new BadRequestException('Gửi thử thất bại. Kiểm tra quyền gửi tin nhắn của bot.');
    }
    const testedAt = new Date();
    await this.prisma.notificationRecipient.updateMany({ where: { id: row.id, threadId: row.threadId }, data: { testedAt } });
    return { ...row, testedAt };
  }

  @Delete(':key')
  async remove(@Param('id') id: string, @Param('key') key: string, @CurrentAdmin() admin: Admin) {
    const row = await this.recipient(id, key, admin);
    return this.prisma.notificationRecipient.delete({ where: { id: row.id } });
  }
}
