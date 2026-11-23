import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDb, type Db } from '@rental/db';
import { Redis } from 'ioredis';
import { CONFIG, loadConfig, type Config } from './config.js';

export const DB = Symbol('DB');
export const VALKEY = Symbol('VALKEY');
/** ฐานข้อมูลฝั่งทีมแพลตฟอร์ม (role แยก) · null = ไม่ได้เปิดฝั่งทีมงาน */
export const PLATFORM_DB = Symbol('PLATFORM_DB');
/** B10 · งานเบื้องหลัง (role rental_worker) · null = ไม่ได้ตั้ง */
export const WORKER_DB = Symbol('WORKER_DB');

/** ทรัพยากรที่ใช้ร่วมทั้งแอป · แอปไม่เก็บ state ในเครื่อง (session/rate limit อยู่ใน Postgres/Valkey) จึงรันกี่เครื่องก็ได้ */
@Global()
@Module({
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    { provide: DB, inject: [CONFIG], useFactory: (c: Config) => createDb(c.DATABASE_APP_URL) },
    { provide: PLATFORM_DB, inject: [CONFIG], useFactory: (c: Config) => (c.DATABASE_PLATFORM_URL ? createDb(c.DATABASE_PLATFORM_URL, 4) : null) },
    { provide: WORKER_DB, inject: [CONFIG], useFactory: (c: Config) => (c.DATABASE_WORKER_URL ? createDb(c.DATABASE_WORKER_URL, 2) : null) },
    {
      provide: VALKEY,
      inject: [CONFIG],
      useFactory: (c: Config) => new Redis(c.VALKEY_URL, { maxRetriesPerRequest: 2, lazyConnect: false }),
    },
  ],
  exports: [CONFIG, DB, VALKEY, PLATFORM_DB, WORKER_DB],
})
export class InfraModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(PLATFORM_DB) private readonly platformDb: Db | null,
    @Inject(WORKER_DB) private readonly workerDb: Db | null,
  ) {}

  async onApplicationShutdown() {
    await Promise.allSettled([this.db.$client.end(), this.valkey.quit(), this.platformDb?.$client.end(), this.workerDb?.$client.end()]);
  }
}
