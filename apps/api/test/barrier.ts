// ตัวกั้นแบบกำหนดลำดับได้ (deterministic) สำหรับเทสต์ concurrency · ไม่ใช้ sleep
// ถือ lock ของตารางไว้ในธุรกรรมของ owner → คำขอที่ต้องเขียนตารางนั้นหยุดรอ · รอจน pg_stat_activity เห็นว่ารอจริง แล้วค่อยปล่อย
import { createDb } from '@rental/db';

const OWNER_URL = process.env.DATABASE_OWNER_URL ?? 'postgres://rental_owner:rental_owner_dev@localhost:54330/rental';

export interface Gate {
  release(): Promise<void>;
}

let ownerDb: ReturnType<typeof createDb> | null = null;
export function owner() {
  ownerDb ??= createDb(OWNER_URL, 4);
  return ownerDb;
}
export async function closeOwner() {
  if (ownerDb) await ownerDb.$client.end();
  ownerDb = null;
}

/** ถือ lock ตาราง (เช่น 'branches IN SHARE MODE') จนกว่าจะ release */
export async function hold(lock: string): Promise<Gate> {
  const c = await owner().$client.connect();
  await c.query('BEGIN');
  await c.query(`LOCK TABLE ${lock}`);
  return {
    async release() {
      await c.query('COMMIT');
      c.release();
    },
  };
}

/** ถือ lock แถว + ทำคำสั่งในธุรกรรมเดียว (เช่น เปลี่ยนรหัสผ่าน) แล้ว commit ตอน release */
export async function holdTx(...statements: Array<[string, unknown[]]>): Promise<Gate> {
  const c = await owner().$client.connect();
  await c.query('BEGIN');
  for (const [q, p] of statements) await c.query(q, p);
  return {
    async release() {
      await c.query('COMMIT');
      c.release();
    },
  };
}

/** รอจนมี backend ที่ query ตรง pattern หยุดรอ lock อย่างน้อย n ตัว (เงื่อนไขจริง ไม่ใช่เวลาตายตัว) */
export async function waitBlocked(pattern: string, n = 1, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const r = await owner().$client.query<{ n: string }>(
      `select count(*) as n from pg_stat_activity where wait_event_type = 'Lock' and query ilike $1 and pid <> pg_backend_pid()`,
      [pattern],
    );
    if (Number(r.rows[0]!.n) >= n) return;
    if (Date.now() > deadline) throw new Error(`timeout waiting for ${n} blocked backend(s) matching ${pattern}`);
    await new Promise((res) => setImmediate(res));
  }
}

/** เริ่มคำขอ supertest โดยไม่รอผล · settled() บอกว่าคำตอบกลับมาแล้วหรือยัง */
export function start<T>(req: PromiseLike<T>): { result: Promise<T>; settled: () => boolean } {
  let done = false;
  const result = Promise.resolve(req).finally(() => {
    done = true;
  });
  return { result, settled: () => done };
}
