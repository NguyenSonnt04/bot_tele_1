import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SupplierApi } from './supplier-api';
import { SupplierFulfillment } from './supplier-fulfillment';
import { SuppliersController } from './suppliers.controller';

@Module({
  imports: [AuthModule],
  controllers: [SuppliersController],
  providers: [SupplierApi, SupplierFulfillment],
  exports: [SupplierApi, SupplierFulfillment],
})
export class SuppliersModule {}
