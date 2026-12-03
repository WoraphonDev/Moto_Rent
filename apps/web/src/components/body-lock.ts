/**
 * ล็อกการเลื่อนของหน้า (popup/แผ่นเลือกที่เปิดซ้อนกัน) · นับจำนวนที่ล็อกอยู่ ปลดเมื่อตัวสุดท้ายปิด
 * เดิมแต่ละ popup จำค่าเดิมแล้วคืนเอง → popup ที่เปิดระหว่างอีกตัวกำลังปิด (ท่าปิด 200ms) จำค่า "hidden" แล้วคืนค่านั้นตอนปิด หน้าเลื่อนไม่ได้ค้าง
 */
let locks = 0;
let saved = '';

export function lockBody(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (locks++ === 0) {
    saved = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--locks === 0) document.body.style.overflow = saved;
  };
}
