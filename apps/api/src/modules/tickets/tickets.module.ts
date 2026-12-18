import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TicketsService } from './tickets.service';
import { TicketsController } from './tickets.controller';
import { SupportController } from './support.controller';

@Module({
  imports: [AuthModule],
  providers: [TicketsService],
  controllers: [TicketsController, SupportController],
  exports: [TicketsService],
})
export class TicketsModule {}
