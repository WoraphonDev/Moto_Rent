import { Module } from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard.js';
import { TotpService } from '../auth/totp.service.js';
import { RateLimiter } from '../common/rate-limit.js';
import { ChatMediaController } from './chat-media.controller.js';
import { ChatController } from './chat.controller.js';
import { CustomerLineController } from './customer-line.controller.js';
import { ChatService } from './chat.service.js';
import { ChatWebhooksController } from './webhooks.controller.js';

/** ADR 0003 · แชตรวม LINE OA + Messenger + แปลภาษา */
@Module({
  controllers: [ChatController, ChatWebhooksController, ChatMediaController, CustomerLineController],
  providers: [ChatService, SessionGuard, RateLimiter, TotpService],
  exports: [ChatService],
})
export class ChatModule {}
