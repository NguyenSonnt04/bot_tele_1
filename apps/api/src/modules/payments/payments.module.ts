import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsController, PaymentWebhookController, ShopController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { ShopService } from './shop.service';
import { ReconciliationController } from './reconciliation.controller';
import { ReconciliationService } from './reconciliation.service';
import { RefundController } from './refund.controller';
import { RefundService } from './refund.service';

import { FinancialAlerts, FinancialAlertsController } from './financial-alerts';

@Module({
  imports: [AuthModule, OrdersModule],
  controllers: [FinancialAlertsController, RefundController, ReconciliationController, PaymentsController, PaymentWebhookController, ShopController],
  providers: [FinancialAlerts, RefundService, ReconciliationService, PaymentsService, ShopService],
})
export class PaymentsModule {}
