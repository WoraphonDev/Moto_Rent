import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppError } from '../common/http.js';
import { RateLimiter, clientKey } from '../common/rate-limit.js';
import { ChatService } from './chat.service.js';

type RawRequest = Request & { rawBody?: Buffer };
const WEBHOOK_BAD_PER_MIN = 60;

/**
 * ADR 0003 · webhook จาก LINE / Meta (ไม่มี session)
 * - URL มี key สุ่ม 256 บิตของแต่ละการเชื่อมต่อ · ตรวจลายเซ็นกับ body ดิบด้วย secret ของร้านนั้นก่อนทำอะไร
 * - key ไม่มี = 404 · ลายเซ็นผิด = 401 ไม่บันทึกอะไร · ผ่าน = บันทึกแล้วตอบ 200
 */
@Controller('v1/webhooks')
export class ChatWebhooksController {
  constructor(
    private readonly chat: ChatService,
    private readonly limiter: RateLimiter,
  ) {}

  /**
   * LINE/Meta ส่ง webhook ของทุกร้านจาก IP ชุดเดียวกัน → เพดานต่อ IP นับเฉพาะคำขอที่ล้ม (key ผิด/ลายเซ็นผิด)
   * ถ้านับทุกคำขอ ร้านเยอะ = คำขอจริงโดน 429 แล้ว LINE ทิ้งข้อความ (ไม่ส่งซ้ำถ้าร้านไม่เปิด redelivery)
   * เพดานต่อ key (ร้านเดียว) ยังนับทุกคำขอ
   */
  private async guard(req: Request, key: string) {
    if (await this.limiter.exceeded('chat-webhook-bad-ip', clientKey(req), WEBHOOK_BAD_PER_MIN)) {
      throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limited', { retryAfterSeconds: 60 });
    }
    await this.limiter.hit('chat-webhook', key.slice(0, 64), 600, 60);
  }

  private async failed(req: Request, status: HttpStatus, code: string): Promise<never> {
    await this.limiter.hit('chat-webhook-bad-ip', clientKey(req), WEBHOOK_BAD_PER_MIN, 60).catch(() => undefined);
    throw new AppError(status, code);
  }

  @Post('line/:key')
  @HttpCode(200)
  async line(@Param('key') key: string, @Req() req: RawRequest) {
    await this.guard(req, key);
    const r = await this.chat.lineWebhook(key, req.rawBody, req.get('x-line-signature'), req.body);
    if (r === null) return this.failed(req, HttpStatus.NOT_FOUND, 'not_found');
    if (r === false) return this.failed(req, HttpStatus.UNAUTHORIZED, 'bad_signature');
    return { ok: true };
  }

  /** Meta กด "ยืนยันและบันทึก" · ตอบ challenge เป็นข้อความล้วน */
  @Get('meta/:key')
  async metaVerify(@Param('key') key: string, @Query() q: Record<string, unknown>, @Req() req: Request, @Res() res: Response) {
    await this.guard(req, key);
    const challenge = await this.chat.metaVerify(key, q['hub.mode'], q['hub.verify_token'], q['hub.challenge']);
    if (!challenge) {
      await this.limiter.hit('chat-webhook-bad-ip', clientKey(req), WEBHOOK_BAD_PER_MIN, 60).catch(() => undefined);
      res.status(403).json({ error: 'verify_failed' });
      return;
    }
    res.status(200).type('text/plain').set('x-content-type-options', 'nosniff').send(challenge);
  }

  @Post('meta/:key')
  @HttpCode(200)
  async meta(@Param('key') key: string, @Req() req: RawRequest) {
    await this.guard(req, key);
    const r = await this.chat.metaWebhook(key, req.rawBody, req.get('x-hub-signature-256'), req.body);
    if (r === null) return this.failed(req, HttpStatus.NOT_FOUND, 'not_found');
    if (r === false) return this.failed(req, HttpStatus.UNAUTHORIZED, 'bad_signature');
    return { ok: true };
  }
}
