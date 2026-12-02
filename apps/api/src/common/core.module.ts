import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma/prisma.service';
import { CryptoService } from './crypto/crypto.service';
import { AuditService } from './audit/audit.service';
import { PlanService } from './plan/plan.service';

@Global()
@Module({
  providers: [PrismaService, CryptoService, AuditService, PlanService],
  exports: [PrismaService, CryptoService, AuditService, PlanService],
})
export class CoreModule {}
