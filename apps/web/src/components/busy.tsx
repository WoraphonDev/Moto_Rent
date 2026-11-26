import type { ReactNode } from 'react';

/** ข้อความในปุ่มระหว่างส่งข้อมูล: วงหมุน + คำบอกว่ากำลังทำอะไร (mock brand · โหลดแบบ 3) · ปุ่มขนาดเท่าเดิม */
export function Busy({ children }: { children: ReactNode }) {
  return (
    <>
      <span className="btn-spin" aria-hidden="true" />
      {children}
    </>
  );
}
