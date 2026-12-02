import { Module } from '@nestjs/common';
import { RateLimiter } from '../common/rate-limit.js';
import { OpsAuthController } from './ops-auth.controller.js';
import { OpsShopsController } from './ops-shops.controller.js';
import { OpsBillingController } from './ops-billing.controller.js';
import { OpsPaymentsController } from './ops-payments.controller.js';
import { OpsNotifyController } from './ops-notify.controller.js';
import { OpsSupportController } from './ops-support.controller.js';
import { OpsMasterController } from './ops-master.controller.js';
import { OpsSettingsController } from './ops-settings.controller.js';
import { OpsAuditController, OpsTeamController } from './ops-team.controller.js';
import { OperatorGuard } from './ops.guard.js';

/** B4 · ฝั่งทีมแพลตฟอร์ม (/v1/ops/*) · ใช้ฐานข้อมูล role แยก (PLATFORM_DB) · ไม่ใช้ SessionGuard ของร้าน */
@Module({
  controllers: [OpsAuthController, OpsShopsController, OpsTeamController, OpsAuditController, OpsBillingController, OpsPaymentsController, OpsNotifyController, OpsSupportController, OpsMasterController, OpsSettingsController],
  providers: [OperatorGuard, RateLimiter],
})
export class OpsModule {}
