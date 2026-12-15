import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { bannerDirectory, bannerPrefix } from './modules/categories/category-banner';
import { AppModule } from './app.module';
import { BigIntSerializerInterceptor } from './common/interceptors/bigint.interceptor';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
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
  await app.listen(port);
  console.log(`API server running on http://localhost:${port}/api`);
}

void bootstrap();
