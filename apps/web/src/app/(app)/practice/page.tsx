'use client';

import { DAMAGE_NOTE_MIN, isValidPassportNo, moneyInput, nextPracticeStep, normalizePassportNo, onlyDigits, PRACTICE_STEP_LABEL, PRACTICE_STEPS, type PracticeStep } from '@rental/core';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { SlotGrid, type DrawerSlots } from '@/components/drawer-slots';
import { PageSkeleton } from '@/components/motion';
import { parseScan, QrScanner } from '@/components/qr-scanner';
import { ReleaseCamera, type CameraProgress } from '@/components/release-camera';
import { useLoad } from '@/components/ui';
import { api, type Asset } from '@/lib/api';
import { baht, parseBaht } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import type { PracticeProgress } from '@/lib/practice';
import styles from './practice.module.css';
import { Picker } from '@/components/picker';

/** รถฝึก: ใช้ได้เสมอแม้ร้านยังไม่มีรถ (พิมพ์รหัสในหน้าสแกน) */
const PRACTICE_BIKE = 'F01';
const CUSTOMER = 'Emma Larsen';
const PRICE = 25_000;
const FLOAT = 100_000;
const DENOMS = [1000, 500, 100, 50, 20] as const;
/** ลิ้นชักตัวอย่าง: A-02 มีพาสปอร์ตลูกค้าอื่นอยู่แล้ว (ฝึกว่าเลือกช่องซ้ำไม่ได้) */
const SLOTS: DrawerSlots = {
  slots: ['A-01', 'A-02', 'A-03', 'A-04', 'A-05', 'A-06', 'A-07', 'A-08'].map((label, i) => ({ id: label, label, active: true, sortOrder: i })),
  held: [{ slot: 'A-02', rentalId: 'x', customerName: 'Lukas B. (ตัวอย่าง)' }],
};

const COACH: Record<PracticeStep, string> = {
  scan: 'เริ่มปล่อยรถด้วยการสแกน QR ที่ติดบนรถ (ใต้เบาะหรือข้างบังโคลน) · ลองสแกนสติกเกอร์บนรถคันไหนในร้านก็ได้ หรือพิมพ์รหัสรถฝึก F01',
  photos: 'ถ่ายให้ครบ 5 มุมก่อนปล่อยรถ · แตะ 1 ครั้งได้ 1 รูป กดค้างไว้ได้ 2 รูป/วินาที · รูปพวกนี้ใช้ตอนลูกค้าคืนรถถ้ามีรอยใหม่ (โหมดฝึกไม่ส่งรูปขึ้นระบบ)',
  deposit: 'เลือกวิธีมัดจำตามที่ตกลงกับลูกค้า · ยึดพาสปอร์ตต้องจดเลข ชื่อ และช่องลิ้นชัก · ช่องที่มีพาสปอร์ตเล่มอื่นอยู่เลือกไม่ได้',
  return: 'ลูกค้าคืนรถ: จดเลขไมล์ ดูรอยเทียบรูปตอนปล่อย คืนมัดจำให้ถูกคน แล้วเก็บเงินออกบิล',
  shift: 'จบกะ: นับเงินในลิ้นชักตามชนิดธนบัตร ระบบบอกยอดที่ควรมี · ไม่ตรงต้องเขียนเหตุผล ส่งแล้วแก้เองไม่ได้',
};

type Deposit = { method: 'passport'; no: string; name: string; slot: string } | { method: 'cash'; amount: number } | { method: 'none' };

/**
 * โหมดฝึกปล่อยรถ (mock "ร้านเปิดใช้เอง" ส่วนที่ 3 · อนุมัติ 2026-12-03)
 * ทุกอย่างอยู่ในเครื่อง: รถฝึก ลูกค้าตัวอย่าง รูปไม่อัปโหลด ไม่มีสัญญา บิล หรือกะจริง · ไม่คิดค่าบริการ
 * ระบบจดแค่ว่าขั้นไหนฝึกเสร็จ (POST /v1/practice/steps) · ไม่บังคับฝึกก่อนปล่อยรถจริง
 */
export default function PracticePage() {
  const progress = useLoad(() => api.get<PracticeProgress>('/v1/practice').then((r) => r.data));
  const assets = useLoad(() => api.get<Asset[]>('/v1/assets').then((r) => r.data));
  const [step, setStep] = useState<PracticeStep | 'finish' | null>(null);
  const [done, setDone] = useState<PracticeStep[]>([]);
  const [warn, setWarn] = useState<string | null>(null);
  const [bike, setBike] = useState(PRACTICE_BIKE);
  const [deposit, setDeposit] = useState<Deposit>({ method: 'none' });
  /** เงินสดที่รับตอนออกบิลในขั้นรับคืน (ไปคิดยอดที่ควรมีในขั้นปิดกะ) */
  const [paid, setPaid] = useState(PRICE);

  // เริ่มที่ขั้นแรกที่ยังไม่เคยฝึก (ฝึกครบแล้ว = เริ่มใหม่ตั้งแต่ขั้นแรก)
  // โหลดความคืบหน้าไม่ได้ (เน็ตหลุด) ก็ฝึกได้ เริ่มขั้นแรก · การฝึกอยู่ในเครื่องอยู่แล้ว
  useEffect(() => {
    if (step) return;
    if (progress.data) {
      const d = Array.isArray(progress.data.done) ? progress.data.done : [];
      setDone(d);
      setStep(nextPracticeStep(d) ?? 'scan');
    } else if (progress.error) {
      setWarn(`โหลดว่าฝึกถึงไหนแล้วไม่ได้ (${progress.error}) · เริ่มขั้นแรกให้ ฝึกได้ตามปกติ`);
      setStep('scan');
    }
  }, [progress.data, progress.error, step]);

  const finish = useCallback(async (k: PracticeStep) => {
    setDone((d) => (d.includes(k) ? d : [...d, k]));
    const i = PRACTICE_STEPS.indexOf(k);
    setStep(PRACTICE_STEPS[i + 1] ?? 'finish');
    window.scrollTo?.({ top: 0 });
    try {
      await api.post('/v1/practice/steps', { step: k });
      setWarn(null);
    } catch (e) {
      setWarn(`ฝึกต่อได้ตามปกติ แต่ระบบยังไม่ได้จดว่าฝึกขั้นนี้แล้ว (${messageFor(e)})`);
    }
  }, []);

  if (!step) return <PageSkeleton />;

  return (
    <div className={styles.page}>
      <div className={styles.banner} role="region" aria-label="โหมดฝึก">
        <span>
          <b>โหมดฝึก</b> · ไม่คิดเงิน ไม่เข้าบัญชีร้าน ไม่บันทึกสัญญาจริง
        </span>
        <Link href="/" className={styles.exit}>
          ออกจากโหมดฝึก
        </Link>
      </div>

      <ol className={styles.steps} aria-label="ขั้นฝึก">
        {PRACTICE_STEPS.map((k, i) => (
          <li key={k} data-state={step === k ? 'now' : done.includes(k) ? 'done' : 'todo'} aria-current={step === k ? 'step' : undefined}>
            <span className={styles.num}>{done.includes(k) && step !== k ? '✓' : i + 1}</span>
            <span className={styles.stepName}>{PRACTICE_STEP_LABEL[k]}</span>
          </li>
        ))}
      </ol>

      {warn && (
        <div className="alert alert-warn" role="status">
          {warn}
        </div>
      )}

      {step !== 'finish' && (
        <div className={styles.coach}>
          <span className={styles.coachK}>
            ขั้น {PRACTICE_STEPS.indexOf(step) + 1} จาก {PRACTICE_STEPS.length} · {PRACTICE_STEP_LABEL[step]}
          </span>
          <p>{COACH[step]}</p>
        </div>
      )}

      {step === 'scan' && <ScanStep assets={assets.data ?? []} assetsFailed={!!assets.error} onDone={(code) => (setBike(code), void finish('scan'))} />}
      {step === 'photos' && <PhotosStep bike={bike} onDone={() => void finish('photos')} />}
      {step === 'deposit' && <DepositStep onDone={(d) => (setDeposit(d), void finish('deposit'))} />}
      {step === 'return' && <ReturnStep bike={bike} deposit={deposit} onDone={(total) => (setPaid(total), void finish('return'))} />}
      {step === 'shift' && <ShiftStep deposit={deposit} paid={paid} onDone={() => void finish('shift')} />}
      {step === 'finish' && <Finish onAgain={() => setStep('scan')} />}
    </div>
  );
}

function ScanStep({ assets, assetsFailed, onDone }: { assets: Asset[]; assetsFailed: boolean; onDone: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  function resolve(text: string) {
    const r = parseScan(text);
    const hit = r && 'token' in r ? assets.find((a) => a.qrToken === r.token) : r && 'code' in r ? assets.find((a) => a.code.toUpperCase() === r.code.toUpperCase()) : undefined;
    if (hit) return done(hit.code);
    if (r && 'code' in r && r.code.toUpperCase() === PRACTICE_BIKE) return done(PRACTICE_BIKE);
    setError(assetsFailed ? `โหลดรายการรถของร้านไม่ได้ จึงเทียบสติกเกอร์ไม่ได้ · พิมพ์รหัสรถฝึก ${PRACTICE_BIKE} แทน` : `ไม่พบรถนี้ในร้าน · ลองสติกเกอร์บนรถคันอื่น หรือพิมพ์รหัสรถฝึก ${PRACTICE_BIKE}`);
  }
  function done(code: string) {
    setOpen(false);
    setError(null);
    onDone(code);
  }
  return (
    <section className="card card-body" aria-label="สแกน QR รถ">
      <div className={styles.scan}>
        <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
          ⌗ สแกน QR รถ
        </button>
        <button type="button" className="btn" onClick={() => done(PRACTICE_BIKE)}>
          ยังไม่มีสติกเกอร์ · ใช้รถฝึก {PRACTICE_BIKE}
        </button>
      </div>
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      {/* ผลสแกนที่ไม่เจอแสดงในหน้าสแกน (หน้าสแกนเต็มจอบังข้อความด้านหลัง) */}
      <QrScanner
        open={open}
        onClose={() => setOpen(false)}
        onResult={resolve}
        footer={
          error ? (
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          ) : undefined
        }
      />
    </section>
  );
}

function PhotosStep({ bike, onDone }: { bike: string; onDone: () => void }) {
  const [p, setP] = useState<CameraProgress | null>(null);
  const units = useMemo(() => [{ assetId: 'practice', code: bike }], [bike]);
  return (
    <section className="card card-body" aria-label="ถ่ายรูป 5 มุม">
      <ReleaseCamera rentalId="practice" units={units} existing={[]} onProgress={setP} localOnly />
      <button type="button" className="btn btn-primary btn-block" disabled={!p?.complete} onClick={onDone}>
        {p?.complete ? 'ปล่อยรถ (ฝึก)' : `ปล่อยรถ (ถ่ายอีก ${p?.missing[0]?.slots.length ?? 5} มุม)`}
      </button>
    </section>
  );
}

function DepositStep({ onDone }: { onDone: (d: Deposit) => void }) {
  const [method, setMethod] = useState<Deposit['method']>('passport');
  const [no, setNo] = useState('');
  const [name, setName] = useState('');
  const [slot, setSlot] = useState('');
  const [cash, setCash] = useState('');
  const cashMinor = parseBaht(cash);
  const ok = method === 'passport' ? isValidPassportNo(no) && name.trim().length > 0 && !!slot : method === 'cash' ? !!cashMinor && cashMinor > 0 : true;
  return (
    <section className="card card-body" aria-label="รับมัดจำ">
      <p className={styles.who}>
        ลูกค้าตัวอย่าง <b>{CUSTOMER}</b> · เช่า 1 วัน {baht(PRICE)}
      </p>
      <div className={styles.modes} role="radiogroup" aria-label="มัดจำ">
        {(
          [
            ['passport', 'ยึดพาสปอร์ต', 'ใส่ลิ้นชัก จดเลขช่อง'],
            ['cash', 'เงินสด', 'เข้าลิ้นชัก คืนตอนรับรถ'],
            ['none', 'ไม่มีมัดจำ', 'ที่พักคู่ค้า / ลูกค้าประจำ'],
          ] as const
        ).map(([value, label, hint]) => (
          <label key={value} className={styles.mode} data-on={method === value}>
            <input type="radio" name="practiceDeposit" value={value} checked={method === value} onChange={() => setMethod(value)} />
            <span>
              <b>{label}</b>
              <span className="muted" style={{ display: 'block', fontSize: 12 }}>
                {hint}
              </span>
            </span>
          </label>
        ))}
      </div>
      {method === 'passport' && (
        <div className={styles.fields}>
          <label className="field">
            เลขพาสปอร์ต
            <input className="input" value={no} onChange={(e) => setNo(normalizePassportNo(e.target.value).slice(0, 20))} autoCapitalize="characters" placeholder="เช่น P1234567" />
          </label>
          <label className="field">
            ชื่อในพาสปอร์ต
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={CUSTOMER} />
          </label>
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <span>ช่องลิ้นชัก</span>
            <SlotGrid data={SLOTS} value={slot} onChange={setSlot} />
          </div>
        </div>
      )}
      {method === 'cash' && (
        <label className="field" style={{ maxWidth: 240 }}>
          ยอดมัดจำ (บาท)
          <input className="input" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ''))} placeholder="เช่น 2000" />
        </label>
      )}
      <button
        type="button"
        className="btn btn-primary btn-block"
        disabled={!ok}
        onClick={() => onDone(method === 'passport' ? { method, no, name: name.trim(), slot } : method === 'cash' ? { method, amount: cashMinor! } : { method })}
      >
        บันทึกมัดจำ (ฝึก)
      </button>
    </section>
  );
}

/** ตรงกับฟอร์มรับคืนจริง (rentals/[id] · ReturnCard): ไมล์/ค่าน้ำมัน/ค่าเสียหายไม่บังคับ · ค่าเสียหาย > 0 ต้องเขียนรายละเอียด · ต้องยืนยันคืนมัดจำ */
function ReturnStep({ bike, deposit, onDone }: { bike: string; deposit: Deposit; onDone: (total: number) => void }) {
  const [odo, setOdo] = useState('');
  const [fuel, setFuel] = useState('');
  const [damage, setDamage] = useState('');
  const [note, setNote] = useState('');
  const [back, setBack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paid, setPaid] = useState(false);
  const fuelMinor = fuel.trim() ? parseBaht(fuel) : 0;
  const damageMinor = damage.trim() ? parseBaht(damage) : 0;
  const total = PRICE + (fuelMinor ?? 0) + (damageMinor ?? 0);
  const backText =
    deposit.method === 'passport'
      ? `คืนพาสปอร์ต ${deposit.no} จากช่อง ${deposit.slot} ให้ ${deposit.name} แล้ว (ตรวจหน้าลูกค้าตรงกับรูปในเล่ม)`
      : deposit.method === 'cash'
        ? `คืนเงินมัดจำ ${baht(deposit.amount)} ให้ลูกค้าแล้ว`
        : '';
  function submit(e: FormEvent) {
    e.preventDefault();
    if (fuelMinor === null || damageMinor === null) return setError('จำนวนเงินไม่ถูกรูปแบบ (ใส่เป็นบาท เช่น 125)');
    if ((damageMinor ?? 0) > 0 && note.trim().length < DAMAGE_NOTE_MIN) return setError(`เขียนรายละเอียดความเสียหายอย่างน้อย ${DAMAGE_NOTE_MIN} ตัวอักษร ให้คนที่ไม่ได้อยู่ตรงนั้นอ่านแล้วเข้าใจ`);
    if (deposit.method !== 'none' && !back) return setError(deposit.method === 'passport' ? 'ยืนยันว่าคืนพาสปอร์ตให้ถูกคนแล้ว' : 'ยืนยันว่าคืนเงินมัดจำแล้ว');
    setError(null);
    setPaid(true);
  }
  if (paid) {
    return (
      <section className="card card-body" aria-label="ออกบิลแล้ว">
        <div className={styles.receipt}>
          <span className="badge badge-ok">ชำระแล้ว · เงินสด</span>
          <b>บิลตัวอย่าง · {CUSTOMER}</b>
          <span>
            {bike} · 1 วัน {baht(PRICE)}
            {fuelMinor ? ` · ค่าน้ำมัน ${baht(fuelMinor)}` : ''}
            {damageMinor ? ` · ค่าเสียหาย ${baht(damageMinor)}` : ''} · รวม {baht(total)}
          </span>
          <span className="muted">ร้านจริงส่งใบเสร็จให้ลูกค้าทาง WhatsApp หรืออีเมลได้จากหน้าบิล</span>
        </div>
        <button type="button" className="btn btn-primary btn-block" onClick={() => onDone(total)}>
          ไปขั้นปิดกะ
        </button>
      </section>
    );
  }
  return (
    <form className="card card-body" aria-label="รับรถคืนและออกบิล" onSubmit={submit}>
      <p className={styles.who}>
        {CUSTOMER} คืน <b>{bike}</b> · ครบ 1 วัน · ค่าคืนช้าที่ระบบคิด {baht(0)} (คืนตรงเวลา)
      </p>
      <div className={styles.fields}>
        <label className="field">
          <span>
            เลขไมล์{' '}
            <span className="muted" style={{ fontWeight: 400 }}>
              (ไม่บังคับ)
            </span>
          </span>
          <input className="input" inputMode="numeric" value={odo} onChange={(e) => setOdo(onlyDigits(e.target.value).slice(0, 7))} />
        </label>
        <label className="field">
          <span>
            ค่าน้ำมัน (บาท){' '}
            <span className="muted" style={{ fontWeight: 400 }}>
              (ไม่บังคับ)
            </span>
          </span>
          <input className="input" inputMode="decimal" value={fuel} onChange={(e) => setFuel(moneyInput(e.target.value))} placeholder="0" />
        </label>
        <label className="field">
          <span>
            ค่าเสียหาย (บาท){' '}
            <span className="muted" style={{ fontWeight: 400 }}>
              (ไม่บังคับ · เทียบรูปตอนปล่อย)
            </span>
          </span>
          <input className="input" inputMode="decimal" value={damage} onChange={(e) => setDamage(moneyInput(e.target.value))} placeholder="0" />
        </label>
        {(damageMinor ?? 0) > 0 && (
          <label className="field" style={{ gridColumn: '1 / -1' }}>
            รายละเอียดความเสียหาย (อย่างน้อย {DAMAGE_NOTE_MIN} ตัวอักษร)
            <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        )}
      </div>
      {deposit.method !== 'none' && (
        <label className="check">
          <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} /> {backText}
        </label>
      )}
      <div className={styles.total}>
        <span>ยอดเก็บเพิ่มตอนคืน (รวมค่าเช่า)</span>
        <b>{baht(total)}</b>
      </div>
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      <button className="btn btn-primary btn-block">รับเงินสด {baht(total)} · ออกบิล (ฝึก)</button>
    </form>
  );
}

/** เหตุผลยอดไม่ตรง: ชุดเดียวกับค่าตั้งต้นของร้าน (reason_options · shift_mismatch) */
const MISMATCH_REASONS = ['ทอนเงินผิด', 'ลืมบันทึกรับเงิน', 'จ่ายค่าใช้จ่ายร้านจากลิ้นชัก', 'นับเงินผิด'] as const;

/** ตรงกับฟอร์มปิดกะจริง (shift/page.tsx · CloseForm): นับแบงก์ + เหรียญ · ไม่ตรงต้องเลือกเหตุผล · เงินทอนที่เหลือให้กะถัดไป */
function ShiftStep({ deposit, paid, onDone }: { deposit: Deposit; paid: number; onDone: () => void }) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [coins, setCoins] = useState('');
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [floatLeft, setFloatLeft] = useState(String(FLOAT / 100));
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // เงินที่ควรมี = เงินทอนตั้งต้น + รับเงินสด + มัดจำเงินสดรับ − มัดจำเงินสดคืน (เหมือน apps/api owner/cash.ts)
  const cashDeposit = deposit.method === 'cash' ? deposit.amount : 0;
  const expected = FLOAT + paid;
  const n = (d: number) => Math.max(0, Math.floor(Number(counts[d] || 0)) || 0);
  const coinsMinor = coins.trim() ? (parseBaht(coins) ?? 0) : 0;
  const counted = DENOMS.reduce((s, d) => s + d * 100 * n(d), 0) + coinsMinor;
  const diff = counted - expected;
  const reasonText = reason === 'other' ? other.trim() : reason;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (parseBaht(floatLeft || '0') === null) return setError('ใส่เงินทอนที่เหลือเป็นบาท');
    if (diff !== 0 && !reasonText) return setError('ยอดไม่ตรง ต้องเลือกหรือเขียนเหตุผล');
    setError(null);
    setSent(true);
  }
  if (sent) {
    return (
      <section className="card card-body" aria-label="ปิดกะแล้ว">
        <div className={styles.receipt}>
          <span className={`badge ${diff === 0 ? 'badge-ok' : 'badge-warn'}`}>{diff === 0 ? 'ยอดตรง' : diff < 0 ? `ขาด ${baht(-diff)}` : `เกิน ${baht(diff)}`}</span>
          <b>ปิดกะแล้ว (ฝึก)</b>
          <span className="muted">กะจริงส่งแล้วแก้เองไม่ได้ · ยอดไม่ตรงเจ้าของร้านเห็นในหน้าภาพรวมพร้อมเหตุผล</span>
        </div>
        <button type="button" className="btn btn-primary btn-block" onClick={onDone}>
          จบการฝึก
        </button>
      </section>
    );
  }
  return (
    <form className="card card-body" aria-label="ปิดกะ" onSubmit={submit}>
      <dl className={styles.ledger}>
        <dt>เงินทอนตั้งต้น</dt>
        <dd>{baht(FLOAT)}</dd>
        <dt>รับเงินสด (บิลที่ออก)</dt>
        <dd>+{baht(paid)}</dd>
        {cashDeposit > 0 && (
          <>
            <dt>มัดจำเงินสด รับ − คืน</dt>
            <dd>
              +{baht(cashDeposit)} −{baht(cashDeposit)}
            </dd>
          </>
        )}
        <dt>
          <b>ควรมีในลิ้นชัก</b>
        </dt>
        <dd>
          <b>{baht(expected)}</b>
        </dd>
      </dl>
      <div className={styles.denoms}>
        {DENOMS.map((d) => (
          <label key={d} className="field">
            แบงก์ {d}
            <input
              className="input"
              inputMode="numeric"
              aria-label={`แบงก์ ${d} จำนวนใบ`}
              value={counts[d] ?? ''}
              onChange={(e) => setCounts({ ...counts, [d]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
              placeholder="0"
            />
          </label>
        ))}
        <label className="field">
          เหรียญ
          <input className="input" inputMode="decimal" aria-label="เหรียญรวม บาท" value={coins} onChange={(e) => setCoins(moneyInput(e.target.value))} placeholder="0" />
        </label>
      </div>
      <div className={styles.total} data-diff={diff === 0 ? 'ok' : 'off'}>
        <span>นับได้ {baht(counted)}</span>
        <b>{diff === 0 ? 'ตรง' : diff < 0 ? `ขาด ${baht(-diff)}` : `เกิน ${baht(diff)}`}</b>
      </div>
      {diff !== 0 && (
        <div className={styles.fields}>
          <label className="field">
            เหตุผล (ต้องเลือกเมื่อยอดไม่ตรง)
            <Picker
              title="เหตุผลที่ยอดไม่ตรง"
              placeholder="เลือกเหตุผล"
              value={reason}
              onChange={setReason}
              options={[{ value: '', label: 'ยังไม่เลือก' }, ...MISMATCH_REASONS.map((r) => ({ value: r, label: r })), { value: 'other', label: 'อื่นๆ (เขียนเอง)' }]}
            />
          </label>
          {reason === 'other' && (
            <label className="field">
              เหตุผลอื่น
              <input className="input" value={other} onChange={(e) => setOther(e.target.value)} maxLength={500} />
            </label>
          )}
        </div>
      )}
      <label className="field" style={{ maxWidth: 280 }}>
        เงินทอนที่เหลือไว้ให้กะถัดไป (บาท)
        <input className="input" inputMode="decimal" value={floatLeft} onChange={(e) => setFloatLeft(moneyInput(e.target.value))} />
      </label>
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      <button className="btn btn-primary btn-block">ส่งปิดยอด (ฝึก)</button>
    </form>
  );
}

function Finish({ onAgain }: { onAgain: () => void }) {
  return (
    <section className="card card-body" aria-label="ฝึกครบแล้ว">
      <div className={styles.receipt}>
        <span className="badge badge-ok">ฝึกครบ 5 ขั้น</span>
        <b>พร้อมปล่อยรถจริงแล้ว</b>
        <span className="muted">เจ้าของร้านเห็นว่าคุณฝึกครบแล้วในหน้าพนักงาน · ฝึกซ้ำได้ทุกเมื่อจากเมนูผู้ใช้</span>
      </div>
      <div className={styles.scan}>
        <button type="button" className="btn" onClick={onAgain}>
          ฝึกอีกรอบ
        </button>
        <Link href="/" className="btn btn-primary">
          กลับหน้าหลัก
        </Link>
      </div>
    </section>
  );
}
