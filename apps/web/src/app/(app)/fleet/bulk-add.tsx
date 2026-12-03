"use client";

import {
  BULK_ADD_MAX,
  nextCodes,
  parsePlateList,
  type PlateItem,
} from "@rental/core";
import { useMemo, useState, type FormEvent } from "react";
import { Busy } from "@/components/busy";
import { Segmented } from "@/components/motion";
import { useLoad } from "@/components/ui";
import { api, type Asset, type AssetType } from "@/lib/api";
import { COLOR_NAMES } from "@/lib/choices";
import { baht } from "@/lib/format";
import { messageFor } from "@/lib/messages";
import {
  initialChoice,
  ModelPicker,
  modelPayload,
  useCatalog,
  type ModelChoice,
} from "./model-picker";
import styles from "./bulk-add.module.css";

type Mode = "plates" | "count";

const ISSUE: Record<
  NonNullable<PlateItem["issue"]>,
  (p: PlateItem) => string
> = {
  too_long: () => "ยาวเกิน 20 ตัว · ข้าม",
  dup_line: (p) => `ซ้ำกับลำดับ ${p.dupOf} · ข้าม`,
  dup_existing: () => "มีรถทะเบียนนี้ในร้านแล้ว · ข้าม",
};

export interface BulkResult {
  created: Array<{ id: string; code: string; plate: string | null }>;
  skipped: Array<{ plate: string; issue: string }>;
}

/**
 * เพิ่มรถหลายคันในครั้งเดียว (mock "ร้านเปิดใช้เอง" ส่วนที่ 2 · อนุมัติ 2026-12-03)
 * วางทะเบียนทีละบรรทัด หรือใส่จำนวนคันถ้ายังไม่มีทะเบียน · ตรวจซ้ำก่อนส่ง (API ตรวจซ้ำอีกรอบตอนบันทึก)
 */
export function BulkAdd({
  types,
  assets,
  onDone,
  onCancel,
}: {
  types: AssetType[];
  assets: Asset[];
  onDone: (r: BulkResult) => Promise<void>;
  onCancel: () => void;
}) {
  const [typeId, setTypeId] = useState(types[0]?.id ?? "");
  const catalog = useCatalog();
  const [choice, setChoice] = useState<ModelChoice>(() => initialChoice());
  const [color, setColor] = useState("");
  const [mode, setMode] = useState<Mode>("plates");
  const [text, setText] = useState("");
  const [count, setCount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // รหัสที่ใช้ไปแล้วทั้งร้าน (รวมรถที่ปลดระวาง) · ตัวอย่างจะได้ตรงกับรหัสที่ระบบตั้งจริง
  const taken = useLoad(
    () =>
      typeId
        ? api
            .get<{ prefix: string; codes: string[] }>(
              `/v1/asset-types/${typeId}/codes`,
            )
            .then((r) => r.data)
        : Promise.resolve(null),
    [typeId],
  );

  const items = useMemo(
    () =>
      mode === "plates"
        ? parsePlateList(
            text,
            assets.map((a) => a.plate),
          )
        : [],
    [mode, text, assets],
  );
  const n =
    mode === "plates"
      ? items.filter((i) => !i.issue).length
      : Math.min(Number(count) || 0, BULK_ADD_MAX + 1);
  const problems = items.filter((i) => i.issue).length;
  const tooMany = n > BULK_ADD_MAX;
  const codes = useMemo(
    () =>
      taken.data
        ? nextCodes(
            taken.data.codes,
            taken.data.prefix,
            Math.min(n, BULK_ADD_MAX),
          )
        : [],
    [taken.data, n],
  );
  // แถวตัวอย่าง: คันที่ถูกต้องได้รหัสตามลำดับ · คันที่มีปัญหาไม่ได้รหัส
  const rows = useMemo(() => {
    let k = 0;
    return mode === "plates"
      ? items.map((i) => ({
          ...i,
          code: i.issue ? null : (codes[k++] ?? null),
        }))
      : codes.map((code, i) => ({ no: i + 1, plate: "", issue: null, code }));
  }, [mode, items, codes]);
  const modelName = (() => {
    const m = catalog.data?.models.find((x) => x.id === choice.modelId);
    return m ? m.name : choice.newName.trim() || "–";
  })();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!n || tooMany) return;
    setBusy(true);
    setError(null);
    try {
      const m = modelPayload(choice, false);
      if (!m) throw new Error("model");
      const { data } = await api.post<BulkResult>("/v1/assets/bulk", {
        assetTypeId: typeId,
        ...m,
        ...(color ? { color } : {}),
        ...(mode === "plates"
          ? { plates: items.filter((i) => !i.issue).map((i) => i.plate) }
          : { count: n }),
      });
      await onDone(data);
    } catch (err) {
      setError(
        err instanceof Error && err.message === "model"
          ? "เลือกรุ่นจากรายการ หรือกรอกชื่อรุ่นที่ขอเพิ่มให้ครบ"
          : messageFor(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`dialog-body ${styles.wrap}`} onSubmit={submit}>
      <div className={styles.grid}>
        <div className={styles.form}>
          <label className="field">
            ประเภทและราคา
            <select
              className="input"
              value={typeId}
              onChange={(e) => setTypeId(e.target.value)}
              data-autofocus
            >
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {baht(t.pricePerDay)}/วัน
                </option>
              ))}
            </select>
          </label>
          <ModelPicker
            value={choice}
            onChange={setChoice}
            catalog={catalog.data}
          />
          <label className="field">
            สี (ใช้กับทุกคัน ไม่บังคับ)
            <select
              className="input"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            >
              <option value="">ไม่ระบุ</option>
              {COLOR_NAMES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <Segmented
            label="วิธีเพิ่ม"
            value={mode}
            onChange={setMode}
            options={[
              { value: "plates", label: "วางทะเบียน" },
              { value: "count", label: "ยังไม่มีทะเบียน · ใส่จำนวน" },
            ]}
          />
          {mode === "plates" ? (
            <label className="field">
              ทะเบียน ทีละบรรทัด (วางจากสมุดหรือ LINE ได้)
              <textarea
                className={`input ${styles.plates}`}
                rows={8}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={"1กข 1234\n1กข 1235\n1กค 5501"}
              />
            </label>
          ) : (
            <label className="field">
              จำนวนคัน (สูงสุด {BULK_ADD_MAX})
              <input
                className="input"
                inputMode="numeric"
                value={count}
                onChange={(e) =>
                  setCount(e.target.value.replace(/\D/g, "").slice(0, 3))
                }
                placeholder="เช่น 12"
              />
            </label>
          )}
        </div>

        <div className={styles.preview}>
          <div className={styles.previewHead}>
            <h3>ตรวจก่อนเพิ่ม</h3>
            <span className="muted">
              {tooMany
                ? `เพิ่มได้ครั้งละไม่เกิน ${BULK_ADD_MAX} คัน`
                : `พร้อมเพิ่ม ${n} คัน${problems ? ` · มีปัญหา ${problems} บรรทัด` : ""}`}
            </span>
          </div>
          {rows.length === 0 ? (
            <p className={`muted ${styles.empty}`}>
              {mode === "plates"
                ? "วางทะเบียนทางซ้าย แล้วรายการรถจะขึ้นที่นี่"
                : "ใส่จำนวนคันทางซ้าย"}
            </p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>รหัส</th>
                    <th>ทะเบียน</th>
                    <th>รุ่น</th>
                    <th>สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, BULK_ADD_MAX + 20).map((r) => (
                    <tr key={r.no} data-issue={r.issue ? "" : undefined}>
                      <td>{r.code ?? (r.issue ? "–" : "…")}</td>
                      <td>
                        {r.plate || <span className="muted">เติมภายหลัง</span>}
                      </td>
                      <td>{r.issue ? "–" : modelName}</td>
                      <td>
                        {r.issue ? (
                          ISSUE[r.issue](r)
                        ) : (
                          <span className="badge badge-ok">พร้อม</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className={`muted ${styles.note}`}>
            รหัสรันต่อจากรถที่มีอยู่ · รูปรถถ่ายตอนปล่อยครั้งแรกได้ ไม่ต้องถ่ายตอนนี้ ·
            แก้ทะเบียนทีละคันได้ภายหลังในหน้ารถ
          </p>
        </div>
      </div>
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      <div className={styles.foot}>
        <button type="button" className="btn" onClick={onCancel}>
          ยกเลิก
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !typeId || !n || tooMany}
        >
          {busy ? (
            <Busy>กำลังเพิ่ม…</Busy>
          ) : n ? (
            `เพิ่ม ${n} คัน แล้วพิมพ์สติกเกอร์`
          ) : (
            "เพิ่มรถ"
          )}
        </button>
      </div>
    </form>
  );
}
