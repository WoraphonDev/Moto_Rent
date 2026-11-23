import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { OperatorRole } from '@rental/db';
import type { Request } from 'express';

/** cookie ของทีมงาน · แยกชื่อจาก cookie ร้าน (`rs`) · guard ฝั่งร้านไม่อ่านตัวนี้ และ guard ทีมงานไม่อ่าน `rs` */
export const OPS_COOKIE = 'os';

export type OpsStage = 'totp' | 'enroll' | 'full';

export interface OpsCtx {
  sessionId: string;
  operatorId: string;
  username: string;
  displayName: string;
  roles: OperatorRole[];
  stage: OpsStage;
  expiresAt: Date;
  ip: string | null;
}

export type OpsRequest = Request & { ops?: OpsCtx };

export const Ops = createParamDecorator((_: unknown, ctx: ExecutionContext): OpsCtx => {
  const req = ctx.switchToHttp().getRequest<OpsRequest>();
  if (!req.ops) throw new Error('Ops used on a route without OperatorGuard');
  return req.ops;
});

export const OPS_ROLES_KEY = 'opsRoles';
/** บทบาทที่เรียก route ได้ · ไม่ใส่ = ทีมงานทุกบทบาท */
export const OpsRoles = (...roles: OperatorRole[]) => SetMetadata(OPS_ROLES_KEY, roles);

export const OPS_STAGES_KEY = 'opsStages';
/** route ที่ใช้ได้ก่อนผ่าน 2 ชั้น (ตั้ง 2 ชั้น / ใส่รหัส / ดูตัวเอง / ออกจากระบบ) · ไม่ใส่ = ต้อง full */
export const OpsStages = (...stages: OpsStage[]) => SetMetadata(OPS_STAGES_KEY, stages);

export const hasRole = (o: Pick<OpsCtx, 'roles'>, ...roles: OperatorRole[]) => roles.some((r) => o.roles.includes(r));
