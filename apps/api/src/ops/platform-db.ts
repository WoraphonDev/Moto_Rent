import { HttpStatus } from '@nestjs/common';
import type { Db } from '@rental/db';
import { AppError } from '../common/http.js';

/** ฝั่งทีมงานปิดอยู่ (ไม่ได้ตั้ง DATABASE_PLATFORM_URL) → 503 · ไม่ตกไปใช้ฐานข้อมูลร้าน */
export function requirePlatformDb(db: Db | null): Db {
  if (!db) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'ops_disabled');
  return db;
}
