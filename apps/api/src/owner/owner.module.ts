import { Module } from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard.js';
import { FleetCountsController } from './fleet-counts.controller.js';
import { OwnerController } from './owner.controller.js';
import { ShiftsController } from './shifts.controller.js';
import { PlatformInvoicesController } from './platform-invoices.controller.js';
import { PracticeController } from './practice.controller.js';

/** ภาพรวมร้าน (ADR 0002): กะเงินสด · นับรถ · หน้าจอเจ้าของ · ค่าบริการระบบ · โหมดฝึกปล่อยรถ */
@Module({
  controllers: [ShiftsController, FleetCountsController, OwnerController, PlatformInvoicesController, PracticeController],
  providers: [SessionGuard],
})
export class OwnerModule {}
