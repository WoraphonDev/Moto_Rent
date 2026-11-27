'use client';

import { useId, useState, type ReactNode } from 'react';
import { Modal } from './motion';
import s from './fold.module.css';

/**
 * ส่วนที่ยังไม่ได้ใช้ / นาน ๆ ใช้ที (เจ้าของ 27 พ.ย. 2569)
 * - หน้าจอเหลือแถวเดียว: ชื่อ + สรุปค่าตอนนี้ 1 บรรทัด + สถานะ + ลูกศร ›
 * - กดแล้วเปิดเป็น popup (เจ้าของ: "dropdown น่าเกลียด กดดูรายละเอียดให้ใช้ popup") · ไม่กางลงในหน้า
 * - defaultOpen = ส่วนนี้ร้านใช้อยู่ → แสดงเต็มในหน้าเลย (ไม่ต้องกดเปิด)
 * children เป็นฟังก์ชันได้ เพื่อปิด popup เองหลังบันทึกสำเร็จ: {(close) => <Form onDone={close} />}
 */
export function Fold({
  title,
  summary,
  status,
  defaultOpen = false,
  plain = false,
  width = 560,
  children,
  className,
}: {
  title: ReactNode;
  summary?: ReactNode;
  status?: ReactNode;
  defaultOpen?: boolean;
  /** แถวในการ์ด (ไม่มีกรอบการ์ดของตัวเอง) */
  plain?: boolean;
  /** ความกว้าง popup บนคอม */
  width?: number;
  children: ReactNode | ((close: () => void) => ReactNode);
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const close = () => setOpen(false);
  const body = typeof children === 'function' ? children(close) : children;

  // ใช้อยู่ = แสดงเต็มในหน้า
  if (defaultOpen)
    return (
      <section className={`${plain ? s.plainOpen : `card ${s.card}`} ${className ?? ''}`} aria-labelledby={`${id}-t`}>
        <div className={s.headStatic}>
          <span className={s.t}>
            <b id={`${id}-t`}>{title}</b>
            {summary && <span className="muted">{summary}</span>}
          </span>
          {status}
        </div>
        <div className={s.body}>{body}</div>
      </section>
    );

  return (
    <>
      <button type="button" className={`${plain ? s.rowPlain : `card ${s.row}`} ${className ?? ''}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className={s.t}>
          <b>{title}</b>
          {summary && <span className="muted">{summary}</span>}
        </span>
        {status}
        <svg className={s.chev} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
      <Modal open={open} onClose={close} title={title} headExtra={status} width={width} labelledBy={`${id}-m`}>
        <div className="dialog-body">{body}</div>
      </Modal>
    </>
  );
}
