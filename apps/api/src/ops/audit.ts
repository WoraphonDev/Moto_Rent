import { platformAuditLog, type Db, type Tx } from '@rental/db';
import type { OpsCtx } from './context.js';

export interface OpsAuditEntry {
  action: string;
  orgId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** ห้ามใส่รหัสผ่าน/รหัส 2 ชั้น/token · ใส่เฉพาะสิ่งที่ใช้ตรวจย้อนหลัง */
  detail?: Record<string, unknown> | null;
}

/** ประวัติการกระทำของทีมงาน (เพิ่มได้อย่างเดียว) · งานที่เปลี่ยนข้อมูลเรียกในธุรกรรมเดียวกัน */
export async function opsAudit(db: Db | Tx, who: Pick<OpsCtx, 'operatorId' | 'ip'> | { operatorId: string | null; ip: string | null }, e: OpsAuditEntry) {
  await db.insert(platformAuditLog).values({
    operatorId: who.operatorId,
    action: e.action,
    orgId: e.orgId ?? null,
    entityType: e.entityType ?? null,
    entityId: e.entityId ?? null,
    detail: e.detail ?? null,
    ip: who.ip,
  });
}
