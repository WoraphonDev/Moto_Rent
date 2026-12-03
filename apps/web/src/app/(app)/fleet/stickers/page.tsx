'use client';

import Link from 'next/link';
import QRCode from 'qrcode';
import { useSearchParams } from 'next/navigation';
import { flushSync } from 'react-dom';
import { Suspense, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Modal, PageSkeleton, Segmented } from '@/components/motion';
import { QrScanner } from '@/components/qr-scanner';
import { SetupProgress, useSetupProgress } from '@/components/setup-progress';
import { useMe } from '@/components/shell';
import { LoadFailed, Notice, PageHeader, useLoad } from '@/components/ui';
import { useScanResolver } from '@/components/use-scan';
import { api, type Asset, type AssetType } from '@/lib/api';
import { qrLink } from '@/lib/api-assets';
import { messageFor } from '@/lib/messages';
import styles from './stickers.module.css';

type Size = 'm' | 's';
type View = 'new' | 'all';

/** ดวงต่อแผ่น A4 (พื้นที่พิมพ์ 190 × 277 มม. · ระยะห่าง 4 มม. · กลาง 30 มม. = 3 × 8 · เล็ก 22 มม. = 4 × 10) */
const PER_SHEET: Record<Size, number> = { m: 24, s: 40 };

/** พิมพ์เฉพาะแผ่นสติกเกอร์ (CSS module ห้าม selector ระดับ body จึงใส่เป็น style ของหน้านี้)
 * มือถือซ่อนตัวอย่างแผ่นบนจอ (ดูผ่าน "ดูแผ่นก่อนพิมพ์") แต่ตอนพิมพ์ต้องแสดงเสมอ */
const PRINT_CSS = `
@page { size: A4; margin: 10mm; }
@media print {
  body * { visibility: hidden; }
  [data-print-wrap] { display: block !important; }
  [data-sheet], [data-sheet] * { visibility: visible; animation: none !important; }
  [data-sheet] { position: absolute; left: 0; top: 0; width: 190mm; background: #fff !important; padding: 0 !important; border: 0 !important;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

export default function StickersWrap() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StickersPage />
    </Suspense>
  );
}

/**
 * สติกเกอร์ QR ติดรถ (mock 10.W1 · ปรับตาม mock ญ–ฏ อนุมัติ 3 ธ.ค. 2569)
 * - เลือกคันด้วยปุ่มรหัส แยกตามประเภท · เปิดมาเลือกคันที่ยังไม่พิมพ์ให้ · บอกจำนวนแผ่น A4
 * - มือถือ: ดูแผ่นก่อนพิมพ์เป็นแผ่นเลื่อนขึ้น + วิธีพิมพ์จากมือถือ · ปุ่มพิมพ์ติดล่างจอ
 * - พิมพ์แล้ว: จุดติด · สแกนทดสอบด้วยกล้องในแอป · ความคืบหน้าตั้งร้าน
 */
function StickersPage() {
  const { me } = useMe();
  const params = useSearchParams();
  const assets = useLoad(() => api.get<Asset[]>('/v1/assets').then((r) => r.data));
  const types = useLoad(() => api.get<AssetType[]>('/v1/asset-types').then((r) => r.data));
  const only = params.get('ids')?.split(',').filter(Boolean) ?? null;
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [view, setView] = useState<View>('new');
  const [size, setSize] = useState<Size>('m');
  const [svgs, setSvgs] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState(false);
  const [printed, setPrinted] = useState<number | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  const [saveState, setSaveState] = useState<'pending' | 'ok' | 'failed'>('pending');
  // คันของการพิมพ์ครั้งล่าสุด ("พิมพ์ใหม่" ใช้ชุดเดิม แม้เอาออกจากที่เลือกแล้ว)
  const [lastIds, setLastIds] = useState<string[]>([]);
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'warn' | 'danger';
    text: string;
  } | null>(() => {
    // มาจาก "เพิ่มหลายคัน" (?added=N&skipped=M)
    const added = Number(params.get('added'));
    const skipped = Number(params.get('skipped'));
    if (!added) return null;
    return {
      kind: skipped ? 'warn' : 'ok',
      text: `เพิ่มรถแล้ว ${added} คัน${skipped ? ` · ข้าม ${skipped} คัน (ทะเบียนซ้ำหรือยาวเกิน)` : ''} · พิมพ์สติกเกอร์แล้วติดรถได้เลย`,
    };
  });

  const list = useMemo(() => (assets.data ?? []).filter((a) => a.qrToken), [assets.data]);
  const unprinted = useMemo(() => list.filter((a) => !a.qrPrintedAt), [list]);
  const unitTypes = (types.data ?? []).filter((t) => t.tracking === 'unit');
  useEffect(() => {
    if (!assets.data || picked) return;
    // เลือกให้ก่อน: ที่ส่งมา (?ids) → ที่ยังไม่เคยพิมพ์ → ทุกคัน
    const first = only ? list.filter((a) => only.includes(a.id)) : unprinted.length ? unprinted : list;
    setPicked(new Set(first.map((a) => a.id)));
    // แสดง "ยังไม่พิมพ์" เมื่อคันที่เลือกให้อยู่ในนั้นทั้งหมด ไม่งั้นแสดงทั้งหมด
    setView(unprinted.length && unprinted.length < list.length && first.every((a) => !a.qrPrintedAt) ? 'new' : 'all');
  }, [assets.data, list, unprinted, only, picked]);

  // พิมพ์ครบทุกคันที่ยังไม่พิมพ์แล้ว → แท็บ "ยังไม่พิมพ์" ว่าง (ปุ่มสลับหาย) → กลับไปแสดงทั้งหมด
  useEffect(() => {
    if (view === 'new' && assets.data && unprinted.length === 0) setView('all');
  }, [view, assets.data, unprinted.length]);

  useEffect(() => {
    let alive = true;
    const origin = window.location.origin;
    void Promise.all(
      list.map(
        async (a) =>
          [
            a.id,
            await QRCode.toString(qrLink(origin, a.qrToken!), {
              type: 'svg',
              margin: 0,
              errorCorrectionLevel: 'M',
              color: { dark: '#1a1a1a', light: '#ffffff' },
            }),
          ] as const,
      ),
    ).then((pairs) => alive && setSvgs(Object.fromEntries(pairs)));
    return () => {
      alive = false;
    };
  }, [list]);

  if (me.role !== 'owner' && me.role !== 'manager') return <Notice notice={{ kind: 'danger', text: 'เฉพาะเจ้าของร้านและผู้จัดการ' }} />;
  // โหลดล้ม → บอก + ลองใหม่ (เดิม skeleton ค้างตลอด · FIX-SET-05)
  if (assets.error || types.error) {
    return (
      <LoadFailed
        what={assets.error ? 'รายการรถ' : 'ประเภทของให้เช่า'}
        error={(assets.error ?? types.error)!}
        onRetry={() => {
          void assets.reload();
          void types.reload();
        }}
      />
    );
  }
  if (!assets.data || !types.data || !picked) return <PageSkeleton />;

  const chosen = list.filter((a) => picked.has(a.id));
  const sheets = Math.max(1, Math.ceil(chosen.length / PER_SHEET[size]));
  const ready = chosen.length > 0 && Object.keys(svgs).length > 0;
  const printLabel = chosen.length ? `พิมพ์ ${chosen.length} ดวง · ${sheets} แผ่น A4` : 'เลือกคันก่อนพิมพ์';
  const shown = view === 'new' ? unprinted : list;
  // ประเภทที่ไม่อยู่ในรายการประเภท (ข้อมูลเก่า) รวมไว้ท้าย
  const groups = [
    ...unitTypes.map((t) => ({ id: t.id, name: t.name, items: shown.filter((a) => a.assetTypeId === t.id) })),
    { id: '_', name: 'อื่น ๆ', items: shown.filter((a) => !unitTypes.some((t) => t.id === a.assetTypeId)) },
  ].filter((g) => g.items.length);

  // จดว่าสั่งพิมพ์แล้ว (ติ๊กขั้นเตรียมร้าน) พร้อม token ที่อยู่บนแผ่น · เปิดหน้าพิมพ์ทันทีในคลิกเดียวกัน (Safari)
  // จดไม่สำเร็จก็ยังพิมพ์ได้ · โหลดรายการใหม่หลังปิดหน้าพิมพ์ (ไม่วาด QR ใหม่ระหว่างพิมพ์)
  function print(ids: string[] = chosen.map((a) => a.id)) {
    const target = list.filter((a) => ids.includes(a.id));
    if (!target.length || Object.keys(svgs).length === 0) return;
    // พิมพ์ใหม่จากหน้าหลังพิมพ์: แผ่นต้องเป็นชุดเดิม
    // flushSync: แผ่นต้องเปลี่ยนก่อน window.print() (เปิดหน้าพิมพ์ทันที ไม่รอวาดรอบถัดไป)
    if (target.length !== chosen.length || target.some((a) => !picked!.has(a.id))) flushSync(() => setPicked(new Set(ids)));
    const items = target.map((a) => ({ id: a.id, qrToken: a.qrToken! }));
    setSaveState('pending');
    const saved = api.post('/v1/assets/qr-printed', { items }).then(
      () => true,
      (e: unknown) => {
        setNotice({
          kind: 'warn',
          text: `พิมพ์ได้ตามปกติ แต่ระบบยังไม่ได้จดว่าพิมพ์แล้ว (${messageFor(e)})`,
        });
        return false;
      },
    );
    setPreview(false);
    window.print();
    setLastIds(ids);
    setPrinted(target.length);
    void saved.then((ok) => {
      setSaveState(ok ? 'ok' : 'failed');
      if (!ok) return;
      void assets.reload();
      setSavedTick((t) => t + 1);
      // คันที่พิมพ์แล้วออกจากที่เลือก (พิมพ์รอบต่อไปไม่ซ้ำโดยไม่ตั้งใจ)
      setPicked((p) => new Set([...(p ?? [])].filter((id) => !ids.includes(id))));
    });
  }
  const setMany = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    setPicked(next);
  };

  const sheet = (props: { 'data-sheet'?: true }, items: Asset[] = chosen) => (
    <div className={styles.sheet} data-size={size} {...props}>
      {items.map((a, i) => (
        <div key={a.id} className={styles.sticker} style={{ '--i': Math.min(i, 12) } as CSSProperties}>
          <span className={styles.qr} dangerouslySetInnerHTML={{ __html: svgs[a.id] ?? '' }} role="img" aria-label={`QR ของ ${a.code}`} />
          <span className={styles.text}>
            <span className={styles.shop}>{me.org.name}</span>
            <b className={styles.code}>{a.code}</b>
            <span className={styles.hint}>Scan for help · WhatsApp</span>
          </span>
        </div>
      ))}
      {chosen.length === 0 && <p className="muted">ยังไม่ได้เลือกรถ</p>}
    </div>
  );

  return (
    <>
      <style>{PRINT_CSS}</style>
      <PageHeader
        kicker={
          <Link href="/fleet" style={{ fontSize: 13 }}>
            ← รถและของ
          </Link>
        }
        title="สติกเกอร์ QR ติดรถ"
        actions={
          <button type="button" className={`btn btn-primary ${styles.headPrint}`} disabled={!ready} onClick={() => print()}>
            {printLabel}
          </button>
        }
      />
      <Notice notice={notice} />
      <div className={styles.layout}>
        <section className={`card ${styles.sheetCard}`} data-print-wrap>
          <div className="card-head">
            <h2>ตัวอย่างแผ่น A4</h2>
            <span className="muted" style={{ fontSize: 12 }}>
              ขนาดจริง {size === 'm' ? 'กลาง 6 × 3' : 'เล็ก 4.5 × 2.2'} ซม. · ตัดตามเส้นประ · พิมพ์บนสติกเกอร์กันน้ำ
            </span>
          </div>
          <div className={`card-body ${styles.sheetWrap}`}>{sheet({ 'data-sheet': true })}</div>
        </section>

        <aside className={styles.side}>
          <section className="card">
            <div className="card-head">
              <h2>เลือกที่จะพิมพ์</h2>
              <span className="muted" style={{ fontSize: 12.5 }}>
                เลือก {chosen.length} คัน
              </span>
            </div>
            <div className={`card-body ${styles.pickBody}`}>
              {((unprinted.length > 0 && unprinted.length < list.length) || view === 'new') && (
                <Segmented<View>
                  label="แสดง"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: 'new', label: 'ยังไม่พิมพ์', count: unprinted.length },
                    { value: 'all', label: 'ทั้งหมด', count: list.length },
                  ]}
                />
              )}
              {groups.map((g) => {
                const ids = g.items.map((a) => a.id);
                const all = ids.every((id) => picked.has(id));
                return (
                  <div key={g.id} className={styles.group} role="group" aria-label={g.name}>
                    <div className={styles.groupHead}>
                      <b>
                        {g.name} <span className="muted">· {g.items.length} คัน</span>
                      </b>
                      <button type="button" className={styles.link} onClick={() => setMany(ids, !all)}>
                        {all ? 'ยกเลิกทั้งหมด' : 'เลือกทั้งหมด'}
                      </button>
                    </div>
                    <div className={styles.codes}>
                      {g.items.map((a) => {
                        const on = picked.has(a.id);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            className={styles.codeBtn}
                            aria-pressed={on}
                            aria-label={`${a.code}${a.qrPrintedAt ? '' : ' · ยังไม่พิมพ์'}`}
                            onClick={() => setMany([a.id], !on)}
                          >
                            {on && <span aria-hidden="true">✓ </span>}
                            {a.code}
                            {view === 'all' && !a.qrPrintedAt && unprinted.length < list.length && <i className={styles.newDot} aria-hidden="true" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {groups.length === 0 && <p className="muted">ยังไม่มีรถที่ต้องพิมพ์ · ทุกคันพิมพ์แล้ว</p>}
              <div className="field">
                <span>ขนาดสติกเกอร์</span>
                <Segmented<Size>
                  label="ขนาดสติกเกอร์"
                  value={size}
                  onChange={setSize}
                  options={[
                    { value: 'm', label: 'กลาง 6 × 3 ซม.' },
                    { value: 's', label: 'เล็ก 4.5 × 2.2 ซม.' },
                  ]}
                />
                <small className="muted" style={{ fontWeight: 400 }}>
                  {size === 'm' ? 'กลาง' : 'เล็ก'}ได้ราว {PER_SHEET[size]} ดวงต่อแผ่น
                  {chosen.length > 0 && (
                    <>
                      {' · '}
                      <b className={styles.strong}>
                        {chosen.length} ดวง = {sheets} แผ่น A4
                      </b>
                    </>
                  )}
                </small>
              </div>
            </div>
          </section>

          <button type="button" className={styles.previewBtn} onClick={() => setPreview(true)} disabled={!chosen.length}>
            <span className={styles.previewIcon} aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <rect x="4" y="3" width="16" height="18" rx="2" />
                <path d="M8 8h3v3H8zM13 8h3M13 11h3M8 15h8" />
              </svg>
            </span>
            <span className={styles.previewText}>
              <b>ดูแผ่นก่อนพิมพ์</b>
              <small className="muted">แผ่น A4 ย่อ เต็มจอ</small>
            </span>
            <span aria-hidden="true">›</span>
          </button>

          <section className="card">
            <div className="card-head">
              <h2>สติกเกอร์หาย / ถูกแกะ</h2>
            </div>
            <div className="card-body">
              <p className="muted" style={{ fontSize: 13 }}>
                เปิดรถคันนั้น › แก้ไข › “ออก QR ใหม่” · QR เดิมใช้ไม่ได้ทันที (กันคนเอาสติกเกอร์เก่าไปแปะคันอื่น) แล้วพิมพ์ใหม่จากหน้านี้
              </p>
            </div>
          </section>
        </aside>
      </div>

      <div className={styles.foot}>
        <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => print()}>
          {printLabel}
        </button>
      </div>

      <Modal open={preview} onClose={() => setPreview(false)} title={`แผ่นก่อนพิมพ์ · ${chosen.length} ดวง · ${sheets} แผ่น`} labelledBy="sticker-preview-title" width={560}>
        <div className={`dialog-body ${styles.previewBody}`}>
          {/* หนึ่งรูปต่อหนึ่งแผ่น A4 */}
          {Array.from({ length: sheets }, (_, k) => (
            <div key={k} className={styles.thumb}>
              {sheets > 1 && <span className={styles.thumbNo}>แผ่น {k + 1}</span>}
              {sheet({}, chosen.slice(k * PER_SHEET[size], (k + 1) * PER_SHEET[size]))}
            </div>
          ))}
          <span className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
            ขนาดจริง {size === 'm' ? 'กลาง 6 × 3' : 'เล็ก 4.5 × 2.2'} ซม. · ตัดตามเส้นประ
          </span>
          <PrintTip />
          <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => print()} style={{ minHeight: 48 }}>
            พิมพ์ {chosen.length} ดวง
          </button>
        </div>
      </Modal>

      <AfterPrint count={printed} saved={savedTick} saveState={saveState} assets={assets.data} onClose={() => setPrinted(null)} onReprint={() => print(lastIds)} />
    </>
  );
}

function PrintTip() {
  return (
    <div className={styles.tip}>
      <b>พิมพ์จากมือถือ</b>
      <span>
        มีเครื่องพิมพ์ Wi-Fi: กด พิมพ์ แล้วเลือกเครื่อง · ไม่มี: เลือก <b>บันทึกเป็น PDF</b> แล้วส่ง LINE ให้ร้านถ่ายเอกสารพิมพ์บนสติกเกอร์กันน้ำ
      </span>
    </div>
  );
}

/** หลังกดพิมพ์ (mock ฏ): จุดติด · สแกนทดสอบ · ความคืบหน้าตั้งร้าน */
function AfterPrint({
  count,
  saved,
  saveState,
  assets,
  onClose,
  onReprint,
}: {
  count: number | null;
  saved: number;
  saveState: 'pending' | 'ok' | 'failed';
  assets: Asset[];
  onClose: () => void;
  onReprint: () => void;
}) {
  // โหลดหลังระบบจดว่าพิมพ์แล้ว (ขั้นสติกเกอร์จะติ๊ก)
  const progress = useSetupProgress(saved, saved > 0);
  const resolve = useScanResolver(assets);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<{ asset: Asset } | { error: string } | null>(null);
  const next = progress?.next && progress.next.key !== 'stickers' ? progress.next : undefined;
  return (
    <>
      {/* ตัวสแกนเต็มจอทับ popup นี้ (ไม่ปิด popup → โฟกัสไม่กลับไปปุ่มพิมพ์ข้างหลัง · Enter ไม่สั่งพิมพ์ซ้ำ) */}
      <Modal open={count !== null} onClose={() => !scanning && onClose()} title={`พิมพ์แล้ว ${count ?? 0} ดวง · ติดรถได้เลย`} labelledBy="sticker-after-title" width={520}>
        <div className={`dialog-body ${styles.after}`}>
          {saveState === 'failed' ? (
            <div className="alert alert-warn" role="alert">
              พิมพ์ได้ตามปกติ แต่ระบบยังไม่ได้จดว่าพิมพ์แล้ว · คันเหล่านี้ยังขึ้นว่า “ยังไม่พิมพ์” จนกว่าจะพิมพ์ใหม่สำเร็จ
            </div>
          ) : (
            <span className="muted" style={{ fontSize: 13 }}>
              {saveState === 'ok' ? 'ระบบจดแล้วว่าพิมพ์' : 'กำลังจดว่าพิมพ์แล้ว…'} · ติดให้ตรงรหัสบนรถ
            </span>
          )}
          <div className={styles.spots}>
            <Spot x={34} title="ใต้เบาะ" text="ไม่โดนแดดฝน ลูกค้าเปิดเบาะก็เห็น" />
            <Spot x={52} y={22} w={10} title="บังโคลนหลัง" text="สแกนง่ายตอนรับคืน" />
          </div>

          <section className={styles.scan} aria-labelledby="sticker-scan-title">
            <b id="sticker-scan-title">สแกนทดสอบ 1 ดวง</b>
            <span className="muted">ติดเสร็จแล้วสแกนด้วยกล้องในแอป ดูว่ารหัสตรงกับรถจริง</span>
            {result && (
              <div key={'asset' in result ? result.asset.id : result.error} className={styles.result} data-ok={'asset' in result || undefined} role="status">
                <span className={styles.resultIcon} aria-hidden="true">
                  {'asset' in result ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12l5 5 9-10" />
                    </svg>
                  ) : (
                    '!'
                  )}
                </span>
                {'asset' in result ? (
                  <span>
                    <b>{result.asset.code} ตรงกับรถ</b>
                    <small>
                      {result.asset.typeName}
                      {result.asset.plate ? ` · ทะเบียน ${result.asset.plate}` : ''}
                    </small>
                  </span>
                ) : (
                  <span>
                    <b>สแกนไม่ผ่าน</b>
                    <small>{result.error}</small>
                  </span>
                )}
              </div>
            )}
            <button type="button" className="btn" onClick={() => setScanning(true)}>
              ⌗ {result ? 'สแกนอีกดวง' : 'สแกนทดสอบ'}
            </button>
          </section>

          {progress && <SetupProgress data={progress} />}
          <span className="muted" style={{ fontSize: 12 }}>
            สติกเกอร์หาย/ถูกแกะ: เปิดรถคันนั้น › ออก QR ใหม่ แล้วพิมพ์ดวงเดียวจากหน้านี้
          </span>
          <div className={styles.afterFoot}>
            {next?.href ? (
              <Link className="btn btn-primary" href={next.href}>
                ไปขั้นต่อไป: {next.title}
              </Link>
            ) : (
              <button type="button" className="btn btn-primary" onClick={onClose}>
                เสร็จ
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={onReprint}>
              พิมพ์ใหม่ (กระดาษติด/พิมพ์ไม่ออก)
            </button>
          </div>
        </div>
      </Modal>
      <QrScanner
        open={scanning}
        onClose={() => setScanning(false)}
        onResult={async (text) => {
          setResult(await resolve(text));
          setScanning(false);
        }}
      />
    </>
  );
}

function Spot({ x, y = 12, w = 14, title, text }: { x: number; y?: number; w?: number; title: string; text: ReactNode }) {
  return (
    <div className={styles.spot}>
      <svg width="72" height="44" viewBox="0 0 72 44" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M6 30h20l8-12h18l10 12" />
        <circle cx="14" cy="34" r="7" />
        <circle cx="58" cy="34" r="7" />
        <rect x={x} y={y} width={w} height="6" rx="1" className={styles.spotMark} />
      </svg>
      <b>{title}</b>
      <small className="muted">{text}</small>
    </div>
  );
}
