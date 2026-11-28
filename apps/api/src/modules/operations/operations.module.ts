import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import {
  AuditController,
  BroadcastController,
  ExportsController,
  StaffController,
} from './operations.controller';
import { StaffService } from './staff.service';
import { OperationsService } from './operations.service';

@Module({
  imports: [AuthModule],
  controllers: [
    StaffController,
    AuditController,
    BroadcastController,
    ExportsController,
  ],
  providers: [StaffService, OperationsService],
})
export class OperationsModule {}
