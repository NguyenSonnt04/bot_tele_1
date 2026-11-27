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

@Controller()
export class TelegramController {
  constructor(private readonly manager: TelegramManagerService) {}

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
  runtimeStatus(@Param('botId') botId: string) {
    return {
      botId: Number(botId),
      pollingRunning: this.manager.isPolling(BigInt(botId)),
    };
  }

  @Post('admin/bots/:botId/check-connection')
  @UseGuards(JwtAuthGuard)
  checkConnection(@Param('botId') botId: string) {
    return this.manager.checkConnection(BigInt(botId));
  }

  @Post('admin/bots/:botId/start-polling')
  @UseGuards(JwtAuthGuard)
  startPolling(@Param('botId') botId: string) {
    return this.manager.startPolling(BigInt(botId));
  }

  @Post('admin/bots/:botId/stop-polling')
  @UseGuards(JwtAuthGuard)
  stopPolling(@Param('botId') botId: string) {
    return this.manager.stopPolling(BigInt(botId));
  }
}
