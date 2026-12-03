import { Body, Controller, Get, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { PRACTICE_STEPS, practiceComplete } from '@rental/core';
import { withTenant, type Db } from '@rental/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { Auth, Roles, type AuthCtx } from '../auth/context.js';
import { SessionGuard } from '../auth/session.guard.js';
import { dbCall } from '../common/db-errors.js';
import { parse } from '../common/http.js';
import { DB } from '../infra.js';

const stepBody = z.object({ step: z.enum(PRACTICE_STEPS) });

type StepRow = {
  step: string;
  first_done_at: Date;
  last_done_at: Date;
};

/**
 * โหมดฝึกปล่อยรถ (mock "ร้านเปิดใช้เอง" ส่วนที่ 3 · อนุมัติ 2026-12-03)
 * ฝึกทั้งหมดทำในเครื่อง (รถฝึก ลูกค้าตัวอย่าง รูปไม่อัปโหลด) · API นี้เก็บแค่ใครฝึกขั้นไหนเสร็จ
 * ไม่สร้างสัญญา/บิล/กะ/รูป จึงไม่มีทางเกิดค่าบริการ 6 บาท · ไม่บังคับฝึกก่อนปล่อยรถจริง
 */
@Controller('v1/practice')
@UseGuards(SessionGuard)
export class PracticeController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** ความคืบหน้าของตัวเอง */
  @Get()
  async mine(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => progress((await tx.execute<StepRow>(sql`select step, first_done_at, last_done_at from practice_steps where user_id = ${a.userId}`)).rows));
  }

  /** ฝึกขั้นนี้เสร็จ (ฝึกซ้ำ = อัปเดตเวลาล่าสุด) */
  @Post('steps')
  @HttpCode(200)
  async done(@Auth() a: AuthCtx, @Body() body: unknown) {
    const { step } = parse(stepBody, body);
    return dbCall(() =>
      withTenant(this.db, a, async (tx) => {
        await tx.execute(sql`
          insert into practice_steps (org_id, user_id, step) values (${a.orgId}, ${a.userId}, ${step})
          on conflict (org_id, user_id, step) do update set last_done_at = now()`);
        return progress((await tx.execute<StepRow>(sql`select step, first_done_at, last_done_at from practice_steps where user_id = ${a.userId}`)).rows);
      }),
    );
  }

  /** หน้าพนักงาน คอลัมน์ "ฝึกปล่อยรถ" · เจ้าของ/ผู้จัดการ (RLS ให้เห็นทั้งร้าน) */
  @Get('staff')
  @Roles('owner', 'manager')
  async staff(@Auth() a: AuthCtx) {
    return withTenant(this.db, a, async (tx) => {
      const rows = (await tx.execute<StepRow & { user_id: string }>(sql`select user_id, step, first_done_at, last_done_at from practice_steps`)).rows;
      const by = new Map<string, StepRow[]>();
      for (const r of rows) by.set(r.user_id, [...(by.get(r.user_id) ?? []), r]);
      return { members: [...by].map(([userId, steps]) => ({ userId, ...progress(steps) })) };
    });
  }
}

/** done = ขั้นที่เคยฝึกเสร็จ (เรียงตามลำดับฝึก) · completedAt = เวลาที่ฝึกครบ 5 ขั้นครั้งแรก */
function progress(rows: StepRow[]) {
  const done = PRACTICE_STEPS.filter((s) => rows.some((r) => r.step === s));
  const complete = practiceComplete(done);
  const completedAt = complete ? new Date(Math.max(...rows.map((r) => new Date(r.first_done_at).getTime()))).toISOString() : null;
  const lastAt = rows.length ? new Date(Math.max(...rows.map((r) => new Date(r.last_done_at).getTime()))).toISOString() : null;
  return { done, complete, completedAt, lastAt };
}
