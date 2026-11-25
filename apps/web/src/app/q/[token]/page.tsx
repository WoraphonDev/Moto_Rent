'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AssetImage, visualKind } from '@/components/asset-visual';
import { Skeleton } from '@/components/motion';
import { PublicFrame } from '../../book/public-frame';
import { api, ApiError } from '@/lib/api';
import type { QrPublic } from '@/lib/api-assets';
import styles from './q.module.css';

import { channels, Q, type Lang } from './channels';

/**
 * ลิงก์ใน QR ที่ติดรถ (mock 10.01 / 10.02 / 10.05)
 * - เครื่องพนักงานที่เข้าระบบอยู่ → เปิด popup รถคันนั้นในหน้า "รถและของ"
 * - คนอื่น (ลูกค้า คนเจอรถ) → ชื่อร้าน + รุ่นและรหัสรถ + ช่องทางติดต่อ 5 ช่อง เรียงตามภาษาเครื่อง (ไม่มีข้อมูลลูกค้า · ช่วง 5)
 */
export default function QrPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [info, setInfo] = useState<QrPublic | null>(null);
  const [missing, setMissing] = useState(false);
  // ภาษาเครื่องที่สแกน: ไทย → ไทย · อื่นๆ → อังกฤษ (สลับได้)
  const [lang, setLang] = useState<Lang>('en');
  useEffect(() => {
    if (typeof navigator !== 'undefined' && /^th\b/i.test(navigator.language)) setLang('th');
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data } = await api.get<{ assetId: string }>(`/v1/assets/by-qr/${encodeURIComponent(token)}`);
        if (alive) router.replace(`/fleet?asset=${encodeURIComponent(data.assetId)}&scan=1`);
        return;
      } catch (e) {
        // ไม่ได้เข้าระบบ / ไม่ใช่รถของร้านที่เข้าอยู่ → หน้าสาธารณะ
        if (!(e instanceof ApiError) || ![401, 403, 404].includes(e.status)) {
          /* เน็ตหลุด ฯลฯ: ลองหน้าสาธารณะต่อ */
        }
      }
      try {
        const { data } = await api.get<QrPublic>(`/v1/public/q/${encodeURIComponent(token)}`);
        if (alive) setInfo(data);
      } catch {
        if (alive) setMissing(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [token, router]);

  if (missing) {
    return (
      <PublicFrame>
        <div className={styles.page}>
          <h1>QR code not found</h1>
          <p className="muted">This sticker is no longer valid. Please contact the rental shop directly.</p>
        </div>
      </PublicFrame>
    );
  }
  if (!info) {
    return (
      <PublicFrame>
        <div className={styles.page} aria-busy="true">
          <Skeleton h={34} w="60%" />
          <Skeleton h={220} />
          <Skeleton h={120} />
        </div>
      </PublicFrame>
    );
  }

  const t = Q[lang];
  const list = channels(info, lang);
  const kind = visualKind(info.typePublicName);
  const [first, ...rest] = list;
  return (
    <PublicFrame shopName={info.shopName}>
      <div className={`${styles.page} motion-list`} lang={lang}>
        <div className={styles.head}>
          <div>
            <h1>
              {/atv|quad/i.test(info.typePublicName) ? 'ATV' : info.typePublicName} <span className={styles.code}>{info.code}</span>
            </h1>
            <p className="muted">{t.belongs(info.shopName)}</p>
          </div>
          <span className={styles.langs} role="group" aria-label="Language · ภาษา">
            {(['en', 'th'] as const).map((l) => (
              <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>
                {l === 'en' ? 'EN' : 'ไทย'}
              </button>
            ))}
          </span>
        </div>
        <AssetImage src={info.coverUrl ? `/api${info.coverUrl}` : null} kind={kind} alt={`${info.typePublicName} ${info.code}`} ratio={16 / 10} />
        <section className={styles.card}>
          <b>{t.renting}</b>
          <p className="muted">{t.problem}</p>
          {first ? (
            <>
              <a className={`btn btn-primary ${styles.big}`} href={first.href} target="_blank" rel="noreferrer">
                {first.label}
              </a>
              <div className={styles.more}>
                {rest.map((c) => (
                  <a key={c.key} className="btn" href={c.href} target="_blank" rel="noreferrer">
                    {c.label}
                  </a>
                ))}
              </div>
              {list.some((c) => c.key === 'line' && !c.prefilled) && <p className="muted" style={{ fontSize: 13 }}>{t.typeCode(info.code)}</p>}
              {list.some((c) => c.key === 'ig') && <p className="muted" style={{ fontSize: 13 }}>{t.typeCodeIg(info.code)}</p>}
            </>
          ) : (
            <p className="muted">{t.noContact}</p>
          )}
        </section>
        <section className={styles.card}>
          <b>{t.wantRent}</b>
          {info.bookingEnabled ? (
            <Link className="btn" href={`/book/${encodeURIComponent(info.shopSlug)}`}>
              {t.book}
            </Link>
          ) : (
            <p className="muted">{list.length ? t.visit : t.visitOnly}</p>
          )}
        </section>
        <Link href={`/login?next=${encodeURIComponent(`/q/${token}`)}`} className={styles.staff}>
          {t.staff}
        </Link>
      </div>
    </PublicFrame>
  );
}
