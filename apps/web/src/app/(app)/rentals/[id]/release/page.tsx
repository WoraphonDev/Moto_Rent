'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { HelpButton } from '@/components/help-button';
import { useRentalPhotos } from '@/components/photo-slots';
import { RELEASE_SLOTS, ReleaseCamera, type CameraProgress, type Unit } from '@/components/release-camera';
import { PageSkeleton } from '@/components/motion';
import { Notice } from '@/components/ui';
import { api, ApiError, isUncertainOutcome, type Rental } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import { enqueue } from '@/lib/offline';
import { clearDraft, readDraft, type ReleaseDraft } from '@/lib/release-draft';
import styles from './release.module.css';
import { Busy } from '@/components/busy';

/**
 * ปล่อยรถ: ถ่ายรูปครบทุกมุม → กดปล่อย (ADR 0002 · canvas "ปล่อยรถ 2/2")
 * ปุ่มปล่อยกดได้เมื่อทุกคันมีรูปครบ 5 มุม · นับค่าบริการระบบตอนกดปล่อย
 */
export default function ReleasePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [rental, setRental] = useState<Rental | null>(null);
  const [draft, setDraft] = useState<ReleaseDraft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const photos = useRentalPhotos(id);
  const [progress, setProgress] = useState<CameraProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'danger' | 'warn' | 'ok'; text: string } | null>(null);

  useEffect(() => {
    const d = readDraft(id);
    setDraft(d);
    api
      .get<Rental>(`/v1/rentals/${encodeURIComponent(id)}`)
      .then(({ data }) => setRental(data))
      .catch((e) => {
        // ออฟไลน์ + มีร่างจากหน้าปล่อยเช่า = ถ่ายรูปต่อได้
        if (!d) setLoadError(messageFor(e));
      });
  }, [id]);

  const onProgress = useCallback((p: CameraProgress) => setProgress(p), []);

  // ปล่อยแล้ว (เช่น กดจากอีกเครื่อง) → กลับไปหน้าสัญญา
  useEffect(() => {
    if (rental?.releasedAt) router.replace(`/rentals/${id}`);
  }, [rental?.releasedAt, id, router]);

  // คงอ้างอิงเดิมระหว่าง render (กล้องใช้เป็น dependency)
  const units: Unit[] = useMemo(
    () => (rental ? rental.items.filter((i) => i.assetId && !i.releasedAt).map((i) => ({ assetId: i.assetId!, code: i.code ?? i.label })) : (draft?.units ?? [])),
    [rental, draft],
  );

  if (loadError) return <Notice notice={{ kind: 'danger', text: loadError }} />;
  if (!rental && !draft) return <PageSkeleton />;

  const customerName = rental?.customer.fullName ?? draft?.customerName ?? '';
  const depositText = rental ? depositLabel(rental) : (draft?.deposit ?? '');
  const next = draft?.next ?? null;
  const canRelease = !busy && !!progress?.complete && !progress.uploading;

  async function release() {
    setBusy(true);
    setNotice(null);
    const body = { releasedAt: new Date().toISOString() };
    const done = (offline: boolean) => {
      clearDraft(id);
      const flag = offline ? `released=offline&rental=${id}` : 'released=1';
      router.push(next ? `${next}${next.includes('?') ? '&' : '?'}${flag}` : `/rentals/${id}?${flag}`);
    };
    try {
      // รูปบางรูปรอส่งในเครื่อง = คำสั่งปล่อยต้องต่อคิวหลังรูป (ส่งตามลำดับ)
      if (progress?.queued) {
        await enqueue(`/v1/rentals/${id}/release`, body, 'ปล่อยรถ');
        return done(true);
      }
      await api.post<Rental>(`/v1/rentals/${id}/release`, body);
      done(false);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'queued_offline') return done(true);
      if (e instanceof ApiError && e.code === 'photos_missing') void photos.reload();
      // ไม่รู้ผล: การปล่อยรถส่งซ้ำได้ ระบบไม่นับค่าบริการซ้ำ · บอกให้กดอีกครั้ง ไม่ใช่ข้อความแดง
      if (isUncertainOutcome(e)) setNotice({ kind: 'warn', text: 'ไม่แน่ใจว่าปล่อยรถสำเร็จหรือยัง · กด “ปล่อยรถ” อีกครั้งได้ ระบบไม่นับซ้ำ' });
      else setNotice({ kind: 'danger', text: messageFor(e) });
      setBusy(false);
    }
  }

  const missingText = progress?.missing.map((m) => `${m.code} ${m.slots.map(slotName).join(', ')}`).join(' · ') ?? '';
  const missingCodes = new Set(progress?.missing.map((m) => m.code) ?? []);

  return (
    // มือถือ: กล้องเต็มจอ (mock ปล่อยรถ แบบ 1) · จอกว้าง: กล้องซ้าย สรุปขวา
    <div className={styles.screen}>
      <div className={styles.top}>
        <Link href={`/rentals/${id}`} className={styles.back} aria-label="กลับไปหน้าสัญญา">
          ←
        </Link>
        <span className={styles.topText}>
          <b>ปล่อยรถ · ถ่ายรูปรอบคัน</b>
          <small>{customerName}</small>
        </span>
        <HelpButton screen="release" className={styles.help} />
      </div>

      <div className={styles.cam}>
        {units.length === 0 ? (
          <div className="alert alert-ok">สัญญานี้ไม่มีรถรายคัน · กดปล่อยได้เลย</div>
        ) : (
          <ReleaseCamera rentalId={id} units={units} existing={photos.photos} onProgress={onProgress} full />
        )}
      </div>

      <aside className={styles.side}>
        <section className={`card ${styles.summary}`}>
          <div className="card-head">
            <h2>{customerName}</h2>
            {depositText && <span className="badge badge-info">{depositText}</span>}
          </div>
          <ul className={styles.unitList}>
            {units.map((u) => (
              <li key={u.assetId}>
                <b>{u.code}</b>
                {missingCodes.has(u.code) ? (
                  <span className="badge badge-warn">ขาด {progress?.missing.find((m) => m.code === u.code)?.slots.map(slotName).join(', ')}</span>
                ) : progress ? (
                  <span className="badge badge-ok">ครบ 5 มุม</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
        <Notice notice={notice} />
        {photos.error && typeof navigator !== 'undefined' && navigator.onLine && <Notice notice={{ kind: 'warn', text: photos.error }} />}

        <div className={styles.bar}>
          {units.length > 0 && progress && !progress.complete && <span className={styles.missing}>ยังขาด: {missingText}</span>}
          {progress?.queued && <span className="badge badge-warn" style={{ alignSelf: 'center' }}>มีรูปรอส่งในเครื่อง · จะส่งเองเมื่อเน็ตกลับมา</span>}
          <button type="button" className={`btn btn-primary btn-block ${styles.go}`} data-ready={(units.length === 0 || canRelease) || undefined} disabled={units.length > 0 ? !canRelease : busy} onClick={() => void release()}>
            {busy ? <Busy>กำลังบันทึก…</Busy> : progress?.uploading ? <Busy>กำลังส่งรูป…</Busy> : 'ปล่อยรถ'}
          </button>
        </div>
      </aside>
    </div>
  );
}

function slotName(slot: string) {
  return RELEASE_SLOTS.find((x) => x.slot === slot)?.label ?? slot;
}

function depositLabel(r: Rental): string {
  if (r.depositMethod === 'passport') return `พาสปอร์ต ช่อง ${r.drawerSlot ?? '-'}`;
  if (r.depositMethod === 'cash') return `มัดจำเงินสด ${((r.deposit ?? 0) / 100).toLocaleString('th-TH')} บาท`;
  return 'ไม่มีมัดจำ';
}
