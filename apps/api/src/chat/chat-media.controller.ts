import { createHash } from 'node:crypto';
import { Controller, Get, HttpStatus, Inject, Param, Req, Res } from '@nestjs/common';
import type { Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { AppError } from '../common/http.js';
import { clientKey, RateLimiter } from '../common/rate-limit.js';
import { STORAGE, type Storage } from '../common/storage.js';
import { DB } from '../infra.js';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * ADR 0003 · รูปที่ร้านส่งถึงลูกค้า · LINE/Meta ดึงจากลิงก์นี้ (ไม่มี session)
 * token สุ่ม 32 ไบต์ (เก็บแค่ sha256) · ใช้ได้เฉพาะรูปแชตขาออก ไม่เกิน 90 วัน · token ผิด/หมดอายุ = 404 เหมือนกันหมด
 */
@Controller('v1/public/chat-media')
export class ChatMediaController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: Storage,
    private readonly limiter: RateLimiter,
  ) {}

  @Get(':token')
  async get(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    // LINE/Meta ดึงจากเครื่องชุดเดียวกันหลายครั้ง · เพดานกว้างพอ แต่กันการเดา token แบบรัว
    await this.limiter.hit('pub-chat-media', clientKey(req), 600, 600);
    if (!TOKEN_RE.test(token)) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    const hash = createHash('sha256').update(token).digest('hex');
    const [row] = (await this.db.execute<{ storage_key: string; content_type: string; size_bytes: number }>(sql`select * from pub.chat_media(${hash})`)).rows;
    if (!row) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    const f = await this.storage.get(row.storage_key).catch(() => null);
    if (!f) throw new AppError(HttpStatus.NOT_FOUND, 'not_found');
    res.status(200).set({
      'content-type': row.content_type,
      'content-length': String(row.size_bytes),
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
      'referrer-policy': 'no-referrer',
    });
    f.body.on('error', () => res.destroy());
    f.body.pipe(res);
  }
}
