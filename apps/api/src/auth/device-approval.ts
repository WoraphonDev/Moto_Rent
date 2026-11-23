/**
 * เพดานการเดารหัสอนุมัติเครื่อง 4 ตัว (FIX-SET-06e)
 * - attempts: นับรหัสผิดต่อคำขอ (Valkey · ไม่เก็บในเครื่อง)
 * ครบเพดานแล้ว → แถวเครื่องเป็น cancelled (ฐานข้อมูล) · เครื่องที่รอได้ expired · เข้าระบบใหม่ได้คำขอใหม่ (cookie เครื่องใหม่)
 */
export const APPROVE_MAX_ATTEMPTS = 5;
export const approveAttemptsKey = (deviceId: string) => `devapprove:attempts:${deviceId}`;
