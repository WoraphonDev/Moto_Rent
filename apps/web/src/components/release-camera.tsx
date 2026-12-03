'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { resizeImage, uploadForm, type Media } from '@/lib/api-p1';
import { messageFor } from '@/lib/messages';
import { enqueueUpload } from '@/lib/offline';
import styles from './release-camera.module.css';

/** มุมที่ต้องมีครบก่อนปล่อยรถ (ตรงกับ packages/core REQUIRED_RELEASE_SLOTS) */
export const RELEASE_SLOTS = [
  { slot: 'front', label: 'หน้า' },
  { slot: 'right', label: 'ขวา' },
  { slot: 'left', label: 'ซ้าย' },
  { slot: 'back', label: 'หลัง' },
  { slot: 'odometer', label: 'ไมล์' },
] as const;
const EXTRA = 'damage';
/** กดค้าง = 2 รูป/วินาที */
const BURST_MS = 500;
const HOLD_MS = 350;

export interface Unit {
  assetId: string;
  code: string;
}

type ShotStatus = 'uploading' | 'done' | 'queued' | 'error';
interface Shot {
  key: string;
  assetId: string;
  slot: string;
  url: string;
  blob: Blob;
  status: ShotStatus;
  error?: string;
}

export interface CameraProgress {
  /** ทุกคันมีครบทุกมุม (ส่งแล้ว หรือเก็บรอส่งในเครื่อง) */
  complete: boolean;
  /** ยังมีรูปกำลังส่ง */
  uploading: boolean;
  /** มีรูปรอส่งในเครื่อง (เน็ตหลุด) · คำสั่งปล่อยต้องเข้าคิวตามหลังรูป */
  queued: boolean;
  missing: Array<{ code: string; slots: string[] }>;
}

/**
 * กล้องเปิดค้าง ถ่ายต่อเนื่อง (ADR 0002 ขั้น 3 · canvas "ถ่ายรูปรถต่อเนื่อง")
 * - แตะ = 1 รูป ลงมุมที่ยังขาด แล้วเลื่อนไปมุมถัดไปเอง
 * - กดค้าง = 2 รูป/วินาที เป็นรูปเพิ่ม (รอย รายละเอียด) ไม่จำกัด
 * - ส่งขึ้นทันทีเบื้องหลัง · เน็ตหลุด = เก็บรูปไว้ในเครื่องแล้วส่งเองทีหลัง
 * - เปิดกล้องไม่ได้ = ใช้ปุ่มถ่ายด้วยแอปกล้องของเครื่องแทน
 * - localOnly (โหมดฝึก): รูปอยู่ในเครื่องเท่านั้น ไม่ส่งขึ้นระบบ ไม่เข้าคิวออฟไลน์
 */
export function ReleaseCamera({
  rentalId,
  units,
  existing,
  onProgress,
  full,
  localOnly,
}: {
  rentalId: string;
  units: Unit[];
  existing: Media[];
  onProgress: (p: CameraProgress) => void;
  /** มือถือ: กล้องเต็มจอ (mock ปล่อยรถ แบบ 1) */
  full?: boolean;
  /** โหมดฝึก: ไม่อัปโหลดรูป */
  localOnly?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [unitIdx, setUnitIdx] = useState(0);
  const [pickedSlot, setPickedSlot] = useState<string | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [flash, setFlash] = useState(0);
  const [bursting, setBursting] = useState(false);
  const holdTimer = useRef<number | null>(null);
  const burstTimer = useRef<number | null>(null);
  const holding = useRef(false);

  const unit = units[unitIdx] ?? units[0];

  // มุมที่มีแล้วของแต่ละคัน: รูปบนเซิร์ฟเวอร์ + รูปที่ถ่ายในหน้านี้ (ยกเว้นที่ส่งไม่สำเร็จ)
  const have = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const add = (assetId: string, slot: string) => {
      const s = m.get(assetId) ?? new Set<string>();
      s.add(slot);
      m.set(assetId, s);
    };
    for (const p of existing) {
      if (p.kind !== 'vehicle_photo' || p.stage !== 'checkout' || !p.slot) continue;
      const target = p.assetId ?? (units.length === 1 ? units[0]!.assetId : null);
      if (target) add(target, p.slot);
    }
    for (const s of shots) if (s.status !== 'error') add(s.assetId, s.slot);
    return m;
  }, [existing, shots, units]);

  const missingFor = useCallback((assetId: string): string[] => RELEASE_SLOTS.filter((x) => !have.get(assetId)?.has(x.slot)).map((x) => x.slot), [have]);
  const nextSlot = unit ? (pickedSlot ?? missingFor(unit.assetId)[0] ?? EXTRA) : EXTRA;

  /** ถ่ายมุมสุดท้ายของคันนี้แล้ว → สลับไปคันถัดไปที่ยังขาดเอง (filled = มุมที่เพิ่งถ่าย) */
  const advance = useCallback(
    (filled: string[]) => {
      if (!unit || units.length < 2) return;
      // สลับคันเฉพาะเมื่อรูปนี้เติมมุมที่ยังขาด · ถ่ายซ้ำมุมที่มีแล้ว/รูปเพิ่ม = อยู่คันเดิม
      const before = missingFor(unit.assetId);
      if (!filled.some((s) => before.includes(s))) return;
      const left = before.filter((s) => !filled.includes(s));
      if (left.length) return;
      const order = units.map((_, i) => (unitIdx + 1 + i) % units.length).filter((i) => i !== unitIdx);
      const next = order.find((i) => missingFor(units[i]!.assetId).length > 0);
      if (next !== undefined) setUnitIdx(next);
    },
    [unit, units, unitIdx, missingFor],
  );

  // ส่งให้หน้าแม่เฉพาะเมื่อค่าเปลี่ยนจริง (หน้าแม่อาจสร้าง units ใหม่ทุก render → วนไม่จบ)
  const lastProgress = useRef('');
  useEffect(() => {
    const missing = units.map((u) => ({ code: u.code, slots: missingFor(u.assetId) })).filter((x) => x.slots.length);
    const p: CameraProgress = {
      complete: missing.length === 0,
      uploading: shots.some((s) => s.status === 'uploading'),
      queued: shots.some((s) => s.status === 'queued'),
      missing,
    };
    const key = JSON.stringify(p);
    if (key === lastProgress.current) return;
    lastProgress.current = key;
    onProgress(p);
  }, [shots, units, missingFor, onProgress]);

  // เปิดกล้องหลังค้างไว้ตลอดที่อยู่หน้านี้
  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no_camera');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
        if (stop) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        setReady(true);
      } catch {
        setCameraError('เปิดกล้องในหน้านี้ไม่ได้ · ใช้ปุ่ม "ถ่ายด้วยแอปกล้อง" แทน หรืออนุญาตกล้องในเบราว์เซอร์');
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // ปิดหน้า = คืนหน่วยความจำของรูปทุกใบ (ref เพราะ closure ตอน mount เห็นแค่รายการว่าง)
  const shotsRef = useRef<Shot[]>([]);
  shotsRef.current = shots;
  useEffect(() => () => shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  const upload = useCallback(
    async (shot: Shot) => {
      const fields = { kind: 'vehicle_photo', stage: 'checkout', slot: shot.slot, rentalId, assetId: shot.assetId };
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      form.append('file', shot.blob, `${shot.slot}.jpg`);
      const set = (patch: Partial<Shot>) => setShots((xs) => xs.map((x) => (x.key === shot.key ? { ...x, ...patch } : x)));
      try {
        await uploadForm<Media>('/v1/media', form);
        set({ status: 'done' });
      } catch (e) {
        // เน็ตหลุด / สัญญายังไม่ถึงเซิร์ฟเวอร์ (ปล่อยเช่าตอนออฟไลน์) = เก็บรูปไว้ในเครื่อง ส่งตามคิว
        if (e instanceof ApiError && (e.status === 0 || (e.status === 404 && !navigator.onLine))) {
          try {
            await enqueueUpload(fields, shot.blob, `${shot.slot}.jpg`, `รูปรถ ${unitLabel(units, shot.assetId)} ${slotLabel(shot.slot)}`);
            return set({ status: 'queued' });
          } catch {
            /* เก็บในเครื่องไม่ได้ ให้กดส่งใหม่ */
          }
        }
        set({ status: 'error', error: messageFor(e) });
      }
    },
    [rentalId, units],
  );

  const addShot = useCallback(
    (blob: Blob, slot: string) => {
      if (!unit) return;
      const shot: Shot = { key: crypto.randomUUID(), assetId: unit.assetId, slot, url: URL.createObjectURL(blob), blob, status: localOnly ? 'done' : 'uploading' };
      setShots((xs) => [...xs, shot]);
      if (!localOnly) void upload(shot);
    },
    [unit, upload, localOnly],
  );

  /** จับภาพจากวิดีโอ (ย่อด้านยาวไม่เกิน 1600) */
  const grab = useCallback(async (): Promise<Blob | null> => {
    const v = video.current;
    if (!v || !v.videoWidth) return null;
    const scale = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    setFlash((n) => n + 1);
    if (navigator.vibrate) navigator.vibrate(15);
    return new Promise((r) => c.toBlob((b) => r(b), 'image/jpeg', 0.8));
  }, []);

  const tap = useCallback(async () => {
    const b = await grab();
    if (!b) return;
    addShot(b, nextSlot);
    setPickedSlot(null);
    advance([nextSlot]);
  }, [grab, addShot, nextSlot, advance]);

  const burstOnce = useCallback(async () => {
    const b = await grab();
    if (b) addShot(b, EXTRA);
  }, [grab, addShot]);

  function pointerDown() {
    holding.current = true;
    holdTimer.current = window.setTimeout(() => {
      if (!holding.current) return;
      setBursting(true);
      void burstOnce();
      burstTimer.current = window.setInterval(() => void burstOnce(), BURST_MS);
    }, HOLD_MS);
  }
  function pointerUp() {
    const wasBurst = burstTimer.current !== null;
    holding.current = false;
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
    if (burstTimer.current) window.clearInterval(burstTimer.current);
    holdTimer.current = null;
    burstTimer.current = null;
    setBursting(false);
    if (!wasBurst) void tap();
  }

  async function fromFiles(files: FileList | null) {
    if (!files) return;
    let slot = nextSlot;
    const missing = unit ? missingFor(unit.assetId) : [];
    const filled: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const b = await resizeImage(f);
        addShot(b, slot);
        filled.push(slot);
      } catch (e) {
        setCameraError(messageFor(e));
      }
      // ไฟล์ถัดไปลงมุมที่ยังขาดถัดไป
      const i = missing.indexOf(slot);
      slot = i >= 0 && missing[i + 1] ? missing[i + 1]! : EXTRA;
    }
    setPickedSlot(null);
    advance(filled);
  }

  if (!unit) return null;
  const unitShots = shots.filter((s) => s.assetId === unit.assetId);

  return (
    // เต็มจอ = ทับทั้งแอป · ปุ่มลัดของแอป (เช่น / ค้นหา) ไม่ทำงานระหว่างนี้
    <div className={styles.wrap} data-full={full || undefined} data-overlay={full || undefined}>
      {units.length > 1 && (
        <div className={styles.units} role="tablist" aria-label="คันที่กำลังถ่าย">
          {units.map((u, i) => {
            const left = missingFor(u.assetId).length;
            return (
              <button key={u.assetId} type="button" role="tab" aria-selected={i === unitIdx} className={styles.unitTab} data-on={i === unitIdx || undefined} onClick={() => setUnitIdx(i)}>
                {u.code} {left ? <span className="badge badge-warn">ขาด {left}</span> : <span className="badge badge-ok">ครบ</span>}
              </button>
            );
          })}
        </div>
      )}

      <div className={styles.viewport}>
        <video ref={video} className={styles.video} playsInline muted aria-label="ภาพจากกล้อง" />
        {!ready && !cameraError && <span className={styles.hint}>กำลังเปิดกล้อง…</span>}
        {cameraError && <span className={styles.hint}>{cameraError}</span>}
        <span key={flash} className={styles.flash} aria-hidden="true" />
        <span className={styles.target} aria-live="polite">
          {unit.code} · {nextSlot === EXTRA ? 'รูปเพิ่ม (รอย/รายละเอียด)' : `มุม${slotLabel(nextSlot)}`}
          {bursting && ' · ถ่ายต่อเนื่อง'}
        </span>
      </div>

      <div className={styles.slots} role="list" aria-label="มุมที่ต้องถ่าย">
        {RELEASE_SLOTS.map(({ slot, label }) => {
          const done = have.get(unit.assetId)?.has(slot);
          const shot = [...unitShots].reverse().find((s) => s.slot === slot);
          return (
            <button
              key={slot}
              type="button"
              role="listitem"
              className={styles.slotChip}
              data-done={done || undefined}
              data-next={nextSlot === slot || undefined}
              onClick={() => setPickedSlot(slot)}
              aria-label={`${label} ${done ? 'มีแล้ว แตะเพื่อถ่ายใหม่' : 'ยังไม่มี'}`}
            >
              {shot ? <img src={shot.url} alt="" className={styles.chipImg} /> : null}
              <span>{done ? '✓ ' : ''}{label}</span>
              {shot?.status === 'uploading' && <span className={styles.dot} data-s="up" aria-label="กำลังส่ง" />}
              {shot?.status === 'queued' && <span className={styles.dot} data-s="q" aria-label="รอส่งในเครื่อง" />}
              {shot?.status === 'error' && <span className={styles.dot} data-s="err" aria-label="ส่งไม่สำเร็จ" />}
            </button>
          );
        })}
      </div>

      <div className={styles.controls}>
        <label className={`btn ${styles.fileBtn}`}>
          ถ่ายด้วยแอปกล้อง
          <input className="sr-only" type="file" accept="image/*" capture="environment" multiple onChange={(e) => { void fromFiles(e.target.files); e.target.value = ''; }} />
        </label>
        <button
          type="button"
          className={styles.shutter}
          data-burst={bursting || undefined}
          disabled={!ready}
          onPointerDown={pointerDown}
          onPointerUp={pointerUp}
          onPointerLeave={() => holding.current && pointerUp()}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="ถ่าย (แตะ = 1 รูป · กดค้าง = ถ่ายต่อเนื่อง)"
        />
        <span className={styles.count}>
          รูปคันนี้ {unitShots.filter((s) => s.status !== 'error').length}
          <br />
          <span className="muted">เพิ่ม {unitShots.filter((s) => s.slot === EXTRA && s.status !== 'error').length}</span>
        </span>
      </div>
      <p className={`muted ${styles.tip}`}>แตะ = 1 รูป แล้วเลื่อนไปมุมถัดไปเอง · กดค้าง = ถ่ายต่อเนื่อง 2 รูป/วินาที (รูปเพิ่ม)</p>

      {unitShots.some((s) => s.status === 'error') && (
        <div className="alert alert-danger" role="alert" style={{ flexWrap: 'wrap', gap: 8 }}>
          ส่งรูปไม่สำเร็จ {unitShots.filter((s) => s.status === 'error').length} รูป
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              for (const s of unitShots.filter((x) => x.status === 'error')) {
                setShots((xs) => xs.map((x) => (x.key === s.key ? { ...x, status: 'uploading', error: undefined } : x)));
                void upload(s);
              }
            }}
          >
            ส่งใหม่
          </button>
        </div>
      )}

      {unitShots.length > 0 && (
        <ul className={styles.strip} aria-label="รูปที่ถ่ายแล้ว">
          {[...unitShots].reverse().map((s) => (
            <li key={s.key} data-s={s.status}>
              <img src={s.url} alt={`${unit.code} ${slotLabel(s.slot)}`} />
              <span>{slotLabel(s.slot)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function slotLabel(slot: string) {
  return RELEASE_SLOTS.find((x) => x.slot === slot)?.label ?? 'เพิ่ม';
}
function unitLabel(units: Unit[], assetId: string) {
  return units.find((u) => u.assetId === assetId)?.code ?? '';
}
