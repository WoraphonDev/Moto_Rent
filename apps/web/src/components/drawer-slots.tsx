'use client';

/**
 * ช่องลิ้นชักพาสปอร์ต (ADR 0004 ขั้น 4 · mock "ReasonsSlots")
 * - useDrawerSlots: ช่องของร้าน + ช่องที่มีพาสปอร์ตอยู่ (ชื่อลูกค้า)
 * - SlotGrid: ตารางช่อง · ว่าง = แตะเลือก · มีพาสปอร์ต = เลือกไม่ได้ (เห็นชื่อ)
 */
import { useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import styles from './drawer-slots.module.css';

export interface DrawerSlots {
  slots: Array<{ id: string; label: string; active: boolean; sortOrder: number }>;
  held: Array<{ slot: string; rentalId: string; customerName: string }>;
}

export function useDrawerSlots() {
  return useLoad(() => api.get<DrawerSlots>('/v1/drawer-slots').then((r) => r.data), [], 'drawer-slots');
}

export function SlotGrid({ data, value, onChange }: { data: DrawerSlots; value: string; onChange: (label: string) => void }) {
  const held = new Map(data.held.map((h) => [h.slot, h.customerName]));
  const active = data.slots.filter((s) => s.active);
  const free = active.filter((s) => !held.has(s.label)).length;
  // พาสปอร์ตที่ร้านถืออยู่ในช่องที่พิมพ์ไว้ก่อนมีรายการ (ไม่อยู่ในตาราง) · ให้เห็นว่ามีอะไรในลิ้นชัก
  const listed = new Set(data.slots.map((s) => s.label));
  const unlisted = data.held.filter((h) => !listed.has(h.slot));
  return (
    <div className={styles.wrap}>
      <div className={styles.grid} role="radiogroup" aria-label="ช่องลิ้นชัก">
        {active.map((s) => {
          const who = held.get(s.label);
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={value === s.label}
              aria-disabled={who ? true : undefined}
              className={styles.slot}
              data-held={who ? '' : undefined}
              title={who ? `มีพาสปอร์ตของ ${who}` : 'ว่าง'}
              onClick={() => !who && onChange(s.label)}
            >
              {s.label}
              {who && <small>{who}</small>}
            </button>
          );
        })}
      </div>
      <span className="muted" style={{ fontSize: 12.5 }}>
        {unlisted.length > 0 && (
          <>
            พาสปอร์ตในช่องนอกตาราง: {unlisted.map((h) => `${h.slot} (${h.customerName})`).join(' · ')}
            <br />
          </>
        )}
        {value ? `เลือกช่อง ${value} · ใส่พาสปอร์ตลงช่องนี้ · ตอนรับคืนระบบบอกช่องให้` : free ? `ว่าง ${free} จาก ${active.length} ช่อง · แตะช่องว่างเพื่อเลือก` : 'ช่องเต็มทุกช่อง · ให้เจ้าของเพิ่มช่องที่ ตั้งค่า › ช่องลิ้นชักพาสปอร์ต'}
      </span>
    </div>
  );
}
