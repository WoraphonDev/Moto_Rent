import { z } from 'zod';

/** กฎรหัสผ่านเดียวกับหน้าตั้งรหัสใน mock: อย่างน้อย 8 ตัว และไม่ใช่ชื่อผู้ใช้/เบอร์โทร */
export function passwordSchema() {
  return z.string().min(8, 'password_too_short').max(128, 'password_too_long');
}

/** เหลือแค่ a-z0-9 · ใช้กับทั้งรหัสผ่านและชื่อ ไม่งั้น ton.sairee99 หลุดจาก ton.sairee (ชื่อถูกตัดจุด รหัสไม่ถูกตัด) */
const bare = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

/** กฎเดียวกับ passwordChecks ใน apps/web/src/lib/messages.ts (หน้าเว็บตรวจให้เห็นก่อน · ตรงนี้ตัดสินจริง) */
export function passwordProblems(password: string, avoid: Array<string | null | undefined>): string[] {
  const p = bare(password);
  const problems: string[] = [];
  for (const a of avoid) {
    const n = bare(a ?? '');
    // ชื่อที่ตัดแล้วสั้นกว่า 3 ตัวไม่นับ (กันปฏิเสธรหัสเพราะมี "ab" บังเอิญอยู่)
    if (n.length >= 3 && p.includes(n)) problems.push('password_contains_identity');
  }
  if (/^(.)\1+$/.test(password) || /^(?:0123|1234|2345|3456|4567|5678|6789|abcd|qwer|pass)/i.test(password)) {
    problems.push('password_too_common');
  }
  return [...new Set(problems)];
}
