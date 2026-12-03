'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { HelpButton } from '@/components/help-button';
import { AssetPopup } from '@/components/asset-popup';
import { Modal, PageSkeleton } from '@/components/motion';
import { parseScan, QrScanner } from '@/components/qr-scanner';
import { Empty, Notice, PageHeader, useLoad } from '@/components/ui';
import { VehicleTile } from '@/components/vehicle-chip';
import { api } from '@/lib/api';
import type { FleetCount, FleetResult, FleetToday } from '@/lib/api-owner';
import { timeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import { vehicleModel } from '@/lib/vehicle';
import styles from './fleet-count.module.css';
import { Busy } from '@/components/busy';

type NoticeT = { kind: 'ok' | 'danger' | 'warn'; text: string } | null;

const LABEL: Record<FleetResult, string> = {
  seen: 'เจอแล้ว',
  out: 'ออกกับลูกค้า',
  maintenance: 'ซ่อม',
  missing: 'ยังไม่เจอ',
  seen_but_rented: 'อยู่ในลาน แต่สัญญายังเปิด',
};

/**
 * นับรถเช้า/เย็น (ADR 0002 ขั้น 5 · canvas "นับรถ")
 * สแกน QR ทุกคันในลาน → กดจบ → รถที่ไม่เจอและไม่มีสัญญา = แจ้งเจ้าของ · เลย 9:00 ยังไม่นับเช้า = เตือน
 */
export default function FleetCountPage() {
  const today = useLoad(() => api.get<FleetToday>('/v1/fleet-counts/today').then((r) => r.data));
  // ร้านที่ยังไม่มีรถ: ไม่มีอะไรให้นับ → ไม่โชว์ปุ่มนับ/คำเตือนเลย 9:00
  const assets = useLoad(() => api.get<Array<{ id: string }>>('/v1/assets').then((r) => r.data));
  const [count, setCount] = useState<FleetCount | null>(null);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<NoticeT>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [openAsset, setOpenAsset] = useState<string | null>(null);

  async function start(kind: 'morning' | 'evening') {
    setNotice(null);
    try {
      const { data } = await api.post<FleetCount>('/v1/fleet-counts', { kind });
      // เห็นกระดานก่อน (mock นับรถ ขั้น 2) · กด "สแกน QR" เพื่อเปิดกล้อง
      setCount(data);
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  // คำตอบสแกนมาไม่ตามลำดับ (แตะหลายคันเร็ว ๆ) = ใช้เฉพาะคำตอบของคำขอล่าสุดขึ้นไป ไม่ให้ผลเก่าทับผลใหม่
  const scanSeq = useRef(0);
  const appliedSeq = useRef(0);
  async function scan(body: { qrToken: string } | { assetId: string }) {
    if (!count) return;
    const seq = ++scanSeq.current;
    try {
      const { data } = await api.post<FleetCount & { scanned: { code: string } }>(`/v1/fleet-counts/${count.id}/scan`, body);
      if (seq < appliedSeq.current) return;
      appliedSeq.current = seq;
      setCount(data);
      setNotice({ kind: 'ok', text: `${data.scanned.code} ✓ · นับแล้ว ${data.counts.seen + data.counts.seen_but_rented}/${data.counts.total - data.counts.out}` });
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  function onScanText(text: string) {
    const p = parseScan(text);
    if (p && 'token' in p) return void scan({ qrToken: p.token });
    if (p && 'code' in p && count) {
      const norm = (c: string) => c.toUpperCase().replace(/-/g, '');
      const a = count.assets.find((x) => norm(x.code) === norm(p.code));
      if (a) return void scan({ assetId: a.id });
    }
    setNotice({ kind: 'danger', text: 'ไม่ใช่ QR ของรถในร้าน' });
  }

  async function complete() {
    if (!count) return;
    // คำตอบสแกนที่มาช้ากว่าการจบรอบ ห้ามเปิดรอบกลับมาเป็นกำลังนับ
    appliedSeq.current = ++scanSeq.current;
    setBusy(true);
    try {
      const { data } = await api.post<FleetCount>(`/v1/fleet-counts/${count.id}/complete`);
      setCount(data);
      setScanning(false);
      setNotice(data.missingCount ? { kind: 'warn', text: `ไม่เจอ ${data.missingCount} คัน · แจ้งเจ้าของแล้ว` } : { kind: 'ok', text: 'นับครบ · ทุกคันอยู่ครบ' });
      void today.reload();
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    } finally {
      setBusy(false);
    }
  }

  if (today.error) return <Notice notice={{ kind: 'danger', text: today.error }} />;
  if (!today.data) return <PageSkeleton />;
  const t = today.data;
  const noFleet = assets.data?.length === 0 && !count;

  if (noFleet)
    return (
      <div className={styles.page}>
        <PageHeader kicker="หน้าร้าน" title="นับรถ" actions={<HelpButton screen="fleet-count" />} />
        <div className="card card-body">
          <Empty>
            ยังไม่มีรถให้นับ · เพิ่มรถก่อนที่ <Link href="/fleet">รถและของ</Link>
          </Empty>
        </div>
      </div>
    );

  return (
    <div className={styles.page}>
      <PageHeader kicker="หน้าร้าน" title="นับรถ" actions={<HelpButton screen="fleet-count" />} />
      {t.morningOverdue && !count && <div className="alert alert-warn">เลย 9:00 แล้ว ยังไม่ได้นับรถเช้า</div>}
      <Notice notice={notice} />

      {!count && (
        <div className={styles.starts}>
          {(['morning', 'evening'] as const).map((k) => {
            const s = t[k];
            return (
              <button key={k} type="button" className={styles.start} onClick={() => void start(k)} data-done={!!s?.completedAt || undefined}>
                <b>{k === 'morning' ? 'นับเช้า' : 'นับเย็น'}</b>
                <span className="muted" style={{ fontSize: 13 }}>
                  {s?.completedAt ? `นับแล้ว ${timeText(s.completedAt)} · ${s.missingCount ? `ไม่เจอ ${s.missingCount} คัน` : 'ครบ'}` : s ? 'เริ่มแล้ว · แตะเพื่อนับต่อ' : 'ยังไม่นับ'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {count && <Board count={count} busy={busy} onScan={() => setScanning(true)} onFound={(id) => void scan({ assetId: id })} onComplete={() => (count.counts.missing > 0 ? setConfirm(true) : void complete())} onOpen={setOpenAsset} />}
      {count && (
        <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => { setCount(null); void today.reload(); }}>
          ← กลับ
        </button>
      )}

      {/* จบทั้งที่ยังไม่ครบ = ถามก่อน (mock นับรถ ขั้น 7) */}
      <Modal open={confirm && !!count} onClose={() => setConfirm(false)} title={`ยังไม่เจอ ${count?.counts.missing ?? 0} คัน`} width={440}>
        <div className={styles.missList}>
          {count?.assets
            .filter((a) => a.result === 'missing')
            .map((a) => (
              <span key={a.id} className="badge badge-danger">
                {a.code} · {vehicleModel(a)}
              </span>
            ))}
        </div>
        <p className="muted" style={{ fontSize: 13 }}>
          จบการนับตอนนี้ ระบบจะแจ้งเจ้าของทันทีว่าหาไม่เจอ {count?.counts.missing ?? 0} คันนี้
        </p>
        <div className={styles.sheetActs}>
          <button type="button" className="btn" onClick={() => setConfirm(false)}>
            นับต่อ
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { setConfirm(false); void complete(); }}>
            จบการนับ
          </button>
        </div>
      </Modal>

      <AssetPopup assetId={openAsset} ids={count?.assets.map((a) => a.id)} onNavigate={setOpenAsset} onClose={() => setOpenAsset(null)} />
      <QrScanner
        open={scanning}
        onClose={() => setScanning(false)}
        onResult={onScanText}
        footer={count ? <div className="alert alert-ok">นับแล้ว {count.counts.seen + count.counts.seen_but_rented} คัน · ยังไม่เจอ {count.counts.missing} · สแกนต่อได้</div> : undefined}
      />
    </div>
  );
}

type CountAsset = FleetCount['assets'][number];

/**
 * กระดานเช็คชื่อ (mock นับรถ แบบ 2 ทีละขั้น · เลือก 25 พ.ย. 2569)
 * กรอบประ = ต้องหา · เขียว ✓ = เจอ · จาง = ออก/ซ่อม ไม่ต้องหา · เหลือง = อยู่ในลานแต่สัญญายังเปิด · แดง = ไม่เจอ (จบรอบ)
 */
function Board({ count, busy, onScan, onFound, onComplete, onOpen }: { count: FleetCount; busy: boolean; onScan: () => void; onFound: (id: string) => void; onComplete: () => void; onOpen: (id: string) => void }) {
  const done = !!count.completedAt;
  const groups = new Map<string, CountAsset[]>();
  for (const a of [...count.assets].sort((x, y) => x.code.localeCompare(y.code, 'en', { numeric: true }))) {
    const k = vehicleModel(a) || '—';
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  const found = count.counts.seen + count.counts.seen_but_rented;
  const need = found + count.counts.missing;
  const yard = count.assets.filter((a) => a.result === 'seen_but_rented');
  const missing = count.assets.filter((a) => a.result === 'missing');
  const label = count.kind === 'morning' ? 'นับเช้า' : 'นับเย็น';

  return (
    <>
      {done ? (
        <div className={`alert ${missing.length ? 'alert-danger' : 'alert-ok'}`} role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
          <b>
            {label}จบ {timeText(count.completedAt!)} · {missing.length ? `ไม่เจอ ${missing.length} คัน` : 'ครบทุกคัน'}
          </b>
          {missing.length > 0 && <span>แจ้งเจ้าของแล้ว · {missing.map((a) => a.code).join(', ')}</span>}
        </div>
      ) : (
        <div className={styles.head}>
          <b>
            {label} · {count.date}
          </b>
          <span className="badge badge-info">กำลังนับ · เริ่ม {timeText(count.startedAt)}</span>
        </div>
      )}
      {count.snapshot === 'missing_only' && <div className="alert alert-warn">รอบนี้บันทึกไว้แค่คันที่ไม่เจอ (รอบเก่า) · กระดานจึงไม่ครบทุกคัน</div>}
      {yard.map((a) => (
        <div key={a.id} className="alert alert-warn" style={{ alignItems: 'center' }}>
          <span style={{ flex: 1 }}>
            <b>{a.code}</b> อยู่ในลาน แต่สัญญายังเปิด{a.customer ? ` · ${a.customer}` : ''}
          </span>
          {a.rentalId && (
            <Link href={`/rentals/${a.rentalId}`} className="btn btn-sm">
              ไปรับคืน
            </Link>
          )}
        </div>
      ))}

      <div className={styles.legend} aria-hidden="true">
        <span><i data-k="need" />ต้องอยู่ในลาน · ยังไม่เจอ</span>
        <span><i data-k="found" />เจอแล้ว</span>
        <span><i data-k="away" />ออกกับลูกค้า / ซ่อม ไม่ต้องหา</span>
        <span><i data-k="yard" />อยู่ในลาน แต่สัญญายังเปิด</span>
      </div>

      <section className="card card-body">
        {[...groups].map(([name, list]) => {
          const nd = list.filter((a) => a.result === 'seen' || a.result === 'missing' || a.result === 'seen_but_rented');
          return (
            <div key={name} className={styles.group}>
              <h3>
                {name}
                <span>
                  เจอ {nd.filter((a) => a.result !== 'missing').length} / {nd.length} คันที่ต้องอยู่
                </span>
              </h3>
              <div className={styles.tiles}>
                {list.map((a) => {
                  const st = a.result === 'missing' ? (done ? 'notfound' : 'missing') : a.result === 'seen' ? 'found' : a.result === 'seen_but_rented' ? 'yardOpen' : 'away';
                  const small = a.result === 'missing' ? (done ? 'ไม่เจอ' : 'ยังไม่เจอ') : a.result === 'seen' ? 'เจอแล้ว ✓' : a.result === 'seen_but_rented' ? 'สัญญายังเปิด' : LABEL[a.result];
                  const tap = !done && a.result === 'missing';
                  return (
                    <VehicleTile
                      key={a.id}
                      v={{ id: a.id, code: a.code, typeName: a.typeName, model: a.model, color: a.color, plate: a.plate }}
                      state={st}
                      label={small}
                      onOpen={onOpen}
                      onClick={tap ? onFound : undefined}
                      ariaLabel={tap ? `${a.code} ยังไม่เจอ · แตะ = เจอแล้ว` : `${a.code} ${done && a.result === 'missing' ? 'ไม่เจอ' : LABEL[a.result]}`}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </section>

      {!done && (
        <div className={styles.foot}>
          <div className={styles.footStat}>
            <span>
              เจอ <b>{found}</b> / <b>{need}</b> คันที่ต้องอยู่ในลาน · ยังไม่เจอ <b data-bad={count.counts.missing > 0 || undefined}>{count.counts.missing}</b> · ออก {count.counts.out} · ซ่อม {count.counts.maintenance}
            </span>
            <span className={styles.prog} role="progressbar" aria-label="ความคืบหน้าการนับ" aria-valuemin={0} aria-valuemax={need} aria-valuenow={found}>
              <i style={{ width: `${need ? (found / need) * 100 : 100}%` }} />
            </span>
          </div>
          <button type="button" className="btn btn-primary" style={{ minHeight: 48 }} onClick={onScan}>
            ⌗ สแกน QR
          </button>
          <button type="button" className="btn" style={{ minHeight: 48 }} disabled={busy} onClick={onComplete}>
            {busy ? <Busy>กำลังสรุป…</Busy> : 'จบการนับ'}
          </button>
        </div>
      )}
    </>
  );
}
