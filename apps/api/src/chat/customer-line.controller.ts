import { Controller, Delete, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { RateLimiter } from '../common/rate-limit.js';
import { ChatService } from './chat.service.js';

/**
 * ADR 0004 ขั้น 3 · เชื่อม LINE ของลูกค้า (mock "ContactLine")
 * - POST: ขอรหัสครั้งเดียว + ลิงก์เปิดแชตร้านพร้อม "เชื่อม <รหัส>" (หน้าเว็บทำเป็น QR) · พนักงานทุกบทบาท (ทำตอนปล่อยเช่า)
 * - DELETE: เลิกผูก · เจ้าของ/ผู้จัดการ
 * สถานะการเชื่อมอยู่ใน GET /v1/customers/:id (ช่อง line) · หน้าเว็บถามซ้ำระหว่างรอลูกค้ากดส่ง
 */
@Controller('v1/customers/:id/line')
@UseGuards(SessionGuard)
export class CustomerLineController {
  constructor(
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Post('link')
  @HttpCode(200)
  async link(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.limiter.hit('line-link', a.orgId, 60, 600);
    return this.chat.startCustomerLink(a, id);
  }

  @Delete()
  @Roles('owner', 'manager')
  async unlink(@Auth() a: AuthCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.chat.unlinkCustomer(a, id);
  }
}
