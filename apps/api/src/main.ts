import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response, NextFunction } from 'express';
import { bannerDirectory, bannerPrefix } from './modules/categories/category-banner';
import { AppModule } from './app.module';
import { HealthController } from './modules/health/health.controller';
import { assertStoredKeys } from './modules/health/restore-verification';
import { PrismaService } from './common/prisma/prisma.service';
import { CryptoService } from './common/crypto/crypto.service';
import { BigIntSerializerInterceptor } from './common/interceptors/bigint.interceptor';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Check before app.listen() runs module initialization and starts bot polling.
  if (process.env.NODE_ENV === 'production') {
    try {
      await app.get(HealthController).ready();
      await assertStoredKeys(app.get(PrismaService), app.get(CryptoService));
    } catch {
      console.error('Database preflight failed. Check runtime grants, connectivity, writable primary, triggers, constraints, notification columns and stored key compatibility.');
      process.exitCode = 1;
      await app.close();
      return;
    }
  }
  app.enableShutdownHooks();
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useStaticAssets(bannerDirectory, { prefix: bannerPrefix, index: false, dotfiles: 'deny' });

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.useGlobalInterceptors(new BigIntSerializerInterceptor());

  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.API_BIND_HOST?.trim();
  if (host) await app.listen(port, host);
  else await app.listen(port);
  console.log(`API server running on port ${port}`);
}

void bootstrap();
