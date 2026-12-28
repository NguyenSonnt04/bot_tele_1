import { BadRequestException, Body, Controller, Get, Header, Post, Query, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsUUID, Matches } from 'class-validator';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ReconciliationService } from './reconciliation.service';

const raw = () => Transform(({ obj, key }) => obj[key], { toClassOnly: true });

class ClosePeriodDto {
  @raw() @IsUUID('4')
  requestId!: string;

  @raw() @Matches(/^[a-f0-9]{64}$/)
  version!: string;

  @raw() @Matches(/^(0|[1-9][0-9]{0,24})$/)
  bankInVnd!: string;

  @raw() @Matches(/^(0|[1-9][0-9]{0,24})$/)
  bankOutVnd!: string;

  @raw() @Matches(/^[^\s\p{C}][^\p{C}]{1,98}[^\s\p{C}]$/u)
  statementRef!: string;
}

class LateReceiptDto {
  @raw() @IsUUID('4')
  requestId!: string;

  @raw() @Matches(/^[1-9]\d{0,18}$/)
  transactionId!: string;

  @raw() @Matches(/^[1-9]\d{0,18}$/)
  amountVnd!: string;

  @raw() @Matches(/^[^\s\p{C}][^\p{C}]{1,98}[^\s\p{C}]$/u)
  statementRef!: string;

  @raw() @IsIn(['REQUEST', 'APPROVE'])
  decision!: 'REQUEST' | 'APPROVE';
}

function botId(id: string) {
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
    throw new BadRequestException('Mã bot không hợp lệ.');
  }
  return BigInt(id);
}

@Controller('admin/payments/reconciliation')
@UseGuards(JwtAuthGuard)
export class ReconciliationController {
  constructor(private readonly service: ReconciliationService) {}

  @Post('late')
  @Header('Cache-Control', 'no-store')
  late(@Query('bot_id') id: string, @Query('date') date: string, @CurrentAdmin() actor: { id: bigint },
    @Body() input: LateReceiptDto) {
    if (BigInt(input.transactionId) > 9223372036854775807n) throw new BadRequestException('Mã biên lai không hợp lệ.');
    return this.service.late(botId(id), actor.id, date, input);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  view(@Query('bot_id') id: string, @Query('date') date: string, @CurrentAdmin() actor: { id: bigint }) {
    return this.service.run(botId(id), actor.id, date);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  close(@Query('bot_id') id: string, @Query('date') date: string, @CurrentAdmin() actor: { id: bigint },
    @Body() input: ClosePeriodDto) {
    return this.service.run(botId(id), actor.id, date, input);
  }
}
