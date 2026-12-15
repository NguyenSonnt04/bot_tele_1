import { Module } from '@nestjs/common';
import { RecipientsController } from './recipients.controller';
import { CommunityController } from './community.controller';
import { AuthModule } from '../auth/auth.module';
import { TelegramModule } from '../telegram/telegram.module';
import { BotsService } from './bots.service';
import { BotsController } from './bots.controller';

@Module({
  imports: [AuthModule, TelegramModule],
  providers: [BotsService],
  controllers: [BotsController, CommunityController, RecipientsController],
  exports: [BotsService],
})
export class BotsModule {}
