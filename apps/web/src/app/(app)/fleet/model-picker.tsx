'use client';

/**
 * แบรนด์ → รุ่น → ปีรุ่น จากข้อมูลหลัก (ADR 0004 ขั้น 2 · mock "MasterData" เจ้าของอนุมัติ 2 ธ.ค. 2569)
 * - ไม่มีช่องพิมพ์รุ่นอิสระ · ไม่เจอรุ่น = "ขอเพิ่มรุ่น" → บันทึกรถได้ทันที รุ่นขึ้น "รอทีมงานตรวจ"
 * - ชื่อที่เปลี่ยนตามปีเป็นรุ่นเดียว · ปีรุ่นเลือกที่คันนี้
 * - รถเก่าที่พิมพ์รุ่นไว้ก่อนมีรายการ: แสดง "รุ่นเดิม" · ไม่แตะ = ไม่เปลี่ยน
 */
import { api } from '@/lib/api';
import { useLoad } from '@/components/ui';

export interface Catalog {
  brands: Array<{ id: string; name: string }>;
  models: Array<{ id: string; brandId: string; name: string; category: string; ccClass: number | null; discontinued: boolean }>;
  pendingRequests: Array<{ id: string; brandId: string | null; brandName: string | null; modelName: string; status: string }>;
}

export interface ModelChoice {
  brandId: string;
  /** '' = ยังไม่เลือก · '__new' = ขอเพิ่มรุ่น */
  modelId: string;
  /** แบรนด์ที่ไม่มีในรายการ (พิมพ์) */
  otherBrand: string;
  newName: string;
  note: string;
  year: string;
  /** แตะแบรนด์/รุ่น · แยกจากปี: แก้แค่ปีต้องไม่ล้างรุ่นเดิม (รถที่พิมพ์รุ่นไว้ก่อน/รอทีมงานตรวจ/รุ่นถูกปิดใช้) */
  modelTouched: boolean;
  yearTouched: boolean;
}

export const OTHER_BRAND = '__other';
export const NEW_MODEL = '__new';

export function initialChoice(v?: { modelId?: string | null; modelYear?: number | null }, catalog?: Catalog | null): ModelChoice {
  const m = v?.modelId ? catalog?.models?.find((x) => x.id === v.modelId) : undefined;
  return { brandId: m?.brandId ?? '', modelId: m?.id ?? '', otherBrand: '', newName: '', note: '', year: v?.modelYear ? String(v.modelYear) : '', modelTouched: false, yearTouched: false };
}

/** ค่าที่ส่ง API · ไม่แตะ = {} (ไม่เปลี่ยน) · คืน null = ยังกรอกไม่ครบ
 * แก้รถ: ล้างรุ่น (modelId: null) เฉพาะเมื่อผู้ใช้เลือก "เลือกแบรนด์" (ว่าง) เอง · แก้แค่ปีส่งแค่ปี */
export function modelPayload(c: ModelChoice, forEdit: boolean): Record<string, unknown> | null {
  const year = !c.yearTouched ? {} : c.year ? { modelYear: Number(c.year) } : forEdit ? { modelYear: null } : {};
  if (!c.modelTouched) return year;
  if (c.modelId === NEW_MODEL || c.brandId === OTHER_BRAND) {
    const name = c.newName.trim();
    const brand = c.brandId === OTHER_BRAND ? { brandName: c.otherBrand.trim() } : { brandId: c.brandId };
    if (!name || (c.brandId === OTHER_BRAND && !c.otherBrand.trim())) return null;
    return { newModel: { ...brand, name, ...(c.note.trim() ? { note: c.note.trim() } : {}) }, ...year };
  }
  if (c.modelId) return { modelId: c.modelId, ...year };
  // เลือก "เลือกแบรนด์" เอง = ไม่มีรุ่น (เพิ่มรถ: ไม่ใช้รุ่นตามประเภท · แก้รถ: ล้างรุ่น)
  if (!c.brandId) return { modelId: null, ...year };
  return null;
}

const YEARS = (() => {
  const top = new Date().getFullYear() + 1;
  return Array.from({ length: top - 1989 }, (_, i) => String(top - i));
})();

export function useCatalog() {
  return useLoad(() => api.get<Catalog>('/v1/vehicle-catalog').then((r) => r.data), [], 'vehicle-catalog');
}

export function ModelPicker({
  value,
  onChange,
  catalog,
  legacy,
  requestStatus,
  retired,
  typedBefore,
  withYear = true,
  fromType,
}: {
  value: ModelChoice;
  onChange: (c: ModelChoice) => void;
  catalog: Catalog | null;
  /** ชื่อรุ่นที่บันทึกไว้แต่ไม่ได้มาจากข้อมูลหลัก (พิมพ์เองก่อนมีรายการ / คำขอที่ยังไม่ตัดสิน) */
  legacy?: string | null;
  requestStatus?: string | null;
  /** รถชี้รุ่นที่ทีมงานปิดใช้แล้ว */
  retired?: boolean;
  /** ข้อความรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ (ระบบย้ายแล้ว) */
  typedBefore?: string | null;
  /** ประเภทไม่มีปีรุ่น (ปีเป็นของรถแต่ละคัน) */
  withYear?: boolean;
  /** รุ่นที่เติมให้ตามประเภท (ยังไม่ได้แตะ) → ป้าย "ตามประเภท" */
  fromType?: boolean;
}) {
  const set = (p: Partial<ModelChoice>) => onChange({ ...value, ...p, modelTouched: true });
  const models = (catalog?.models ?? []).filter((m) => m.brandId === value.brandId);
  const current = models.filter((m) => !m.discontinued);
  const old = models.filter((m) => m.discontinued);
  const asking = value.modelId === NEW_MODEL || value.brandId === OTHER_BRAND;
  const label = (m: { name: string; ccClass: number | null }) => (m.ccClass && !m.name.includes(String(m.ccClass)) ? `${m.name} · ${m.ccClass} cc` : m.name);
  return (
    <>
      {legacy && !value.modelTouched && (
        <p className="muted" style={{ gridColumn: '1 / -1', fontSize: 13 }}>
          รุ่นตอนนี้: <b>{legacy}</b>{' '}
          {retired ? (
            <span className="badge badge-neutral">รุ่นนี้ถูกปิดใช้ · คงไว้ได้ หรือเลือกรุ่นใหม่</span>
          ) : requestStatus === 'pending' ? (
            <span className="badge badge-warn">รอทีมงานตรวจ</span>
          ) : requestStatus === 'rejected' ? (
            <span className="badge badge-danger">ทีมงานไม่เพิ่ม · เลือกรุ่นจากรายการ</span>
          ) : (
            <span className="badge badge-neutral">พิมพ์ไว้ก่อนมีรายการ · เลือกใหม่จากรายการได้</span>
          )}
        </p>
      )}
      {typedBefore && typedBefore !== legacy && (
        <p className="muted" style={{ gridColumn: '1 / -1', fontSize: 12.5 }}>
          เดิมพิมพ์ไว้ว่า “{typedBefore}”
        </p>
      )}
      {fromType && !value.modelTouched && value.modelId && (
        <p className="muted" style={{ gridColumn: '1 / -1', fontSize: 12.5, margin: 0, display: 'flex', alignItems: 'center', gap: 8, animation: 'm-rise var(--m-dur-swap) var(--m-ease) backwards' }}>
          <span className="badge badge-info">ตามประเภท</span> คันนี้ต่างจากประเภทก็เปลี่ยนได้
        </p>
      )}
      <label className="field">
        แบรนด์
        <select className="input" value={value.brandId} onChange={(e) => set({ brandId: e.target.value, modelId: e.target.value === OTHER_BRAND ? NEW_MODEL : '' })} disabled={!catalog}>
          <option value="">{catalog ? 'เลือกแบรนด์' : 'กำลังโหลด…'}</option>
          {catalog?.brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
          <option value={OTHER_BRAND}>แบรนด์อื่น (ขอเพิ่ม)</option>
        </select>
      </label>
      {value.brandId !== OTHER_BRAND && (
        <label className="field">
          รุ่น
          <select className="input" value={value.modelId} onChange={(e) => set({ modelId: e.target.value })} disabled={!value.brandId}>
            <option value="">{value.brandId ? 'เลือกรุ่น' : 'เลือกแบรนด์ก่อน'}</option>
            {current.map((m) => (
              <option key={m.id} value={m.id}>
                {label(m)}
              </option>
            ))}
            {old.length > 0 && (
              <optgroup label="เลิกขายแล้ว">
                {old.map((m) => (
                  <option key={m.id} value={m.id}>
                    {label(m)}
                  </option>
                ))}
              </optgroup>
            )}
            {value.brandId && <option value={NEW_MODEL}>ไม่เจอรุ่นนี้ · ขอเพิ่มรุ่น</option>}
          </select>
        </label>
      )}
      {withYear && (
      <label className="field">
        <span>
          ปีรุ่น <span className="muted" style={{ fontWeight: 400 }}>(ไม่บังคับ)</span>
        </span>
        <select className="input" value={value.year} onChange={(e) => onChange({ ...value, year: e.target.value, yearTouched: true })}>
          <option value="">ไม่ระบุ</option>
          {YEARS.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </label>
      )}
      {asking && (
        <div className="alert alert-info" style={{ gridColumn: '1 / -1', flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          {value.brandId === OTHER_BRAND && (
            <label className="field">
              ชื่อแบรนด์
              <input className="input" maxLength={40} value={value.otherBrand} onChange={(e) => set({ otherBrand: e.target.value })} placeholder="เช่น Linhai" />
            </label>
          )}
          <label className="field">
            ชื่อรุ่นที่ขอเพิ่ม
            <input className="input" maxLength={60} value={value.newName} onChange={(e) => set({ newName: e.target.value })} placeholder="เช่น Click 110i" />
          </label>
          <label className="field">
            <span>
              หมายเหตุถึงทีมงาน <span className="muted" style={{ fontWeight: 400 }}>(ไม่บังคับ)</span>
            </span>
            <input className="input" maxLength={300} value={value.note} onChange={(e) => set({ note: e.target.value })} placeholder="เช่น รุ่นปี 2015 · ATV 4 ล้อ 300 cc" />
          </label>
          <span style={{ fontSize: 12.5 }}>บันทึกรถได้เลย · รุ่นจะขึ้น “รอทีมงานตรวจ” จนกว่าทีมงานเพิ่มเข้ารายการหรือจับคู่กับรุ่นที่มี</span>
        </div>
      )}
    </>
  );
}
