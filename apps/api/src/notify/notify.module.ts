import { Module } from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard.js';
import { RateLimiter } from '../common/rate-limit.js';
import { NotificationsController } from './notifications.controller.js';
import { NotifyService } from './notify.service.js';

/** B7 · แจ้งเตือน (กล่องในแอป + Web Push) */
@Module({
  controllers: [NotificationsController],
  providers: [NotifyService, SessionGuard, RateLimiter],
  exports: [NotifyService],
})
export class NotifyModule {}
