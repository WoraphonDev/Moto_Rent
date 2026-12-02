'use client';

/**
 * ADR 0004 ขั้น 2 · ข้อมูลหลักรุ่นรถ (mock "MasterData" จอกลาง · เจ้าของอนุมัติ 2 ธ.ค. 2569) · ผู้ดูแล/ซัพพอร์ต
 * - แท็บรุ่นรถ: ค้น · เพิ่มรุ่น · เปลี่ยนชื่อ (ชื่อบนรถทุกร้านเปลี่ยนตาม) · ปิดใช้ (ลบไม่ได้ เพราะรถของร้านอ้างอิงอยู่)
 * - แท็บคำขอจากร้าน: เพิ่มเป็นรุ่นใหม่ / จับคู่กับรุ่นที่มี / ไม่เพิ่ม · รถของร้านที่ผูกคำขอเปลี่ยนเอง
 */
import { useMemo, useState, type FormEvent } from 'react';
import { useOpsLoad } from '@/components/ops-me';
import { OpsEmpty, OpsHead } from '@/components/ops-ui';
import { LoadFailed } from '@/components/ui';
import { api } from '@/lib/api';
import { opsMessage, thaiDateTime } from '@/lib/api-ops';
import { onlyDigits } from '@rental/core';
import styles from '../../ops.module.css';

type Category = 'scooter' | 'moped' | 'big_scooter' | 'motorcycle' | 'atv' | 'electric';
const CATEGORY_LABEL: Record<Category, string> = {
  scooter: 'สกู๊ตเตอร์',
  moped: 'ครอบครัว',
  big_scooter: 'บิ๊กสกู๊ตเตอร์',
  motorcycle: 'มอเตอร์ไซค์',
  atv: 'ATV',
  electric: 'ไฟฟ้า',
};
const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];

interface Brand {
  id: string;
  name: string;
  active: boolean;
}
interface Model {
  id: string;
  brandId: string;
  name: string;
  category: Category;
  ccClass: number | null;
  discontinued: boolean;
  active: boolean;
  sourceUrl: string | null;
  shops: number;
  assets: number;
}
interface Req {
  id: string;
  shop: string;
  brandId: string | null;
  /** null = ไม่รู้แบรนด์ (ระบบย้ายจากรุ่นที่ร้านพิมพ์ไว้ก่อนมีรายการ) */
  brand: string | null;
  modelName: string;
  note: string | null;
  status: 'pending' | 'approved' | 'matched' | 'rejected';
  requestedBy: string;
  assets: number;
  createdAt: string;
}

export default function OpsMasterPage() {
  const [tab, setTab] = useState<'models' | 'requests'>('requests');
  const data = useOpsLoad(() => api.get<{ brands: Brand[]; models: Model[] }>('/v1/ops/master/models').then((r) => r.data), []);
  const reqs = useOpsLoad(() => api.get<{ rows: Req[] }>('/v1/ops/master/requests?status=pending').then((r) => r.data.rows), []);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const reloadAll = async (text: string) => {
    setNotice({ ok: true, text });
    await Promise.all([data.reload(), reqs.reload()]);
  };
  return (
    <>
      <OpsHead title="ข้อมูลหลัก" sub="แบรนด์และรุ่นรถที่ทุกร้านเลือกใช้ · คำขอเพิ่มรุ่นจากร้าน · ทุกการแก้ลงประวัติการกระทำ" />
      {notice && (
        <div className={`alert ${notice.ok ? 'alert-ok' : 'alert-danger'}`} role="status" style={{ marginBottom: 12 }}>
          {notice.text}
        </div>
      )}
      <div className="card">
        <div className={styles.filters}>
          <div className={styles.chips} role="group" aria-label="ชนิดข้อมูล">
            <button type="button" className={styles.chip} aria-pressed={tab === 'requests'} onClick={() => setTab('requests')}>
              คำขอจากร้าน {reqs.data ? `· ${reqs.data.length}` : ''}
            </button>
            <button type="button" className={styles.chip} aria-pressed={tab === 'models'} onClick={() => setTab('models')}>
              รุ่นรถ {data.data ? `· ${data.data.models.length}` : ''}
            </button>
          </div>
        </div>
        {(data.error || reqs.error) && (
          <div style={{ padding: 14 }}>
            <LoadFailed what="ข้อมูลหลัก" error={(data.error ?? reqs.error)!} onRetry={() => void Promise.all([data.reload(), reqs.reload()])} />
          </div>
        )}
        {(!data.data || !reqs.data) && !data.error && !reqs.error && <div className="skeleton" style={{ height: 160, margin: 14 }} />}
        {data.data && reqs.data && tab === 'requests' && (
          <Requests rows={reqs.data} brands={data.data.brands} models={data.data.models} onDone={reloadAll} onError={(text) => setNotice({ ok: false, text })} />
        )}
        {data.data && tab === 'models' && <Models brands={data.data.brands} models={data.data.models} onDone={reloadAll} onError={(text) => setNotice({ ok: false, text })} />}
      </div>
    </>
  );
}

function Requests({ rows, brands, models, onDone, onError }: { rows: Req[]; brands: Brand[]; models: Model[]; onDone: (t: string) => Promise<void>; onError: (t: string) => void }) {
  if (!rows.length) return <OpsEmpty title="ไม่มีคำขอค้าง" sub="ร้านขอเพิ่มรุ่นจากหน้า รถและของ › เพิ่มรถ · คำขอจะมาที่นี่" />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
      {rows.map((r) => (
        <RequestCard key={r.id} r={r} brands={brands} models={models} onDone={onDone} onError={onError} />
      ))}
    </div>
  );
}

function RequestCard({ r, brands, models, onDone, onError }: { r: Req; brands: Brand[]; models: Model[]; onDone: (t: string) => Promise<void>; onError: (t: string) => void }) {
  const [mode, setMode] = useState<'' | 'approve' | 'match'>('');
  const [name, setName] = useState(r.modelName);
  const [cat, setCat] = useState<Category>('scooter');
  const [cc, setCc] = useState('');
  // แบรนด์ในรายการที่ตรงกับคำขอ (เลือกจากรายการ หรือพิมพ์ชื่อที่มีอยู่แล้ว)
  const ownBrand = r.brandId && brands.some((b) => b.id === r.brandId && b.active) ? r.brandId : null;
  const listedBrand = ownBrand ?? brands.find((b) => b.active && r.brand && b.name.toLowerCase() === r.brand.toLowerCase())?.id ?? '';
  // แบรนด์ที่ร้านพิมพ์ใหม่ (ไม่ตรงกับแบรนด์ใดเลย รวมที่ปิดใช้) = ทีมงานกดสร้างให้ได้
  const newBrand = !r.brandId && !!r.brand && !brands.some((b) => b.name.toLowerCase() === r.brand!.toLowerCase());
  /** '' = สร้างแบรนด์ใหม่ตามที่ร้านพิมพ์ (มีเฉพาะคำขอแบรนด์ใหม่) */
  const [brandId, setBrandId] = useState(listedBrand);
  // จับคู่ได้ทุกรุ่น (ร้านอาจเลือกแบรนด์ผิด) · แบรนด์ของคำขอขึ้นก่อน
  const matchGroups = useMemo(() => {
    const active = brands.filter((b) => b.active).sort((x, y) => Number(y.id === listedBrand) - Number(x.id === listedBrand));
    return active.map((b) => ({ brand: b, models: models.filter((m) => m.active && m.brandId === b.id) })).filter((g) => g.models.length);
  }, [brands, models, listedBrand]);
  const [matchId, setMatchId] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(body: Record<string, unknown>, text: string) {
    setBusy(true);
    try {
      await api.post(`/v1/ops/master/requests/${r.id}`, body);
      await onDone(text);
    } catch (e) {
      onError(opsMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, boxShadow: 'none', background: 'var(--field)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <b style={{ flex: 1, minWidth: 0 }}>
          {r.brand ?? 'ไม่ทราบแบรนด์'} · {r.modelName}
        </b>
        {newBrand && <span className="badge badge-info">แบรนด์ใหม่</span>}
        {!r.brand && <span className="badge badge-neutral">จากข้อมูลเดิมของร้าน</span>}
        <span className="badge badge-warn">รอตรวจ</span>
      </div>
      <span className="muted" style={{ fontSize: 13 }}>
        ขอโดย {r.shop} ({r.requestedBy}) · {thaiDateTime(r.createdAt)} · รถ {r.assets} คันใช้ชื่อนี้อยู่
        {r.note && <> · “{r.note}”</>}
      </span>
      {mode === '' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setMode('approve')}>
            เพิ่มเป็นรุ่นใหม่
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setMode('match')}>
            จับคู่กับรุ่นที่มี
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void send({ action: 'reject' }, `ไม่เพิ่ม ${r.modelName} · ร้านจะเห็นให้เลือกรุ่นใหม่เอง`)}>
            ไม่เพิ่ม
          </button>
        </div>
      )}
      {mode === 'approve' && (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void send(
              { action: 'approve', name: name.trim(), category: cat, ccClass: cc ? Number(cc) : null, ...(brandId ? { brandId } : {}) },
              `เพิ่มรุ่น ${name.trim()} แล้ว · รถ ${r.assets} คันของร้านชี้รุ่นนี้แล้ว`,
            );
          }}
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end' }}
        >
          <label className="field">
            แบรนด์
            <select className="input" required={!newBrand} value={brandId} onChange={(e) => setBrandId(e.target.value)}>
              {newBrand ? <option value="">แบรนด์ใหม่: {r.brand} (สร้างให้)</option> : <option value="">เลือกแบรนด์</option>}
              {brands
                .filter((b) => b.active)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            ชื่อรุ่นในรายการ
            <input className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            ประเภท
            <select className="input" value={cat} onChange={(e) => setCat(e.target.value as Category)}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            รุ่นซีซี
            <input className="input" inputMode="numeric" maxLength={4} placeholder="เช่น 125" value={cc} onChange={(e) => setCc(onlyDigits(e.target.value))} />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary btn-sm" disabled={busy || !name.trim() || (!brandId && !newBrand)}>
              เพิ่มเข้าข้อมูลหลัก
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('')}>
              ยกเลิก
            </button>
          </div>
        </form>
      )}
      {mode === 'match' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end' }}>
          <label className="field" style={{ flex: '1 1 220px' }}>
            รุ่นที่มีอยู่
            <select className="input" value={matchId} onChange={(e) => setMatchId(e.target.value)}>
              <option value="">เลือกรุ่น</option>
              {matchGroups.map((g) => (
                <optgroup key={g.brand.id} label={g.brand.name}>
                  {g.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.ccClass ? ` · ${m.ccClass} cc` : ''}
                      {m.discontinued ? ' · เลิกขาย' : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || !matchId}
            onClick={() => void send({ action: 'match', modelId: matchId }, `จับคู่ ${r.modelName} กับรุ่นที่มีแล้ว`)}
          >
            จับคู่
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('')}>
            ยกเลิก
          </button>
        </div>
      )}
    </div>
  );
}

function Models({ brands, models, onDone, onError }: { brands: Brand[]; models: Model[]; onDone: (t: string) => Promise<void>; onError: (t: string) => void }) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const brandName = useMemo(() => new Map(brands.map((b) => [b.id, b.name])), [brands]);
  const term = q.trim().toLowerCase();
  // เรียงตามลำดับแบรนด์ (เหมือนที่ร้านเห็น) แล้วรุ่นที่ยังขายก่อน · ชื่อรุ่น
  const brandOrder = useMemo(() => new Map(brands.map((b, i) => [b.id, i])), [brands]);
  const rows = models
    .filter((m) => !term || `${brandName.get(m.brandId) ?? ''} ${m.name}`.toLowerCase().includes(term))
    .sort((x, y) => (brandOrder.get(x.brandId) ?? 999) - (brandOrder.get(y.brandId) ?? 999) || Number(x.discontinued) - Number(y.discontinued) || x.name.localeCompare(y.name));
  async function patch(m: Model, body: Record<string, unknown>, text: string) {
    try {
      await api.patch(`/v1/ops/master/models/${m.id}`, body);
      await onDone(text);
    } catch (e) {
      onError(opsMessage(e));
    }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input className="input" type="search" aria-label="ค้นรุ่น" placeholder="ค้นแบรนด์หรือรุ่น" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 240px' }} />
        <button type="button" className="btn btn-primary" onClick={() => setAdding((v) => !v)}>
          + เพิ่มรุ่น
        </button>
      </div>
      {adding && <AddModel brands={brands} onDone={async (t) => { setAdding(false); await onDone(t); }} onError={onError} />}
      <div className="scroll-x">
        <table className="table table-stack">
          <thead>
            <tr>
              <th>แบรนด์</th>
              <th>รุ่น</th>
              <th>ประเภท</th>
              <th>ซีซี</th>
              <th>รถที่ใช้</th>
              <th>สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td data-label="แบรนด์">{brandName.get(m.brandId)}</td>
                <td data-label="รุ่น">
                  <ModelName m={m} onRename={(name) => patch(m, { name }, `เปลี่ยนชื่อเป็น ${name} แล้ว · ชื่อบนรถ ${m.assets} คันเปลี่ยนตาม`)} />
                  {m.sourceUrl && (
                    <a href={m.sourceUrl} target="_blank" rel="noreferrer" className="muted" style={{ marginLeft: 6, fontSize: 12 }}>
                      แหล่งที่มา
                    </a>
                  )}
                </td>
                <td data-label="ประเภท">{CATEGORY_LABEL[m.category] ?? m.category}</td>
                <td data-label="ซีซี">{m.ccClass ?? '—'}</td>
                <td data-label="รถที่ใช้">{m.assets ? `${m.assets} คัน · ${m.shops} ร้าน` : '—'}</td>
                <td data-label="สถานะ">
                  <span className={`badge ${m.active ? (m.discontinued ? 'badge-neutral' : 'badge-ok') : 'badge-warn'}`}>{m.active ? (m.discontinued ? 'เลิกขาย' : 'ใช้งาน') : 'ปิดใช้'}</span>{' '}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void patch(m, { active: !m.active }, m.active ? `ปิดใช้ ${m.name} · รถเดิมของร้านยังอยู่ แต่เลือกรุ่นนี้ใหม่ไม่ได้` : `เปิดใช้ ${m.name} แล้ว`)}
                  >
                    {m.active ? 'ปิดใช้' : 'เปิดใช้'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <OpsEmpty title="ไม่พบรุ่น" />}
    </div>
  );
}

function ModelName({ m, onRename }: { m: Model; onRename: (name: string) => Promise<void> }) {
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(m.name);
  const [busy, setBusy] = useState(false);
  if (!edit)
    return (
      <>
        <b>{m.name}</b>{' '}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setName(m.name); setEdit(true); }} aria-label={`เปลี่ยนชื่อ ${m.name}`}>
          เปลี่ยนชื่อ
        </button>
      </>
    );
  return (
    <form
      style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}
      onSubmit={async (e) => {
        e.preventDefault();
        const v = name.trim();
        if (!v || v === m.name) return setEdit(false);
        setBusy(true);
        await onRename(v);
        setBusy(false);
        setEdit(false);
      }}
    >
      <input className="input" aria-label="ชื่อรุ่นใหม่" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} style={{ width: 180 }} autoFocus />
      <button className="btn btn-primary btn-sm" disabled={busy || !name.trim()}>
        บันทึก
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(false)}>
        ยกเลิก
      </button>
    </form>
  );
}

function AddModel({ brands, onDone, onError }: { brands: Brand[]; onDone: (t: string) => Promise<void>; onError: (t: string) => void }) {
  const [brandId, setBrandId] = useState(brands[0]?.id ?? '');
  const [name, setName] = useState('');
  const [cat, setCat] = useState<Category>('scooter');
  const [cc, setCc] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/v1/ops/master/models', { brandId, name: name.trim(), category: cat, ccClass: cc ? Number(cc) : null });
      await onDone(`เพิ่มรุ่น ${name.trim()} แล้ว · ทุกร้านเลือกได้ทันที`);
    } catch (err) {
      onError(opsMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="card" style={{ padding: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end', boxShadow: 'none', background: 'var(--field)' }}>
      <label className="field">
        แบรนด์
        <select className="input" value={brandId} onChange={(e) => setBrandId(e.target.value)}>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        ชื่อรุ่น
        <input className="input" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        ประเภท
        <select className="input" value={cat} onChange={(e) => setCat(e.target.value as Category)}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        รุ่นซีซี
        <input className="input" inputMode="numeric" maxLength={4} placeholder="เช่น 125" value={cc} onChange={(e) => setCc(onlyDigits(e.target.value))} />
      </label>
      <button className="btn btn-primary" disabled={busy || !name.trim() || !brandId}>
        เพิ่มเข้าข้อมูลหลัก
      </button>
    </form>
  );
}
