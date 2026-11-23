'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRentalPhotos } from '@/components/photo-slots';
import { ReleaseCamera, type CameraProgress, type Unit } from '@/components/release-camera';
import { PageSkeleton } from '@/components/motion';
import { Notice, PageHeader } from '@/components/ui';
import { api, ApiError, isUncertainOutcome, type Rental } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import { enqueue } from '@/lib/offline';
import { clearDraft, readDraft, type ReleaseDraft } from '@/lib/release-draft';
import styles from './release.module.css';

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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 720, margin: '0 auto', width: '100%', paddingBottom: 96 }}>
      <PageHeader
        kicker={
          <Link href={`/rentals/${id}`} style={{ fontSize: 13 }}>
            ← สัญญา
          </Link>
        }
        title="ปล่อยรถ · ถ่ายรูปรอบคัน"
      />
      <section className="card">
        <div className="card-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <b style={{ flex: 1, minWidth: 0 }}>{customerName}</b>
          {units.map((u) => (
            <span key={u.assetId} className="badge badge-neutral">
              {u.code}
            </span>
          ))}
          {depositText && <span className="badge badge-info">{depositText}</span>}
        </div>
      </section>
      <Notice notice={notice} />
      {photos.error && typeof navigator !== 'undefined' && navigator.onLine && <Notice notice={{ kind: 'warn', text: photos.error }} />}

      {units.length === 0 ? (
        <div className="alert alert-ok">สัญญานี้ไม่มีรถรายคัน · กดปล่อยได้เลย</div>
      ) : (
        <ReleaseCamera rentalId={id} units={units} existing={photos.photos} onProgress={onProgress} />
      )}

      <div className={styles.bar}>
        {units.length > 0 && progress && !progress.complete && (
          <span className="muted" style={{ fontSize: 13, textAlign: 'center' }}>
            ยังขาด: {progress.missing.map((m) => `${m.code} ${m.slots.length} มุม`).join(' · ')}
          </span>
        )}
        {progress?.queued && <span className="badge badge-warn" style={{ alignSelf: 'center' }}>มีรูปรอส่งในเครื่อง · จะส่งเองเมื่อเน็ตกลับมา</span>}
        <button type="button" className="btn btn-primary btn-block" style={{ minHeight: 56, fontSize: 17 }} disabled={units.length > 0 ? !canRelease : busy} onClick={() => void release()}>
          {busy ? 'กำลังบันทึก…' : progress?.uploading ? 'กำลังส่งรูป…' : 'ปล่อยรถ'}
        </button>
      </div>
    </div>
  );
}

function depositLabel(r: Rental): string {
  if (r.depositMethod === 'passport') return `พาสปอร์ต ช่อง ${r.drawerSlot ?? '-'}`;
  if (r.depositMethod === 'cash') return `มัดจำเงินสด ${((r.deposit ?? 0) / 100).toLocaleString('th-TH')} บาท`;
  return 'ไม่มีมัดจำ';
}
