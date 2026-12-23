import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { existsSync, mkdirSync } from 'fs';
import { AppModule } from './app.module';

// Prevent JSON.stringify crashes if a BigInt (e.g., audit metrics) is serialized
(BigInt.prototype as unknown as { toJSON?: () => string }).toJSON = function () {
  return this.toString();
};

function parseAllowedOrigins(): string[] {
  const fromEnv = process.env.CORS_ORIGINS
    ?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (fromEnv && fromEnv.length > 0) {
    return fromEnv;
  }

  return [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://192.168.0.102:3000',
    'http://192.168.0.103:3000',
  ];
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  const candidates = [
    join(process.cwd(), 'uploads'),
    join(__dirname, '..', 'uploads'),
    join(__dirname, '..', '..', 'uploads'),
  ];
  const uploadsDir = candidates.find((p) => existsSync(p)) ?? candidates[0];

  if (!existsSync(uploadsDir)) {
    mkdirSync(uploadsDir, { recursive: true });
  }

  console.log('📁 Static uploads served from:', uploadsDir);
  app.useStaticAssets(uploadsDir, {
    prefix: '/uploads/',
    maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const allowedOrigins = parseAllowedOrigins();
  app.enableCors({
    origin: (origin, callback) => {
      // Allow non-browser requests (curl, healthchecks, SSR/server-to-server)
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} not allowed by CORS`), false);
    },
    credentials: true,
  });

  app.enableShutdownHooks();

  const port = Number(process.env.PORT) || 3001;
  await app.listen(port);
  console.log(`🚀 Application is running on port: ${port}`);
}

bootstrap();