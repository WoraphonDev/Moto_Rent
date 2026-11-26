import 'reflect-metadata';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';
import { SafeErrorFilter } from './common/error-filter.js';

/** สร้างแอป (ใช้ทั้ง main และเทสต์) */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'], bodyParser: false, rawBody: true });
  // อยู่หลัง Caddy/load balancer 1 ชั้น: เชื่อ X-Forwarded-For ชั้นเดียว เพื่อให้ req.ip เป็น IP จริงของเครื่องลูกข่าย
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // rawBody: webhook ของ LINE/Meta ตรวจลายเซ็นกับ body ดิบ (req.rawBody)
  app.useBodyParser('json', { limit: '256kb' });
  app.use(cookieParser());
  // 500 ที่ไม่ได้ตั้งใจ: log ไม่มีค่าใน query (ข้อความลูกค้า/token/พาสปอร์ต) · ดู common/error-filter.ts
  app.useGlobalFilters(new SafeErrorFilter(app.get(HttpAdapterHost).httpAdapter));
  app.enableShutdownHooks();
  return app;
}
