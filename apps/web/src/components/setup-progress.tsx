'use client';

/**
 * ความคืบหน้าการตั้งร้าน (แถบ "ตั้งร้าน 3 จาก 7 · ต่อไป: …") สำหรับหน้าสำเร็จของแต่ละขั้น
 * mock ฌ (เพิ่มหลายคัน) / ฏ (สติกเกอร์) 3 ธ.ค. 2569 · เฉพาะเจ้าของร้าน (GET /v1/owner/setup) · ร้านที่ปล่อยรถแล้ว = ไม่แสดง
 */
import { useMe } from '@/components/shell';
import { useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { setupSteps, type SetupFacts, type SetupStep } from '@/lib/shop-setup';
import styles from './setup-progress.module.css';

export interface SetupProgressData {
  done: number;
  total: number;
  next: SetupStep | undefined;
}

/** reload = เปลี่ยนค่าแล้วโหลดใหม่ (เช่น หลังจดว่าพิมพ์แล้ว) · enabled = false ยังไม่โหลด */
export function useSetupProgress(reload: unknown = 0, enabled = true): SetupProgressData | null {
  const { me } = useMe();
  const owner = me?.role === 'owner' && enabled;
  const setup = useLoad(() => (owner ? api.get<SetupFacts & { released: boolean }>('/v1/owner/setup').then((r) => r.data).catch(() => null) : Promise.resolve(null)), [owner, reload]);
  if (!setup.data || setup.data.released) return null;
  const steps = setupSteps(setup.data);
  return { done: steps.filter((s) => s.done).length, total: steps.length, next: steps.find((s) => !s.done) };
}

export function SetupProgress({ data }: { data: SetupProgressData }) {
  return (
    <div className={styles.progress}>
      <div className={styles.head}>
        <b>
          ตั้งร้าน {data.done} จาก {data.total}
        </b>
        {data.next && <span className="muted">ต่อไป: {data.next.title}</span>}
      </div>
      <div className={styles.bar} role="progressbar" aria-label="ความคืบหน้าการตั้งร้าน" aria-valuemin={0} aria-valuemax={data.total} aria-valuenow={data.done}>
        <span style={{ width: `${Math.round((data.done / data.total) * 100)}%` }} />
      </div>
    </div>
  );
}
