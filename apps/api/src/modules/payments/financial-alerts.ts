import { BadRequestException, Body, ConflictException, Controller, Get, Header, Injectable, Logger, Post, Query, UseGuards } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { IsIn, Matches } from 'class-validator';
import { createHash } from 'node:crypto';
import { CurrentAdmin } from '../../common/decorators/current-admin.decorator';
import { accountingRoles, assertBotAccess } from '../../common/guards/bot-access';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { queueShopNotice } from '../telegram/shop-notices';
import { checks, financialChecks, Finding } from './financial-checks';

class Action {
  @Matches(/^[A-Z_]{3,30}:[A-Z]{1,3}[0-9]{1,19}$/) key!: string;
  @Matches(/^[0-9]{1,19}$/) version!: string;
  @IsIn(['INVESTIGATING','REVIEWED','OPEN']) state!: 'INVESTIGATING' | 'REVIEWED' | 'OPEN';
  @Matches(/^[a-zA-Z0-9._/-]{3,80}$/) caseRef!: string;
}
function bot(value: string) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value)>9223372036854775807n)
    throw new BadRequestException('Mã bot không hợp lệ.');
  return BigInt(value);
}
const keyOf = (r: Finding) => r.code + ':' + r.ref;
const targetType = 'financial_alerts';
const action = 'FINANCIAL_ALERT_ACTION';
const timeout = 30000;

@Injectable()
export class FinancialAlerts {
  private readonly logger = new Logger(FinancialAlerts.name);
  constructor(private readonly db: PrismaService) {}

  list(botId: bigint, actorId: bigint) {
    return this.db.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      const findings = await financialChecks(tx, botId);
      const logs = await tx.auditLog.findMany({
        where: { botId, targetType, action }, orderBy: { id: 'desc' },
        select: { targetId: true, id: true, createdAt: true, actorId: true, metadataRedacted: true },
      });
      type Entry = { version: string; at: Date; actor: string; state: string; caseRef: string };
      const history = new Map<string, Entry[]>();
      for (const log of logs) {
        const k = log.targetId!;
        const { state, caseRef } = log.metadataRedacted as unknown as Action;
        const rows = history.get(k) ?? [];
        rows.push({ version: String(log.id), at: log.createdAt, actor: String(log.actorId), state, caseRef });
        history.set(k, rows);
      }
      const items = findings.map(row => {
        const key = keyOf(row);
        const events = history.get(key) ?? [];
        history.delete(key);
        const [severity, cause, remedy] = checks[row.code];
        return { ...row, key, severity, cause, remedy, events };
      }).sort((a,b) => a.severity.localeCompare(b.severity) || +b.at - +a.at);
      return { botId: String(botId), checkedAt: new Date(), checks: Object.keys(checks).length, items,
        archived: Array.from(history, ([key,events]) => ({ key, events })) };
    }, { isolationLevel: 'RepeatableRead', timeout });
  }

  record(botId: bigint, actorId: bigint, input: Action) {
    return this.db.$transaction(async tx => {
      await assertBotAccess(tx, actorId, botId, accountingRoles);
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'alert/'+botId+'/'+input.key},0))`;
      const previous = await tx.auditLog.findFirst({ where: { botId, targetType, targetId: input.key, action },
        orderBy: { id:'desc' }, select: { id:true } });
      const row = (await financialChecks(tx, botId)).find(r => keyOf(r) === input.key);
      if (!row || String(previous?.id ?? 0n) !== input.version) throw new ConflictException('Cảnh báo đã thay đổi. Hãy tải lại.');
      await tx.auditLog.create({ data: { actorId, botId, action, targetType, targetId: input.key,
        metadataRedacted: { state: input.state, caseRef: input.caseRef, amountVnd: row.amount, severity: checks[row.code][0] } } });
      return { saved: true };
    }, { timeout });
  }

  // Alert decisions cannot silence a live finding. Send at most one aggregate
  // per bot per hour, and no repeated digest for 24 hours, even across restarts.
  async notify(botId: bigint) {
    return this.db.$transaction(async tx => {
      const [lock] = await tx.$queryRaw<{ok:boolean}[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${'digest/'+botId},0)) ok`;
      if (!lock.ok || !await tx.notificationRecipient.count({ where: { botId, financialAlerts: true } })) return;
      const rows = (await financialChecks(tx,botId)).filter(r => checks[r.code][0] !== 'P2');
      if (!rows.length) return;
      const digest = createHash('sha256').update(rows.map(keyOf).sort().join('|')).digest('hex');
      const now = Date.now();
      const prior = await tx.auditLog.findFirst({ where: { botId, targetType, action:'FINANCIAL_ALERT_DIGEST',
        OR: [{ createdAt: { gte:new Date(now-3600000) } }, { targetId:digest, createdAt:{ gte:new Date(now-86400000) } }] } });
      if (prior) return;
      const p0 = rows.filter(r => checks[r.code][0]==='P0').length;
      await queueShopNotice(tx,botId,'financialAlerts', 'BotDesk · P0 ('+p0+') · P1 ('+(rows.length-p0)+'). Mở Cảnh báo hệ thống để kiểm tra.');
      await tx.auditLog.create({data:{botId,targetType,targetId:digest,action:'FINANCIAL_ALERT_DIGEST',metadataRedacted:{p0,p1:rows.length-p0}}});
    }, { timeout });
  }

  @Cron('0 */10 * * * *', { waitForCompletion:true })
  async schedule() {
    if (process.env.NODE_ENV === 'test') return;
    const recipients = await this.db.notificationRecipient.findMany({ where:{financialAlerts:true,bot:{isActive:true}},
      select:{botId:true}, distinct:['botId'] });
    for (const {botId} of recipients) {
      try { await this.notify(botId); }
      catch { this.logger.warn('Không thể tổng hợp cảnh báo cho bot #' + botId); }
    }
  }
}

@Controller('admin/financial-alerts')
@UseGuards(JwtAuthGuard)
export class FinancialAlertsController {
  constructor(private readonly alerts: FinancialAlerts) {}
  @Get() @Header('Cache-Control','no-store')
  list(@Query('bot_id') id: string, @CurrentAdmin() actor: {id:bigint}) {
    return this.alerts.list(bot(id),actor.id);
  }
  @Post() @Header('Cache-Control','no-store')
  update(@Query('bot_id') id: string, @CurrentAdmin() actor: {id:bigint}, @Body() body: Action) {
    return this.alerts.record(bot(id),actor.id,body);
  }
}
