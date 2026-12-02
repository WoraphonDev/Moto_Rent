'use client';

import { prefetchAsset } from './asset-popup';
import type { ReactNode } from 'react';
import { AssetImage, visualKind } from '@/components/asset-visual';
import { colorSwatch, vehicleLabel, vehicleModel, type VehicleRef } from '@/lib/vehicle';
import styles from './vehicle-chip.module.css';

/**
 * ป้ายรถ 3 ทรง (mock vehicle-chip · ใช้ทั้งระบบ) ทุกทรงเปิด popup รถตัวเดียวกัน (AssetPopup) ผ่าน onOpen
 * - VehicleRow: แถว · รูปซ้าย (แตะ = popup) · บรรทัดบน = เรื่องหลักของหน้า · บรรทัดล่าง = ตัวตนรถ
 * - VehicleTile: ไทล์บนกระดาน · นุ่ม v2: พื้นขาว ขอบบาง · สถานะ = จุดสี + คำสีเดียวกัน · ปุ่ม i ที่มุม (แตะไทล์ = งานของหน้า · i = popup)
 * - VehicleCode: รหัสในข้อความยาว · ขีดเส้นใต้จุด (แตะ = popup)
 */

export function ColorDot({ color, size = 9 }: { color?: string | null; size?: number }) {
  const c = colorSwatch(color);
  if (!c) return null;
  return <span className={styles.dot} style={{ background: c, width: size, height: size }} aria-hidden="true" />;
}

/** บรรทัดตัวตนรถ: รหัส · จุดสี รุ่น · สี · ทะเบียน */
export function VehicleIdLine({ v, showCode = true, extra }: { v: VehicleRef; showCode?: boolean; extra?: ReactNode }) {
  return (
    <span className={styles.vid}>
      {showCode && (
        <>
          <b className={styles.code}>{v.code}</b>
          <span aria-hidden="true">·</span>
        </>
      )}
      <ColorDot color={v.color} />
      <span>{vehicleModel(v)}</span>
      {v.color && (
        <>
          <span aria-hidden="true">·</span>
          <span>{v.color}</span>
        </>
      )}
      {v.plate && (
        <>
          <span aria-hidden="true">·</span>
          <em>{v.plate}</em>
        </>
      )}
      {extra && (
        <>
          <span aria-hidden="true">·</span>
          {extra}
        </>
      )}
    </span>
  );
}

/** รูปเล็กของรถพร้อม i (ปุ่มเปิด popup) */
export function VehicleThumb({ v, onOpen, badge }: { v: VehicleRef; onOpen: (id: string) => void; badge?: ReactNode }) {
  return (
    <button type="button" className={styles.thumb} aria-label={`ดูรถ ${vehicleLabel(v)}`} onClick={(e) => {
      e.stopPropagation();
      onOpen(v.id);
    }}>
      <AssetImage mediaId={v.coverMediaId} kind={visualKind(v.typeName, v.tracking)} color={v.color} alt="" ratio={52 / 40} className={styles.thumbImg} />
      <span className={styles.ii} aria-hidden="true">i</span>
      {badge}
    </button>
  );
}

export function VehicleRow({
  v,
  title,
  right,
  below,
  idExtra,
  onOpen,
  flag,
  className,
}: {
  v: VehicleRef;
  /** บรรทัดบน = เรื่องหลักของหน้านั้น (ไม่ใส่ = รหัส · รุ่น · สี) */
  title?: ReactNode;
  right?: ReactNode;
  below?: ReactNode;
  /** ต่อท้ายบรรทัดตัวตน เช่น ราคา × วัน */
  idExtra?: ReactNode;
  onOpen: (id: string) => void;
  /** แถบสีซ้าย 3px (นุ่ม v2 · แทนพื้นสีทั้งแถว): late = เลยกำหนดนาน · due = ถึงกำหนดวันนี้ */
  flag?: 'late' | 'due';
  className?: string;
}) {
  return (
    <div className={`${styles.row} ${className ?? ''}`} data-flag={flag}>
      <VehicleThumb v={v} onOpen={onOpen} />
      <span className={styles.main}>
        <b className={styles.title}>{title ?? `${v.code} · ${vehicleModel(v)}${v.color ? ` · ${v.color}` : ''}`}</b>
        <VehicleIdLine v={v} showCode={title !== undefined} extra={idExtra} />
        {below}
      </span>
      {right && <span className={styles.right}>{right}</span>}
    </div>
  );
}

type TileState = 'available' | 'rented' | 'overdue' | 'maintenance' | 'retired' | 'missing' | 'found' | 'notfound' | 'yardOpen' | 'away';

/** คำอ่านสถานะของไทล์ (ตาเห็นจุดสี + คำ · โปรแกรมอ่านจอต้องได้คำเดียวกัน) */
const TILE_STATE_WORD: Record<TileState, string> = {
  available: 'ว่าง',
  rented: 'เช่าอยู่',
  overdue: 'เลยกำหนด',
  maintenance: 'ซ่อม',
  retired: 'เลิกใช้',
  missing: 'ยังต้องหา',
  found: 'เจอแล้ว',
  notfound: 'ไม่เจอ',
  yardOpen: 'อยู่ในลาน สัญญายังเปิด',
  away: 'ไม่อยู่ในลาน',
};

export function VehicleTile({
  v,
  label,
  state,
  onOpen,
  onClick,
  pressed,
  disabled,
  ariaLabel,
  progress,
}: {
  v: VehicleRef;
  /** คำอ่านของปุ่มไทล์ (ไม่ใส่ = รหัส รุ่น สี ทะเบียน) เช่น "เลือก C03 …" */
  ariaLabel?: string;
  /** บรรทัดเล็กใต้รหัส เช่น เวลาคืน */
  label?: ReactNode;
  state?: TileState;
  onOpen: (id: string) => void;
  /** งานของหน้าเมื่อแตะไทล์ (เลือกรถ · เจอแล้ว) · ไม่ใส่ = แตะไทล์ก็เปิด popup */
  onClick?: (id: string) => void;
  pressed?: boolean;
  disabled?: boolean;
  /** แถบเวลาเช่าที่ใช้ไปแล้ว 0–1 (กระดานรถหน้าหลัก · mock home-soft) · ไม่ใส่ = ไม่มีแถบ */
  progress?: number | null;
}) {
  const body = (
    <>
      {/* นุ่ม v2: จุดในไทล์มีจุดเดียว = สถานะ (สีรถอยู่ในคำอ่านของปุ่มและ popup) · ไม่มีสถานะ (เช่น ไทล์เลือกรถ) = จุดสีรถเหมือนเดิม */}
      <b className={styles.tileCode}>
        {!state && <ColorDot color={v.color} />}
        {/* ไม่มีบรรทัดสถานะ (เช่น กระดานภาพรวมร้าน) = จุดสถานะอยู่หน้ารหัสแทน */}
        {state && !label && <i className={styles.stDot} aria-hidden="true" />}
        {v.code}
      </b>
      {label && (
        <small className={styles.tileLabel}>
          {state && <i className={styles.stDot} aria-hidden="true" />}
          <span>{label}</span>
        </small>
      )}
      {progress != null && state !== 'overdue' && (
        <span className={styles.tileProg} aria-hidden="true">
          <i style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }} />
        </span>
      )}
    </>
  );
  return (
    <div className={styles.tile} data-state={state} data-pressed={pressed || undefined}>
      <button
        type="button"
        className={styles.tileBtn}
        aria-pressed={onClick && pressed !== undefined ? pressed : undefined}
        aria-label={ariaLabel ?? (state && TILE_STATE_WORD[state] ? `${vehicleLabel(v)} · ${TILE_STATE_WORD[state]}` : vehicleLabel(v))}
        disabled={disabled}
        // แตะ/ชี้ก่อนคลิกจริง ~100ms = เริ่มโหลดรายละเอียดรถไว้ก่อน (popup เปิดมาพร้อมข้อมูล)
        // ชี้ค้าง 120ms (ไม่ใช่แค่เลื่อนเมาส์ผ่าน) หรือแตะ = โหลดไว้ก่อน · ไทล์ที่แตะเพื่อเลือก (มี onClick) ไม่ต้องโหลด
        onPointerEnter={(e) => {
          if (onClick || e.pointerType !== 'mouse') return;
          const el = e.currentTarget;
          const t = setTimeout(() => prefetchAsset(v.id), 120);
          el.addEventListener('pointerleave', () => clearTimeout(t), { once: true });
        }}
        onPointerDown={() => !onClick && prefetchAsset(v.id)}
        onClick={() => (onClick ? onClick(v.id) : onOpen(v.id))}
      >
        {body}
      </button>
      {onClick && (
        <button type="button" className={styles.tileInfo} aria-label={`ดูรถ ${v.code}`} onClick={() => onOpen(v.id)}>
          i
        </button>
      )}
    </div>
  );
}

export function VehicleCode({ v, onOpen }: { v: Pick<VehicleRef, 'id' | 'code'> & Partial<VehicleRef>; onOpen: (id: string) => void }) {
  return (
    <button type="button" className={styles.inline} aria-label={`ดูรถ ${v.code}`} onClick={() => onOpen(v.id)}>
      {v.code}
    </button>
  );
}
