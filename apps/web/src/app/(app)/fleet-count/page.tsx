'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PageSkeleton } from '@/components/motion';
import { parseScan, QrScanner } from '@/components/qr-scanner';
import { Notice, PageHeader, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { FleetCount, FleetResult, FleetToday } from '@/lib/api-owner';
import { timeText } from '@/lib/format';
import { messageFor } from '@/lib/messages';
import styles from './fleet-count.module.css';

type NoticeT = { kind: 'ok' | 'danger' | 'warn'; text: string } | null;

const RESULT: Record<FleetResult, { label: string; cls: string }> = {
  seen: { label: 'อยู่', cls: 'badge-ok' },
  out: { label: 'ออกกับลูกค้า', cls: 'badge-info' },
  maintenance: { label: 'ซ่อม', cls: 'badge-neutral' },
  missing: { label: 'ยังไม่เจอ', cls: 'badge-danger' },
  seen_but_rented: { label: 'อยู่ในลาน แต่สัญญายังเปิด', cls: 'badge-warn' },
};

/**
 * นับรถเช้า/เย็น (ADR 0002 ขั้น 5 · canvas "นับรถ")
 * สแกน QR ทุกคันในลาน → กดจบ → รถที่ไม่เจอและไม่มีสัญญา = แจ้งเจ้าของ · เลย 9:00 ยังไม่นับเช้า = เตือน
 */
export default function FleetCountPage() {
  const today = useLoad(() => api.get<FleetToday>('/v1/fleet-counts/today').then((r) => r.data));
  const [count, setCount] = useState<FleetCount | null>(null);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<NoticeT>(null);
  const [busy, setBusy] = useState(false);

  async function start(kind: 'morning' | 'evening') {
    setNotice(null);
    try {
      const { data } = await api.post<FleetCount>('/v1/fleet-counts', { kind });
      setCount(data);
      if (!data.completedAt) setScanning(true);
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
    }
  }

  async function scan(body: { qrToken: string } | { assetId: string }) {
    if (!count) return;
    try {
      const { data } = await api.post<FleetCount & { scanned: { code: string } }>(`/v1/fleet-counts/${count.id}/scan`, body);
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

  return (
    <div className={styles.page}>
      <PageHeader kicker="หน้าร้าน" title="นับรถ" />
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

      {count && (
        <>
          <section className="card">
            <div className="card-head">
              <h2>{count.kind === 'morning' ? 'นับเช้า' : 'นับเย็น'} · {count.date}</h2>
              {count.completedAt ? <span className="badge badge-ok">จบแล้ว {timeText(count.completedAt)}</span> : <span className="badge badge-info">กำลังนับ</span>}
            </div>
            <div className={`card-body ${styles.stats}`}>
              <span><b>{count.counts.seen + count.counts.seen_but_rented}</b> อยู่ในลาน</span>
              <span><b>{count.counts.out}</b> ออกกับลูกค้า</span>
              <span><b>{count.counts.maintenance}</b> ซ่อม</span>
              <span data-bad={count.counts.missing > 0 || undefined}><b>{count.counts.missing}</b> ยังไม่เจอ</span>
            </div>
            {!count.completedAt && (
              <div className="card-body" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary" style={{ minHeight: 48, flex: 1 }} onClick={() => setScanning(true)}>
                  ⌗ สแกน QR ต่อ
                </button>
                <button type="button" className="btn" style={{ minHeight: 48, flex: 1 }} disabled={busy} onClick={() => void complete()}>
                  {busy ? 'กำลังสรุป…' : 'จบการนับ'}
                </button>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2>รถทุกคัน</h2>
              <span className="muted" style={{ fontSize: 12 }}>สแกนไม่ติด แตะ "เจอแล้ว" ได้</span>
            </div>
            <ul className={styles.list}>
              {[...count.assets]
                .sort((a, b) => order(a.result) - order(b.result) || a.code.localeCompare(b.code))
                .map((a) => (
                  <li key={a.id}>
                    <b className={styles.code}>{a.code}</b>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span className={`badge ${RESULT[a.result].cls}`}>{RESULT[a.result].label}</span>
                      {a.customer && (
                        <span className="muted" style={{ fontSize: 12 }}>
                          {' '}
                          {a.rentalId ? <Link href={`/rentals/${a.rentalId}`}>{a.customer}</Link> : a.customer}
                        </span>
                      )}
                    </span>
                    {!count.completedAt && a.result === 'missing' && (
                      <button type="button" className="btn btn-sm" onClick={() => void scan({ assetId: a.id })}>
                        เจอแล้ว
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          </section>
          <button type="button" className="btn" onClick={() => { setCount(null); void today.reload(); }}>
            ← กลับ
          </button>
        </>
      )}

      <QrScanner
        open={scanning}
        onClose={() => setScanning(false)}
        onResult={onScanText}
        footer={count ? <div className="alert alert-ok">นับแล้ว {count.counts.seen + count.counts.seen_but_rented} คัน · ยังไม่เจอ {count.counts.missing} · สแกนต่อได้</div> : undefined}
      />
    </div>
  );
}

function order(r: FleetResult) {
  return { missing: 0, seen_but_rented: 1, seen: 2, maintenance: 3, out: 4 }[r];
}
