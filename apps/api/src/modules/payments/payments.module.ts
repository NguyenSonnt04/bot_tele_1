import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsController, PaymentWebhookController, ShopController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { ShopService } from './shop.service';

@Module({
  imports: [AuthModule, OrdersModule],
  controllers: [PaymentsController, PaymentWebhookController, ShopController],
  providers: [PaymentsService, ShopService],
})
export class PaymentsModule {}
