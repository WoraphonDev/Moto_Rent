import type { Asset } from './api';

/** ตัวพิมพ์เล็ก ไม่มีช่องว่าง/ขีด · "C 03" "c-03" "C03" = ตัวเดียวกัน */
export const squash = (s: string) => s.toLowerCase().replace(/[\s\-_.]/g, '');

/**
 * ค้นรถจากรายการที่โหลดไว้แล้ว (ช่องค้นหาบนแถบบน)
 * ตรงรหัสก่อน · ขึ้นต้นรหัส · ทะเบียน · ห้อง/ชื่อคนเช่า · รุ่น/สี
 */
export function matchVehicles(assets: Asset[], term: string, limit = 6): Asset[] {
  const q = squash(term);
  if (!q) return [];
  const raw = term.trim().toLowerCase();
  const scored: Array<[number, Asset]> = [];
  for (const a of assets) {
    if (a.status === 'retired') continue;
    const code = squash(a.code);
    let score = 0;
    if (code === q) score = 100;
    else if (code.startsWith(q)) score = 80;
    else if (a.plate && squash(a.plate).includes(q)) score = 60;
    else if (a.hotelRoom && squash(a.hotelRoom) === q) score = 50;
    else if (raw.length >= 2 && a.customerName && a.customerName.toLowerCase().includes(raw)) score = 40;
    else if (raw.length >= 2 && `${a.model ?? ''} ${a.typeName} ${a.color ?? ''}`.toLowerCase().includes(raw)) score = 20;
    if (score) scored.push([score, a]);
  }
  return scored
    .sort((x, y) => y[0] - x[0] || x[1].code.localeCompare(y[1].code, 'en', { numeric: true }))
    .slice(0, limit)
    .map(([, a]) => a);
}
