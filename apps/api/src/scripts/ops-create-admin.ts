// สร้างผู้ดูแลแพลตฟอร์มคนแรก (B4 · ไม่มีหน้าสมัครทีมงาน)
// ใช้: pnpm --filter @rental/api ops:create-admin   (ต้องตั้ง DATABASE_PLATFORM_URL)
// รหัสผ่านพิมพ์ใน terminal (ไม่แสดงบนจอ · ไม่รับทาง argument/env เพื่อไม่ค้างใน shell history หรือ log)
// เข้าระบบครั้งแรกที่ /ops/login จะถูกบังคับตั้งยืนยันตัวตน 2 ชั้นก่อนใช้งาน
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { createDb } from '@rental/db';
import { createOperator } from '../ops/operators.js';

const url = process.env.DATABASE_PLATFORM_URL;
if (!url) {
  console.error('DATABASE_PLATFORM_URL is required');
  process.exit(1);
}

let muted = false;
const out = new Writable({
  write(chunk, _enc, cb) {
    if (!muted) process.stdout.write(chunk);
    cb();
  },
});
const tty = !!process.stdin.isTTY;
const rl = createInterface({ input: process.stdin, output: out, terminal: tty });
// อ่านทีละบรรทัด (ใช้ได้ทั้งพิมพ์เองและส่งผ่าน pipe)
const lines: string[] = [];
let waiting: ((line: string) => void) | null = null;
rl.on('line', (line) => {
  if (waiting) {
    const w = waiting;
    waiting = null;
    w(line);
  } else lines.push(line);
});
const ask = (q: string, hidden = false) =>
  new Promise<string>((resolve, reject) => {
    process.stdout.write(q);
    muted = hidden && tty;
    const done = (a: string) => {
      muted = false;
      if (hidden) process.stdout.write('\n');
      resolve(a.trim());
    };
    const next = lines.shift();
    if (next !== undefined) done(next);
    else {
      waiting = done;
      rl.once('close', () => reject(new Error('input ended')));
    }
  });

const db = createDb(url, 1);
try {
  const username = await ask('ชื่อผู้ใช้ทีมงาน (เช่น op.admin): ');
  const displayName = await ask('ชื่อที่แสดง: ');
  const password = await ask('รหัสผ่าน (อย่างน้อย 8 ตัว): ', true);
  const again = await ask('รหัสผ่านอีกครั้ง: ', true);
  if (password !== again) throw new Error('passwords do not match');
  const id = await createOperator(db, { username, displayName, password, roles: ['admin'] });
  console.log(`สร้างผู้ดูแลแล้ว (${id}) · เข้าระบบที่ /ops/login แล้วตั้ง 2 ชั้น`);
} catch (e) {
  const issues = (e as { issues?: Array<{ message: string }> }).issues;
  console.error(`ไม่สำเร็จ: ${issues?.[0]?.message ?? (e as Error).message}`);
  process.exitCode = 1;
} finally {
  rl.close();
  await db.$client.end();
}
