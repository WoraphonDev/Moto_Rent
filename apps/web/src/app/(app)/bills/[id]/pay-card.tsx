'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, isUncertainOutcome, type Bill, type PaymentMethod } from '@/lib/api';
import { baht, METHOD_LABEL, parseBaht, timeText } from '@/lib/format';
import { messageFor, OUTBOX_UNREADABLE_BLOCKED, UNRESOLVED_STORAGE_BLOCKED } from '@/lib/messages';
import { clearUnresolved, getUnresolved, listQueuedStrict, OUTBOX_EVENT, outboxOwner, removeQueued, saveUnresolved, type OutboxOwner, type QueuedRequest, type Unresolved } from '@/lib/offline';
import styles from './bill.module.css';
import { Busy } from '@/components/busy';
import { shake, shakeInvalid } from '@/components/shake';
import { isValidPaymentRef, moneyInput, normalizePaymentRef } from '@rental/core';

const METHODS: PaymentMethod[] = ['cash', 'promptpay', 'transfer', 'card'];

interface PayRow {
  method: PaymentMethod;
  amount: string;
  /** ADR 0004 ขั้น 5: เลขอ้างอิงจากสลิป (โอน/PromptPay) · รหัสอนุมัติ (บัตร) · เงินสดไม่ใช้ */
  reference: string;
  /** กดรับเงินแล้วแถวนี้ยังผิด (mock p15) · เลขอ้างอิงที่ยังว่างจึงขึ้นแดง · เปลี่ยนวิธีจ่ายแล้วเริ่มใหม่ · ไม่ส่งไป API */
  tried?: boolean;
}

/** การกดรับเงินหนึ่งรอบ · clientId สร้างครั้งเดียว ใช้ซ้ำจนกว่าจะรู้ผลแน่นอน (ส่งซ้ำแล้วระบบไม่รับเงินซ้ำ) */
interface Attempt {
  payments: Array<{ method: PaymentMethod; amount: number; clientId: string; reference?: string }>;
  createdAt: number;
  byName?: string | null;
}

/**
 * entry = กรอก · unsure = ส่งแล้วไม่รู้ผล · remembered = เปิดหน้าใหม่แล้วยังมีรายการไม่รู้ผลในเครื่อง
 * notyet = ตรวจแล้วระบบยังไม่มี · voidask = ยืนยันไม่รับรายการนี้ · queued = เก็บรอส่งในเครื่อง
 * rejected = รอส่งแล้วถูกปฏิเสธ · sent = รอส่งส่งถึงแล้วแต่บิลยังยืนยันไม่ได้
 * (แบบ DAY-08 + ข้อแก้ B1 V1B1PayFix บน canvas หน้า p13)
 */
type Phase = 'entry' | 'unsure' | 'remembered' | 'notyet' | 'voidask' | 'queued' | 'rejected' | 'sent';

/**
 * done 'already' = ตรวจแล้วพบว่าการกดครั้งแรกถึงระบบแล้ว (ไม่ได้บันทึกซ้ำ) · 'synced' = รายการรอส่งส่งถึงแล้ว
 * 'dismissed' = เอารายการรอส่งที่ถูกปฏิเสธออก (โหลดบิลใหม่ ไม่มีข้อความ) · 'refresh' = โหลดบิลใหม่เฉย ๆ (คงข้อความเดิม)
 */
export type PayDone = 'paid' | 'already' | 'synced' | 'dismissed' | 'refresh';

/** รายการเดียวกัน = รหัสชุดเดียวกัน (object อาจถูกสร้างใหม่จากกล่อง/บันทึก · Codex รอบ 8) */
const sameAttempt = (x: Attempt | null, y: Attempt | null) => {
  if (!x || !y) return x === y;
  const a = x.payments.map((p) => p.clientId.toLowerCase()).sort().join(',');
  const b = y.payments.map((p) => p.clientId.toLowerCase()).sort().join(',');
  return a === b;
};
const detailOf = (a: Attempt) => a.payments.map((p) => `${METHOD_LABEL[p.method]} ${baht(p.amount)}`).join(' + ');
const hasAll = (b: Bill, a: Attempt) => {
  const ids = new Set((b.payments ?? []).map((p) => p.clientId).filter(Boolean));
  return a.payments.length > 0 && a.payments.every((p) => ids.has(p.clientId));
};
const fromRecord = (r: Unresolved): Attempt => ({ payments: (r.payments ?? []) as Attempt['payments'], createdAt: r.createdAt, byName: r.byName });
const fromQueued = (q: QueuedRequest): Attempt => {
  const ps = ((q.body as { payments?: Attempt['payments'] } | null)?.payments ?? []).filter((p) => p && p.clientId);
  return { payments: ps, createdAt: q.createdAt };
};

export function PayCard({ bill, byName, onDone, onError }: { bill: Bill; byName?: string | null; onDone: (b: Bill, how?: PayDone) => void; onError: (t: string) => void }) {
  // อ่านรายการค้างจากเครื่องทันทีตั้งแต่ render แรก · มีรายการค้าง = ไม่เห็นฟอร์มเลยแม้ชั่วขณะ
  // อ่านไม่ได้ = ไม่รู้ว่ามีรายการค้างไหม → ห้ามรับเงินจากเครื่องนี้ (Codex รอบ 3 ข้อ 3)
  const [initial] = useState<{ rec: Unresolved | null; broken: boolean }>(() => {
    try {
      return { rec: getUnresolved('payment', bill.id), broken: false };
    } catch {
      return { rec: null, broken: true };
    }
  });
  const [rows, setRows] = useState<PayRow[]>([{ method: 'cash', amount: String(bill.balance / 100), reference: '' }]);
  const [received, setReceived] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttemptState] = useState<Attempt | null>(() => (initial.rec ? fromRecord(initial.rec) : null));
  /** รายการที่หน้านี้ถืออยู่ (อ่านได้ทันที) · ใช้ตรวจกับบิลแม้บันทึกในเครื่องไม่ได้ และล้างแบบเทียบรหัส (Codex รอบ 4) */
  const attemptRef = useRef<Attempt | null>(attempt);
  const setAttempt = useCallback((a: Attempt | null) => {
    attemptRef.current = a;
    setAttemptState(a);
  }, []);
  /** อ่านกล่องรอส่งไม่ได้ (IndexedDB พัง) = ไม่รู้ว่ามีรับเงินรอส่งไหม → ไม่รับเงินใหม่ (Codex รอบ 4 ข้อ 2) */
  const outboxUnknown = useRef(false);
  const [phase, setPhaseState] = useState<Phase>(() => (initial.rec ? 'remembered' : 'entry'));
  const [checkError, setCheckError] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  const [voidedNote, setVoidedNote] = useState<string | null>(null);
  const path = `/v1/bills/${bill.id}/payments`;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const phaseRef = useRef<Phase>(phase);
  /** เปลี่ยนสถานะ + อัปเดต ref ทันที (ตัวกันกดซ้ำ/ตรวจกล่องอ่านค่าล่าสุดได้ก่อน render) */
  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);
  /** คนที่กดรายการนี้ · ล้างบันทึกในนามคนนี้ แม้คำตอบมาหลังเปลี่ยนคนเข้าระบบ (Codex รอบ 3 ข้อ 2) */
  const ownerRef = useRef<OutboxOwner | null>(outboxOwner());
  /** ตรวจกล่องรอส่งครั้งแรกเสร็จหรือยัง · กดรับเงินก่อนเสร็จ = รอก่อน (รายการรอส่งเก่าที่ไม่มีบันทึก · Codex รอบ 3 ข้อ 1) */
  const firstSync = useRef<Promise<void> | null>(null);
  /** กันกดซ้ำ: ตั้งทันทีก่อน await ใด ๆ (Codex รอบ 2 ข้อ 1) */
  const submitting = useRef(false);
  /** ผลตรวจกล่องรอส่งที่ช้ากว่ารอบใหม่ = ทิ้ง (Codex รอบ 2 ข้อ 6) */
  const syncSeq = useRef(0);

  /** จำรายการไว้ในเครื่อง (แบบทันที) ในนามคนที่กด · เก็บไม่ได้ = โยน UnresolvedStorageError */
  function remember(a: Attempt, queued = false) {
    const ids = a.payments.map((p) => p.clientId);
    const rec: Unresolved = { kind: 'payment', targetId: bill.id, ids, payments: a.payments, queued, createdAt: a.createdAt, byName: a.byName ?? null };
    // ทำเครื่องหมาย "อยู่ในกล่องรอส่ง" ทีหลัง = ทับเฉพาะรายการเดียวกัน (อีกแท็บอาจบันทึกรายการใหม่แล้ว · Codex รอบ 5)
    if (queued) saveUnresolved(rec, ownerRef.current ?? undefined, { onlyIfIds: ids });
    else saveUnresolved(rec, ownerRef.current ?? undefined);
  }

  /**
   * ลืมรายการที่จบแล้ว · ล้างด้วยรหัสของรายการนั้นเอง (ไม่ใช่รายการปัจจุบันของหน้า)
   * และล้างสถานะหน้าเฉพาะเมื่อหน้ายังถือรายการนั้นอยู่ (Codex รอบ 6)
   */
  const forget = useCallback(
    (a: Attempt | null = attemptRef.current) => {
      const ids = (a?.payments ?? []).map((p) => p.clientId);
      clearUnresolved('payment', bill.id, ownerRef.current ?? undefined, ids);
      if (sameAttempt(attemptRef.current, a)) setAttempt(null);
    },
    [bill.id, setAttempt],
  );
  /** ผลตรวจกับบิลเบื้องหลังที่ค้างอยู่ · ผู้ใช้ทำอะไรเอง = ผลที่มาทีหลังใช้ไม่ได้แล้ว (Codex รอบ 6) */
  const confirmToken = useRef(0);
  const userActed = () => {
    confirmToken.current++;
  };

  /** จบรายการหนึ่งแล้ว · ถ้ายังมีรายการอื่นค้างในเครื่อง (คนละรหัส) → แสดงรายการนั้น ไม่เปิดฟอร์ม (Codex รอบ 5 P1) */
  const showLeftOrEntry = useCallback(() => {
    let left: Unresolved | null = null;
    try {
      left = getUnresolved('payment', bill.id);
    } catch {
      /* อ่านไม่ได้: ตอนกดรับเงินจะถูกกันเอง */
    }
    if (left) {
      setAttempt(fromRecord(left));
      setPhase('remembered');
    } else setPhase('entry');
  }, [bill.id, setAttempt, setPhase]);

  /** รายการรอส่งหายจากกล่องแล้ว → บิลต้องยืนยันรหัสก่อน จึงบอกว่าถึงแล้ว */
  const confirmSent = useCallback(
    async (a: Attempt, seq: number) => {
      const token = confirmToken.current;
      const stale = () => seq !== syncSeq.current || token !== confirmToken.current;
      try {
        const { data } = await api.get<Bill>(`/v1/bills/${bill.id}`);
        if (stale()) return;
        if (hasAll(data, a)) {
          forget(a);
          showLeftOrEntry();
          doneRef.current(data, 'synced');
        } else setPhase('notyet');
      } catch {
        if (!stale()) setPhase('sent');
      }
    },
    [bill.id, forget, setPhase, showLeftOrEntry],
  );

  // รายการของบิลนี้ในกล่องรอส่ง: รอส่ง / ถูกปฏิเสธ / ส่งถึงแล้ว → แสดงแทนฟอร์ม (กันรับเงินซ้ำ)
  const sync = useCallback(async () => {
    const seq = ++syncSeq.current;
    let items: QueuedRequest[];
    try {
      items = (await listQueuedStrict()).filter((i) => i.path === path);
      outboxUnknown.current = false;
    } catch {
      outboxUnknown.current = true;
      return;
    }
    if (seq !== syncSeq.current) return;
    let rec: Unresolved | null = null;
    try {
      rec = getUnresolved('payment', bill.id);
    } catch {
      /* อ่านไม่ได้: ดูจากกล่องรอส่งอย่างเดียว */
    }
    const waiting = items.find((i) => !i.failed);
    const bad = items.find((i) => i.failed);
    // จับคู่รายการในกล่องกับบันทึกในเครื่องเฉพาะเมื่อรหัสตรงกัน · ไม่ตรง = คนละรายการ (Codex รอบ 5 P1)
    const idsOf = (q: QueuedRequest) => fromQueued(q).payments.map((p) => p.clientId.toLowerCase()).sort().join(',');
    const recIds = rec ? [...rec.ids].map((x) => x.toLowerCase()).sort().join(',') : '';
    const recFor = (q: QueuedRequest) => (rec && idsOf(q) === recIds ? rec : null);
    if (waiting) {
      const mine = recFor(waiting);
      const a = mine ? fromRecord(mine) : fromQueued(waiting);
      setAttempt(a);
      setPhase('queued');
      // ไม่มีบันทึก หรือเป็นรายการเดียวกันแต่ยังไม่ได้ทำเครื่องหมาย → ทำเครื่องหมาย "อยู่ในกล่อง" (ไม่ทับรายการอื่น)
      if (a.payments.length && (!rec || (mine && !mine.queued))) {
        try {
          remember(a, true);
        } catch {
          /* กล่องรอส่งยังถือรายการไว้ · ส่งถึงแล้วจะตรวจกับบิลจากรายการในกล่องไม่ได้ แต่ฟอร์มยังปิดจนกล่องว่าง */
        }
      }
      return;
    }
    if (bad && bad.failed!.code === 'request_ids_mixed') {
      // ชุดปน: บางรายการถึงแล้ว · ไม่ใช่ "ไม่มีเงินเข้า" → เอาออกจากกล่อง แล้วให้ตรวจ/ปิดรหัส (Codex รอบ 3 ข้อ 4)
      const mine = recFor(bad);
      const a = mine ? fromRecord(mine) : fromQueued(bad);
      setAttempt(a);
      if (!mine && a.payments.length) {
        try {
          // มีบันทึกของรายการอื่นอยู่ = ไม่ทับ
          if (rec) throw new Error('other_attempt');
          remember(a);
        } catch {
          /* ยังปิดรหัสจากหน้านี้ได้ */
        }
      }
      setCheckError(messageFor(new ApiError(409, 'request_ids_mixed')));
      setPhase('notyet');
      await removeQueued(bad.id).catch(() => undefined);
      return;
    }
    if (bad) {
      const mine = recFor(bad);
      setAttempt(mine ? fromRecord(mine) : fromQueued(bad));
      setFailed({ id: bad.id, text: messageFor(new ApiError(bad.failed!.status, bad.failed!.code)) });
      setPhase('rejected');
      // ยอดบนหน้าอาจเก่า (อีกเครื่องรับไปแล้ว) · โหลดบิลจริงใหม่ โดยไม่บอกว่ารับเงินสำเร็จ
      void api
        .get<Bill>(`/v1/bills/${bill.id}`)
        .then(({ data }) => doneRef.current(data, 'refresh'))
        .catch(() => undefined);
      return;
    }
    // ไม่อยู่ในกล่องแล้ว (ส่งถึง หรือกล่องถูกล้าง) → ให้บิลยืนยัน
    // หน้ากำลังรอรายการไหนอยู่ ยืนยันรายการนั้น (อาจไม่ใช่รายการในบันทึก · Codex รอบ 5 P1)
    // ดูสถานะหน้าด้วย: บันทึกว่า "อยู่ในกล่อง" อาจล้มเหลว (Codex รอบ 3 ข้อ 6, รอบ 4 ข้อ 3)
    const held = attemptRef.current;
    // ไม่รอผลจากเน็ต: ตรวจครั้งแรก (ที่ปุ่มรับเงินรอ) ต้องจบเร็ว ไม่ค้างตามเน็ต (Codex รอบ 6)
    if (phaseRef.current === 'queued' && held && held.payments.length) {
      void confirmSent(held, seq);
      return;
    }
    if (rec?.queued) {
      const a = fromRecord(rec);
      setAttempt(a);
      void confirmSent(a, seq);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, bill.id, confirmSent, setPhase]);

  useEffect(() => {
    firstSync.current = sync();
    const onChange = () => {
      // เปลี่ยนเฉพาะตอนที่หน้านี้กำลังรอกล่องรอส่ง · ไม่แทรกตอนพนักงานกำลังเลือก
      if (phaseRef.current === 'queued' || phaseRef.current === 'rejected') void sync();
    };
    window.addEventListener(OUTBOX_EVENT, onChange);
    return () => window.removeEventListener(OUTBOX_EVENT, onChange);
  }, [sync]);

  // ยอดค้างเปลี่ยน (เพิ่มรายการ/รับเงินบางส่วน) → เริ่มใหม่จากยอดใหม่
  useEffect(() => {
    setRows([{ method: 'cash', amount: String(bill.balance / 100), reference: '' }]);
    setReceived('');
  }, [bill.balance]);

  const parsed = rows.map((r) => parseBaht(r.amount));
  // ไม่ใช่เงินสด = ต้องมีเลขอ้างอิงที่ถูกรูปแบบ (กติกาเดียวกับ API)
  const refIssue = (i: number) => {
    const r = rows[i]!;
    if (r.method === 'cash') return null;
    const ref = normalizePaymentRef(r.reference);
    if (!ref) return r.method === 'card' ? 'ใส่รหัสอนุมัติจากสลิปเครื่องรูด' : 'ใส่เลขอ้างอิงจากสลิป';
    return isValidPaymentRef(ref) ? null : 'ใช้ตัวอังกฤษและตัวเลข 4–40 ตัว';
  };
  const valid = parsed.every((v) => v !== null && v > 0) && rows.every((_, i) => !refIssue(i));
  // F03 · บอกทีละแถวว่าทำไมยังรับเงินไม่ได้ (กฎเดิม: ทุกแถว > 0 และไม่เกินยอดค้าง)
  const rowIssue = (i: number) => (rows[i]!.amount.trim() === '' ? `ใส่จำนวนเงินของรายการนี้${rows.length > 1 ? ' หรือกด “ลบ”' : ''}` : parsed[i] === null ? 'จำนวนเงินไม่ถูกรูปแบบ (ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง)' : parsed[i]! <= 0 ? `จำนวนเงินต้องมากกว่า 0${rows.length > 1 ? ' หรือกด “ลบ”' : ''}` : null);
  const paying = parsed.reduce<number>((s, v) => s + (v ?? 0), 0);
  const remaining = bill.balance - paying;
  const cash = rows.reduce((s, r, i) => s + (r.method === 'cash' ? (parsed[i] ?? 0) : 0), 0);
  const receivedMinor = received.trim() ? parseBaht(received) : null;
  const change = receivedMinor !== null ? receivedMinor - cash : null;
  // mock p15: แถวเดียวเกินยอด = บอกที่ช่องเลย (บรรทัดเทา "ยอดค้าง" กลายเป็นเหตุผลสีแดงที่บรรทัดเดิม) · หลายแถว = บอกรวมใต้ยอด
  const amountIssue = (i: number) => rowIssue(i) ?? (rows.length === 1 && remaining < 0 ? `เกินยอดค้าง ${baht(-remaining)} · รับได้ไม่เกิน ${baht(bill.balance)}` : null);
  const sumOver = rows.length > 1 && remaining < 0;
  const showRefIssue = (i: number) => (rows[i]!.reference.trim() !== '' || !!rows[i]!.tried) && !!refIssue(i);

  function update(i: number, patch: Partial<PayRow>) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }


  async function send(a: Attempt) {
    const retry = phaseRef.current === 'notyet';
    setBusy(true);
    setCheckError(null);
    try {
      const { data } = await api.post<Bill>(path, { payments: a.payments });
      forget(a);
      if (!attemptRef.current) setPhase('entry');
      onDone(data, 'paid');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'queued_offline') {
        // อยู่ในกล่องรอส่งพร้อม clientId เดิมแล้ว · ส่งเองเมื่อเน็ตกลับมา · ส่งถึงแล้วยังต้องให้บิลยืนยัน
        try {
          remember(a, true);
        } catch {
          /* รายการเดิม (queued=false) ยังอยู่ในเครื่อง · เปิดใหม่จะให้ตรวจผล */
        }
        setPhase('queued');
        // กล่องอาจส่งเสร็จ/ถูกปฏิเสธไปก่อนหน้านี้แล้ว (event หลุดตอนยังไม่อยู่ในสถานะรอส่ง) → ตรวจซ้ำเอง
        void sync();
      } else if (isUncertainOutcome(err)) {
        // ส่งถึงระบบแล้วแต่ไม่รู้ผล · เก็บรายการเดิมไว้ (จำในเครื่องแล้วตั้งแต่ก่อนส่ง) ห้ามสร้างรายการใหม่
        if (retry) setCheckError(`ส่งไม่ได้: ${messageFor(err)} · ไม่รู้ว่าถึงระบบหรือยัง กด “ส่งอีกครั้ง” ได้ (รายการเดิม)`);
        else setPhase('unsure');
      } else if (err instanceof ApiError && err.code === 'request_ids_mixed') {
        // ชุดปน: ห้ามลืมรายการ · ให้ตรวจยอดกับบิล
        setPhase('notyet');
        setCheckError(messageFor(err));
      } else {
        // ถูกปฏิเสธแน่นอน (รวมถึงรหัสถูกปิดไปแล้ว) → ไม่มีเงินเข้าจากรายการนี้ · เริ่มใหม่ได้
        forget(a);
        if (!attemptRef.current) setPhase('entry');
        // สลิปเดียวใช้ 2 บิลไม่ได้: บอกบิล/ลูกค้าเดิม ให้ตรวจสลิป
        if (err instanceof ApiError && err.code === 'payment_reference_used') {
          const who = String(err.data.customer ?? '');
          const no = err.data.receiptNo ? ` ใบเสร็จ ${String(err.data.receiptNo)}` : '';
          onError(`เลขอ้างอิงนี้ใช้รับเงินบิลของ ${who}${no} ไปแล้ว · สลิปเดียวใช้ปิด 2 บิลไม่ได้ ตรวจสลิปอีกครั้ง`);
        } else onError(messageFor(err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting.current || busy) return;
    if (!valid || remaining < 0 || paying <= 0) {
      // ยังรับไม่ได้: เหตุผลอยู่ที่ช่องแล้ว · ช่องที่ผิดสั่นหลังหน้าวาดข้อความเสร็จ (mock p15)
      const form = e.currentTarget as HTMLFormElement;
      setRows((rs) => rs.map((r) => ({ ...r, tried: true })));
      requestAnimationFrame(() => {
        shakeInvalid(form);
        // ไปที่ช่องแรกที่ผิด: เลื่อนมาให้เห็น + โปรแกรมอ่านจออ่านเหตุผล (aria-describedby) · เหมือน FormHints
        form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
        if (sumOver) shake(document.getElementById('pay-why'));
      });
      return;
    }
    submitting.current = true;
    userActed();
    try {
      // รอตรวจกล่องรอส่งครั้งแรกให้เสร็จก่อน · มีรายการค้างของบิลนี้ = ไม่สร้างรายการใหม่
      if (firstSync.current) await firstSync.current;
      if (outboxUnknown.current) await sync();
      if (outboxUnknown.current) return onError(OUTBOX_UNREADABLE_BLOCKED);
      if (phaseRef.current !== 'entry') return;
      // อ่านกล่องรอส่งอีกครั้งก่อนส่ง · มีรายการของบิลนี้ (event อาจยังมาไม่ถึง) = ไม่สร้างรายการใหม่ (Codex รอบ 7)
      let pending: QueuedRequest[];
      try {
        pending = (await listQueuedStrict()).filter((i) => i.path === path);
      } catch {
        return onError(OUTBOX_UNREADABLE_BLOCKED);
      }
      if (pending.length) {
        await sync();
        return;
      }
      if (phaseRef.current !== 'entry') return;
      let existing: Unresolved | null;
      try {
        existing = getUnresolved('payment', bill.id);
      } catch {
        return onError(UNRESOLVED_STORAGE_BLOCKED);
      }
      if (initial.broken && !existing) {
        // เคยอ่านไม่ได้ตอนเปิดหน้า · ไม่รู้ว่ามีรายการค้างอยู่ไหม
        return onError(UNRESOLVED_STORAGE_BLOCKED);
      }
      if (existing) {
        setAttempt(fromRecord(existing));
        return setPhase('remembered');
      }
      ownerRef.current = outboxOwner();
      const a: Attempt = {
        payments: rows.map((r, i) => ({ method: r.method, amount: parsed[i]!, clientId: crypto.randomUUID(), ...(r.method === 'cash' ? {} : { reference: normalizePaymentRef(r.reference) }) })),
        createdAt: Date.now(),
        byName: byName ?? null,
      };
      // จำไว้ในเครื่องก่อนส่ง (แบบทันที) · ถ้าแอปปิด/รีเฟรชกลางทาง เปิดใหม่ยังรู้ว่ามีรายการค้าง · จำไม่ได้ = ไม่ส่ง
      try {
        remember(a);
      } catch {
        return onError(UNRESOLVED_STORAGE_BLOCKED);
      }
      setAttempt(a);
      setVoidedNote(null);
      await send(a);
    } finally {
      submitting.current = false;
    }
  }

  /** โหลดบิลล่าสุด ดูว่ามีรายการ clientId ของรอบนี้หรือยัง (มีแล้ว = สำเร็จตั้งแต่ครั้งแรก) */
  async function check() {
    const a = attemptRef.current;
    if (!a) return;
    userActed();
    setBusy(true);
    setCheckError(null);
    const wasSent = phase === 'sent';
    try {
      const { data } = await api.get<Bill>(`/v1/bills/${bill.id}`);
      if (hasAll(data, a)) {
        forget(a);
        showLeftOrEntry();
        onDone(data, wasSent ? 'synced' : 'already');
      } else {
        setPhase('notyet');
      }
    } catch (err) {
      setCheckError(`ตรวจยอดไม่ได้: ${messageFor(err)} · ลองอีกครั้งเมื่อเน็ตดีขึ้น`);
    } finally {
      setBusy(false);
    }
  }

  /** ไม่รับรายการนี้แล้ว · ระบบปิดรหัส (คำขอเดิมไปถึงทีหลังไม่บันทึก) หรือบอกว่าถึงแล้ว */
  async function voidAttempt() {
    const a = attemptRef.current;
    if (!a) return;
    userActed();
    setBusy(true);
    setCheckError(null);
    try {
      const { data } = await api.post<{ status: 'voided' | 'applied' | 'partial'; bill: Bill }>(`${path}/void`, { clientIds: a.payments.map((p) => p.clientId) });
      const detail = detailOf(a);
      forget(a);
      showLeftOrEntry();
      if (data.status === 'applied') onDone(data.bill, 'already');
      else if (data.status === 'partial') {
        onDone(data.bill, 'refresh');
        setVoidedNote(`บางรายการถึงระบบแล้ว · ที่เหลือปิดรหัสแล้ว (ระบบจะไม่บันทึกถ้ามาทีหลัง) · ตรวจรายการรับเงินในบิล · ยอดค้าง ${baht(data.bill.balance)}`);
      } else {
        // ยอดล่าสุดจากระบบ (อีกเครื่องอาจรับไปบางส่วนแล้ว) · Codex รอบ 2 ข้อ 8
        onDone(data.bill, 'refresh');
        setVoidedNote(`ไม่รับรายการ ${detail} แล้ว · ยอดค้าง ${baht(data.bill.balance)} · รับเงินใหม่ได้ด้านล่าง`);
      }
    } catch (err) {
      setCheckError(`ยกเลิกรายการไม่ได้: ${messageFor(err)} · ลองอีกครั้งเมื่อเน็ตดีขึ้น`);
    } finally {
      setBusy(false);
    }
  }

  /** รายการรอส่งที่ถูกปฏิเสธ: พนักงานรับทราบแล้ว → เอาออกจากกล่องรอส่ง แล้วโหลดบิลใหม่ */
  async function dismiss() {
    if (!failed) return;
    // จำรายการที่กำลังเอาออกไว้ก่อนรอ · ระหว่างรอ หน้าอาจเปลี่ยนไปถือรายการอื่น (Codex รอบ 7)
    const a = attemptRef.current;
    const item = failed;
    userActed();
    setBusy(true);
    try {
      await removeQueued(item.id);
      forget(a);
      setFailed(null);
      const { data } = await api.get<Bill>(`/v1/bills/${bill.id}`).catch(() => ({ data: bill }));
      onDone(data, 'dismissed');
      // หน้าเปลี่ยนไปถือรายการอื่นระหว่างรอแล้ว (เช่น Y เข้ากล่องรอส่ง) → ไม่ทับสถานะนั้น
      if (attemptRef.current && !sameAttempt(attemptRef.current, a)) return;
      // ยังมีรายการอื่นค้างในเครื่อง (คนละรหัสกับที่เพิ่งเอาออก) → แสดงรายการนั้นต่อ ไม่เปิดฟอร์ม
      showLeftOrEntry();
      // กล่องรอส่งอาจมีรายการของบิลนี้ที่ยังไม่ได้แสดง → ตรวจอีกครั้ง
      void sync();
    } finally {
      setBusy(false);
    }
  }

  const head = (badge: string, cls = 'badge-warn') => (
    <div className="card-head">
      <h2 id="pay-title">รับเงิน</h2>
      <span className={`badge ${cls}`}>{badge}</span>
    </div>
  );
  const box = { flexDirection: 'column', alignItems: 'flex-start', gap: 4 } as const;
  const when = attempt ? `กดเมื่อ ${timeText(new Date(attempt.createdAt).toISOString())}${attempt.byName ? ` โดย${attempt.byName}` : ''}` : '';
  const pending = attempt && attempt.payments.length > 0 && (
    <div className={styles.pending}>
      <b>{detailOf(attempt)}</b>
      <span className="muted">{when}</span>
    </div>
  );
  const errLine = checkError && (
    <span role="alert" className={styles.over} style={{ fontWeight: 400, fontSize: 13 }}>
      {checkError}
    </span>
  );

  if (phase === 'queued') {
    return (
      <section className={`card ${styles.payCard}`} aria-labelledby="pay-title">
        {head('รอส่ง')}
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="alert alert-warn" role="status" style={box}>
            <b>รอส่ง · ยังไม่ยืนยันกับระบบ</b>
            <span>เก็บการรับเงินไว้ในเครื่องนี้ จะส่งเองเมื่อเน็ตกลับมา · อย่ารับเงินซ้ำ · ดูรายการรอส่งที่แถบด้านบน</span>
          </div>
          {pending}
        </div>
      </section>
    );
  }

  if (phase === 'rejected') {
    return (
      <section className={`card ${styles.payCard}`} aria-labelledby="pay-title">
        {head('ไม่ได้บันทึก', 'badge-danger')}
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="alert alert-danger" role="alert" style={box}>
            <b>ระบบไม่รับเงินรายการที่รอส่ง</b>
            <span>
              {attempt && attempt.payments.length ? `${detailOf(attempt)} (เก็บไว้ตอนไม่มีเน็ต ${timeText(new Date(attempt.createdAt).toISOString())})` : 'รายการรับเงินที่เก็บไว้ตอนไม่มีเน็ต'} ถูกปฏิเสธ: {failed?.text} · ไม่มีเงินเข้าบิลจากรายการนี้
            </span>
          </div>
          <span style={{ fontSize: 13 }}>ถ้ารับเงินจากลูกค้ามาแล้ว: ตรวจกับคนที่รับจากอีกเครื่อง แล้วคืนส่วนที่เกิน</span>
          <button type="button" className="btn btn-block" disabled={busy} onClick={() => void dismiss()}>
            รับทราบ · เอารายการนี้ออก
          </button>
        </div>
      </section>
    );
  }

  if (attempt && phase !== 'entry') {
    const title =
      phase === 'unsure'
        ? 'ไม่แน่ใจว่ารับเงินสำเร็จหรือยัง'
        : phase === 'remembered'
          ? 'ยังไม่รู้ผลการรับเงินรายการหนึ่ง'
          : phase === 'sent'
            ? 'ส่งรายการรอส่งแล้ว · ยังยืนยันกับบิลไม่ได้'
            : phase === 'voidask'
              ? `ยืนยันไม่รับรายการ ${detailOf(attempt)}?`
              : 'ระบบยังไม่มีรายการนี้';
    const body =
      phase === 'unsure'
        ? 'ส่งถึงระบบแล้วแต่คำตอบกลับมาไม่ครบ · กด “ตรวจยอดล่าสุด” ก่อน อย่ากดรับเงินใหม่ · เครื่องนี้จำรายการไว้แม้ออกจากหน้า'
        : phase === 'remembered'
          ? 'เน็ตหลุดตอนกดรับเงิน · เครื่องนี้จำรายการไว้แม้ออกจากหน้า รีเฟรช หรือปิดแอป · ตรวจผลก่อน จึงจะรับเงินบิลนี้ใหม่ได้'
          : phase === 'sent'
            ? 'ส่งไปถึงแล้ว แต่โหลดบิลล่าสุดไม่ได้ (เน็ตยังไม่นิ่ง) · ห้ามรับเงินใหม่จนกว่าบิลยืนยันรายการนี้'
            : phase === 'voidask'
              ? 'ระบบจะปิดรหัสรายการนี้ถาวร ถ้าคำขอเดิมไปถึงทีหลังจะไม่ถูกบันทึก · ถ้าเงินอยู่ในมือแล้ว ให้คืนลูกค้าหรือรับใหม่เป็นรายการใหม่ · บันทึกประวัติ'
              : 'เลือกอย่างใดอย่างหนึ่ง · ทั้งสองทางไม่ทำให้รับเงินซ้ำ';
    return (
      <section className={`card ${styles.payCard}`} aria-labelledby="pay-title">
        {head(phase === 'notyet' || phase === 'voidask' ? 'ยังไม่ถึงระบบ' : phase === 'sent' ? 'รอยืนยัน' : phase === 'remembered' ? 'ยังไม่รู้ผล' : 'ไม่แน่ใจ')}
        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="alert alert-warn" role="status" style={box}>
            <b>{title}</b>
            <span>{body}</span>
          </div>
          {pending}
          {(phase === 'unsure' || phase === 'remembered' || phase === 'sent') && (
            <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void check()}>
              {busy ? <Busy>กำลังตรวจ…</Busy> : 'ตรวจยอดล่าสุด'}
            </button>
          )}
          {phase === 'notyet' && (
            <>
              <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void send(attempt)}>
                {busy ? <Busy>กำลังรับเงิน…</Busy> : 'ส่งอีกครั้ง (รายการเดิม)'}
              </button>
              <button type="button" className="btn btn-block" disabled={busy} onClick={() => setPhase('voidask')}>
                ไม่รับรายการนี้แล้ว
              </button>
              <span className="muted" style={{ fontSize: 12 }}>
                “ไม่รับรายการนี้แล้ว” ใช้เมื่อลูกค้าเปลี่ยนวิธีจ่ายหรือจำนวน · ระบบจะปิดรหัสนี้ ถ้าคำขอเดิมไปถึงทีหลังจะไม่ถูกบันทึก
              </span>
            </>
          )}
          {phase === 'voidask' && (
            <>
              <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={() => void voidAttempt()}>
                {busy ? <Busy>กำลังยกเลิก…</Busy> : 'ยืนยัน ไม่รับรายการนี้'}
              </button>
              <button type="button" className="btn btn-block" disabled={busy} onClick={() => setPhase('notyet')}>
                กลับ
              </button>
            </>
          )}
          {errLine}
        </div>
      </section>
    );
  }

  // ไม่มีรายการค้างในเครื่อง และบิลไม่ต้องรับเงินแล้ว → ไม่แสดงฟอร์ม
  if (bill.status !== 'open' || bill.balance <= 0) return null;

  return (
    <form className={`card ${styles.payCard}`} onSubmit={submit} aria-labelledby="pay-title">
      <div className="card-head">
        <h2 id="pay-title">รับเงิน</h2>
        <b className={styles.payBalance}>{baht(bill.balance)}</b>
      </div>
      <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {voidedNote && (
          <div className="alert alert-ok" role="status">
            {voidedNote}
          </div>
        )}
        {rows.map((r, i) => (
          <div key={i} className={styles.payRow}>
            <div className={styles.methods} role="radiogroup" aria-label={`วิธีจ่ายรายการที่ ${i + 1}`}>
              {METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={styles.method}
                  aria-pressed={r.method === m}
                  // เปลี่ยนวิธีจ่าย = ช่องเลขอ้างอิงใหม่ของแถวนี้ · ยังไม่แดงจนกว่าจะกดรับเงินอีกครั้ง (แถวอื่นคงเดิม)
                  onClick={() => update(i, r.method === m ? {} : { method: m, tried: false })}
                >
                  {METHOD_LABEL[m]}
                </button>
              ))}
            </div>
            <div className={styles.amountRow}>
              <label className="field" style={{ flex: 1 }}>
                <span className="sr-only">จำนวนเงิน (บาท)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  value={r.amount}
                  onChange={(e) => update(i, { amount: moneyInput(e.target.value) })}
                  aria-invalid={amountIssue(i) ? true : undefined}
                  aria-describedby={amountIssue(i) || rows.length === 1 ? `pay-row-${i}-err` : undefined}
                />
                {(amountIssue(i) || rows.length === 1) && (
                  <small id={`pay-row-${i}-err`} className={amountIssue(i) ? styles.over : 'muted'} style={{ fontWeight: 400 }}>
                    {amountIssue(i) ?? `ยอดค้าง ${baht(bill.balance)}`}
                  </small>
                )}
              </label>
              {rows.length > 1 && (
                <button type="button" className="btn" style={{ minHeight: 44 }} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label="ลบรายการจ่ายนี้">
                  ลบ
                </button>
              )}
            </div>
            {r.method !== 'cash' && (
              <label className="field" >
                <span className="sr-only">{r.method === 'card' ? 'รหัสอนุมัติ' : 'เลขอ้างอิงจากสลิป'}</span>
                <input
                  className="input"
                  style={{ fontFamily: 'ui-monospace, Menlo, monospace', letterSpacing: '0.03em' }}
                  autoCapitalize="characters"
                  autoComplete="off"
                  maxLength={60}
                  placeholder={r.method === 'card' ? 'รหัสอนุมัติ (APPR CODE)' : 'เลขอ้างอิงจากสลิป'}
                  value={r.reference}
                  onChange={(e) => update(i, { reference: e.target.value })}
                  aria-invalid={showRefIssue(i) ? true : undefined}
                  aria-describedby={`pay-ref-${i}-hint`}
                />
                <small id={`pay-ref-${i}-hint`} className={showRefIssue(i) ? styles.over : 'muted'} style={{ fontWeight: 400 }}>
                  {showRefIssue(i) ? refIssue(i) : r.method === 'card' ? 'จากสลิปเครื่องรูด · ตัวอังกฤษ/ตัวเลข' : 'Ref/เลขที่รายการบนสลิป · เว้นวรรค/ขีดใส่มาได้'}
                </small>
              </label>
            )}
          </div>
        ))}
        {rows.length < 4 && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => setRows((rs) => [...rs, { method: 'promptpay', amount: remaining > 0 ? String(remaining / 100) : '', reference: '' }])}
          >
            + แยกจ่ายอีกวิธี
          </button>
        )}
        <div className={styles.kv}>
          <span className="muted">รับครั้งนี้</span>
          <b>{baht(paying)}</b>
          <span className="muted">{remaining >= 0 ? 'คงค้างหลังรับ' : 'เกินยอด'}</span>
          <b className={remaining < 0 ? styles.over : undefined}>{baht(Math.abs(remaining))}</b>
        </div>
        {cash > 0 && (
          <div className={styles.changeBox}>
            <label className="field">
              รับเงินสดมา (บาท) <span className="muted" style={{ fontWeight: 400 }}>(ไว้คิดเงินทอน)</span>
              <input className="input" inputMode="decimal" value={received} onChange={(e) => setReceived(moneyInput(e.target.value))} placeholder={String(cash / 100)} />
            </label>
            {/* ปุ่มเงินสดด่วน (mock bills): พอดี · แบงก์ที่มักได้รับ */}
            <div className={styles.quickCash} role="group" aria-label="รับเงินสดด่วน">
              <button type="button" className="btn btn-sm" onClick={() => setReceived(String(cash / 100))}>
                พอดี
              </button>
              {[100_000, 150_000, 200_000, 500_000]
                .filter((v) => v > cash)
                .slice(0, 3)
                .map((v) => (
                  <button key={v} type="button" className="btn btn-sm" onClick={() => setReceived(String(v / 100))}>
                    {baht(v)}
                  </button>
                ))}
            </div>
            {change !== null && (
              <div className={styles.kv}>
                <span className="muted">{change >= 0 ? 'เงินทอน' : 'ยังขาด'}</span>
                <b className={change < 0 ? styles.over : undefined}>{baht(Math.abs(change))}</b>
              </div>
            )}
          </div>
        )}
        {/* หลายแถวรวมเกินยอด: ไม่มีช่องเดียวให้บอก → บอกรวมตรงนี้ (เหตุผลอื่นอยู่ที่ช่องของมันแล้ว) */}
        {!busy && sumOver && (
          <span id="pay-why" className={styles.over} role="status" style={{ fontSize: 13 }}>
            รวมเกินยอดค้าง {baht(-remaining)} · ลดจำนวนในรายการใดรายการหนึ่ง
          </span>
        )}
        {/* mock p15: ปุ่มกดได้เสมอ (ยกเว้นกำลังบันทึก) · กดตอนยังผิด = ไม่ส่ง ช่องที่ผิดแดง + สั่น */}
        <button className="btn btn-primary btn-block" aria-describedby={!busy && sumOver ? 'pay-why' : undefined} disabled={busy}>
          {busy ? <Busy>กำลังบันทึก…</Busy> : remaining === 0 ? `รับ ${baht(paying)} · ปิดบิล` : `รับ ${baht(paying)}`}
        </button>
      </div>
    </form>
  );
}
