/**
 * ช่องที่ยังผิดตอนกดส่ง สั่นสั้น ๆ 1 ครั้ง (mock p15 · เจ้าของอนุมัติ 5 ธ.ค. 2569 · แบบ validation ของ Gecko UI Kit)
 * - สั่นทั้งกล่อง .field (ชื่อช่อง + ช่อง + ข้อความแดงไปด้วยกัน) · ไม่มี .field = สั่นตัวมันเอง
 * - กดซ้ำ = สั่นใหม่ · ไม่สั่นตอนพิมพ์ (เรียกเฉพาะตอนกดส่ง)
 * - เครื่องที่ตั้ง "ลดการเคลื่อนไหว" ไม่สั่น (globals.css ปิด animation ทั้งหมด)
 */
const SHAKE = 'shake';
const ends = new WeakMap<HTMLElement, (e: AnimationEvent) => void>();

export function shake(el: Element | null | undefined) {
  if (!(el instanceof HTMLElement)) return;
  const old = ends.get(el);
  if (old) el.removeEventListener('animationend', old);
  el.classList.remove(SHAKE);
  void el.offsetWidth; // ให้เบราว์เซอร์เริ่ม animation ใหม่ (สั่นอยู่แล้วกดซ้ำ)
  el.classList.add(SHAKE);
  const done = (e: AnimationEvent) => {
    if (e.animationName !== 'm-shake') return;
    el.classList.remove(SHAKE);
    el.removeEventListener('animationend', done);
    ends.delete(el);
  };
  ends.set(el, done);
  el.addEventListener('animationend', done);
}

/** กล่องที่สั่นของช่องนี้ */
export function shakeHost(field: Element): Element {
  return field.closest('.field') ?? field;
}

/** ทุกช่องที่ยังผิด (aria-invalid="true") ในฟอร์มสั่นพร้อมกัน · เรียกหลังหน้าวาดข้อความผิดเสร็จ */
export function shakeInvalid(root: ParentNode | null | undefined) {
  if (!root) return;
  const hosts = new Set<Element>();
  root.querySelectorAll('[aria-invalid="true"]').forEach((el) => hosts.add(shakeHost(el)));
  hosts.forEach(shake);
}
