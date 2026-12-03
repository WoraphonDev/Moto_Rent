/**
 * รายการตัวเลือกกลางสำหรับช่องแบบพิมพ์ค้นหา (ADR 0004) · ข้อมูลจริงอยู่ใน packages/core ใช้ร่วมกับ API
 */
import { COUNTRIES, DIAL_CODES, THAI_PROVINCES, VEHICLE_COLORS } from '@rental/core';
import type { SearchOption } from '@/components/fields';
import type { PickOption } from '@/components/picker';
import type { AssetType } from '@/lib/api';
import { baht } from '@/lib/format';

/** ประเทศ (สัญชาติ): ค้นได้ทั้งชื่อไทย ชื่ออังกฤษ และรหัส · ประเทศที่ลูกค้าเกาะเต่ามาบ่อยขึ้นก่อน */
const FREQUENT = ['DE', 'GB', 'FR', 'NL', 'IL', 'US', 'AU', 'SE', 'DK', 'IT', 'ES', 'CH', 'RU', 'KR', 'CN', 'JP'];
export const COUNTRY_OPTIONS: SearchOption[] = [
  ...FREQUENT.map((c) => COUNTRIES.find((x) => x[0] === c)!).filter(Boolean),
  ...COUNTRIES.filter((x) => !FREQUENT.includes(x[0])),
].map(([value, label, en]) => ({ value, label, keywords: en, hint: value }));

/** รหัสโทรตามประเทศ (ADR 0004 ขั้น 3) · ไทยขึ้นก่อน แล้วประเทศที่มาบ่อย · value = รหัส ISO (ประเทศที่ใช้รหัสโทรร่วมกันแยกกันได้) */
export const DIAL_OPTIONS: Array<{ iso: string; dial: string; label: string; keywords?: string }> = [
  ['TH', 'ไทย', 'Thailand'] as const,
  ...COUNTRY_OPTIONS.filter((o) => o.value !== 'TH').map((o) => [o.value, o.label, o.keywords ?? ''] as const),
].map(([iso, th, en]) => ({ iso, dial: DIAL_CODES[iso] ?? '', label: `+${DIAL_CODES[iso] ?? ''} ${th}`, keywords: `${en} ${iso}` }));

export const PROVINCE_OPTIONS: SearchOption[] = THAI_PROVINCES.map((p) => ({ value: p, label: p }));

export const COLOR_NAMES: string[] = VEHICLE_COLORS.map((c) => c[0]);

/** ตัวเลือกประเภท (mock จ): ชื่อ · บรรทัดรอง รหัสนำหน้าและจำนวนคัน · ราคาต่อวันชิดขวา */
export function typeOptions(types: Array<Pick<AssetType, 'id' | 'name' | 'codePrefix' | 'unitCount' | 'pricePerDay' | 'tracking'>>): PickOption[] {
  return types.map((t) => ({
    value: t.id,
    label: t.name,
    hint: [t.codePrefix ? `${t.codePrefix}…` : '', t.tracking === 'unit' ? `${t.unitCount} คัน` : ''].filter(Boolean).join(' · ') || undefined,
    aside: `${baht(t.pricePerDay)}/วัน`,
    keywords: t.codePrefix ?? undefined,
  }));
}
