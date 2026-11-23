import { Module } from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard.js';
import { RateLimiter } from '../common/rate-limit.js';
import { SupportContactController, SupportController } from './support.controller.js';

/** B8 · ขอความช่วยเหลือ (SUP-01) + โต้แย้งยอด (BIL-04) */
@Module({ controllers: [SupportContactController, SupportController], providers: [SessionGuard, RateLimiter] })
export class SupportModule {}
