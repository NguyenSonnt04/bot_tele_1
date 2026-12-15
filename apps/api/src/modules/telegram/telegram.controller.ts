import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { TelegramManagerService } from './telegram-manager.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { assertBotAccess } from '../../common/guards/bot-access';
import { PrismaService } from '../../common/prisma/prisma.service';

@Controller()
export class TelegramController {
  constructor(
    private readonly manager: TelegramManagerService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('webhooks/telegram/:botId')
  webhook(
    @Param('botId') botId: string,
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() update: unknown,
  ) {
    return this.manager.handleWebhookUpdate(BigInt(botId), secret, update);
  }

  @Get('admin/bots/:botId/runtime')
  @UseGuards(JwtAuthGuard)
  async runtimeStatus(@Param('botId') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    const id = BigInt(botId);
    await assertBotAccess(this.prisma, admin.id, id);
    return {
      botId: Number(botId),
      pollingRunning: this.manager.isPolling(id),
    };
  }

  @Post('admin/bots/:botId/check-connection')
  @UseGuards(JwtAuthGuard)
  async checkConnection(@Param('botId') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    const id = BigInt(botId);
    await assertBotAccess(this.prisma, admin.id, id, ['OWNER']);
    return this.manager.checkConnection(id);
  }

  @Post('admin/bots/:botId/start-polling')
  @UseGuards(JwtAuthGuard)
  async startPolling(@Param('botId') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    const id = BigInt(botId);
    await assertBotAccess(this.prisma, admin.id, id, ['OWNER']);
    return this.manager.startPolling(id);
  }

  @Post('admin/bots/:botId/stop-polling')
  @UseGuards(JwtAuthGuard)
  async stopPolling(@Param('botId') botId: string, @CurrentAdmin() admin: { id: bigint }) {
    const id = BigInt(botId);
    await assertBotAccess(this.prisma, admin.id, id, ['OWNER']);
    return this.manager.stopPolling(id);
  }
}
