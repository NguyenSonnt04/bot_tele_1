import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { TicketsModule } from '../tickets/tickets.module';
import { PartnersModule } from '../partners/partners.module';
import { TelegramManagerService } from './telegram-manager.service';
import { OutboxWorker } from './outbox.worker';
import { TelegramController } from './telegram.controller';

@Module({
  imports: [AuthModule, OrdersModule, TicketsModule, PartnersModule],
  providers: [TelegramManagerService, OutboxWorker],
  controllers: [TelegramController],
  exports: [TelegramManagerService],
})
export class TelegramModule {}
