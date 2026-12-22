import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PartnerAdminController, PartnerController } from './partner.controller';
import { PartnerService } from './partner.service';

@Module({
  imports: [AuthModule],
  controllers: [PartnerController, PartnerAdminController],
  providers: [PartnerService],
  exports: [PartnerService],
})
export class PartnersModule {}
