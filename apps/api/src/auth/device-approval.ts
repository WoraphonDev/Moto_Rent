/**
 * เพดานการเดารหัสอนุมัติเครื่อง 4 ตัว (FIX-SET-06e)
 * - attempts: นับรหัสผิดต่อคำขอ (Valkey · ไม่เก็บในเครื่อง)
 * - lock: ครบเพดานแล้ว → คำขอนี้หมดอายุ เครื่องที่รอต้องเข้าสู่ระบบใหม่ (ล้างเมื่อเข้าสู่ระบบใหม่)
 */
export const APPROVE_MAX_ATTEMPTS = 5;
export const approveAttemptsKey = (deviceId: string) => `devapprove:attempts:${deviceId}`;
export const approveLockKey = (deviceId: string) => `devapprove:locked:${deviceId}`;
