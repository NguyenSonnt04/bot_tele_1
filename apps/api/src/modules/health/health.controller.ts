import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { databaseReady } from './database-readiness';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    try {
      const production = process.env.NODE_ENV === 'production';
      if (await databaseReady(this.prisma, production, production)) {
        return { status: 'ok', db: 'ok', timestamp: new Date().toISOString() };
      }
    } catch {
      // Do not return database names or underlying driver errors publicly.
    }
    throw new ServiceUnavailableException({ status: 'degraded', db: 'error', timestamp: new Date().toISOString() });
  }

  @Get()
  async check() {
    let db = 'ok';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      db = 'error';
    }
    return {
      status: db === 'ok' ? 'ok' : 'degraded',
      db,
      timestamp: new Date().toISOString(),
    };
  }
}
