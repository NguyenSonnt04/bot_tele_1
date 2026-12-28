import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { CoreModule } from './common/core.module';
import { HealthController } from './modules/health/health.controller';
import { AuthModule } from './modules/auth/auth.module';
import { BotsModule } from './modules/bots/bots.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { ProductsModule } from './modules/products/products.module';
import { AccountsModule } from './modules/accounts/accounts.module';
import { OrdersModule } from './modules/orders/orders.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { UsersModule } from './modules/users/users.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { TelegramModule } from './modules/telegram/telegram.module';
import { OperationsModule } from './modules/operations/operations.module';
import { AccountModule } from './modules/account/account.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PartnersModule } from './modules/partners/partners.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test' || process.env.BOTDESK_ENV_ONLY === 'true',
      envFilePath: ['../../.env', '.env'],
    }),
    ScheduleModule.forRoot(),
    CoreModule,
    AuthModule,
    AccountModule,
    BotsModule,
    CategoriesModule,
    ProductsModule,
    AccountsModule,
    OrdersModule,
    DashboardModule,
    UsersModule,
    TicketsModule,
    TelegramModule,
    OperationsModule,
    PaymentsModule,
    PartnersModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
