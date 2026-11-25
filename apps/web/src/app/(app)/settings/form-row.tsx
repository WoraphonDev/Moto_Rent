import type { ReactNode } from 'react';
import f from './settings-form.module.css';

/** หัวข้อในฟอร์มตั้งค่า (mock settings แบบ 1): ซ้ายชื่อ+คำอธิบาย ขวาช่องกรอก · มือถือเรียงลง */
export function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className={f.row}>
      <div className={f.rowHead}>
        <b>{title}</b>
        {hint && <span className="muted">{hint}</span>}
      </div>
      <div className={f.rowBody}>{children}</div>
    </div>
  );
}
