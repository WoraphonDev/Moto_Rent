'use client';

import Link from 'next/link';
import { useState } from 'react';
import styles from '../login.module.css';

type Path = 'choose' | 'staff' | 'backup' | 'owner_lost';

/**
 * เข้าไม่ได้ · เลือกว่าเป็นใคร (AUTH-05 · แบบ V1AUTH05Help บน canvas หน้า p13)
 * ไม่ต้องใส่ชื่อผู้ใช้ · ไม่เรียก API · ไม่มีปุ่มใดตั้งรหัสใหม่ให้เจ้าของเอง
 * ทางที่ 3 (เจ้าของลืมรหัสผ่าน / เสียทั้งมือถือและรหัสสำรอง) → กู้ด้วยอีเมล (AUTH-06 · Q1-B อนุมัติ 2026-11-23)
 */
export default function LoginHelpPage() {
  const [path, setPath] = useState<Path>('choose');
  const back = (
    <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setPath('choose')}>
      ‹ ย้อนกลับ
    </button>
  );
  return (
    <main className={styles.wrap}>
      <section className={styles.formSide} style={{ gridColumn: '1 / -1' }}>
        <div className={styles.box}>
          {path === 'choose' && (
            <>
              <Link href="/login" style={{ fontSize: 13 }}>
                ‹ กลับไปเข้าสู่ระบบ
              </Link>
              <h1 className={styles.title}>เข้าไม่ได้ เพราะอะไร</h1>
              <Choice title="ฉันเป็นพนักงาน หรือผู้จัดการ" sub="ลืมรหัสผ่าน หรือเปลี่ยนเครื่อง" onClick={() => setPath('staff')} />
              <Choice title="ฉันเป็นเจ้าของ · เปลี่ยนมือถือ แต่ยังมีรหัสสำรอง" sub="รหัสสำรอง 8 ชุดที่พิมพ์เก็บไว้ตอนเปิด 2 ชั้น" onClick={() => setPath('backup')} />
              <Choice title="ฉันเป็นเจ้าของ · ลืมรหัสผ่าน หรือเสียทั้งมือถือและรหัสสำรอง" sub="กู้เองทางอีเมลที่ยืนยันไว้" onClick={() => setPath('owner_lost')} />
            </>
          )}

          {path === 'staff' && (
            <>
              {back}
              <h1 className={styles.title}>ขอให้เจ้าของร้านส่งลิงก์ตั้งรหัสใหม่</h1>
              <ol style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 20 }}>
                <li>บอกเจ้าของร้านว่าเข้าไม่ได้</li>
                <li>เจ้าของเปิด ตั้งค่า › พนักงานและเครื่อง แล้วกด “ลิงก์ตั้งรหัสใหม่” ที่ชื่อของคุณ</li>
                <li>เปิดลิงก์ ตั้งรหัสใหม่ (ลิงก์ใช้ได้ 24 ชั่วโมง ครั้งเดียว)</li>
                <li>เข้าระบบ แล้วรอเจ้าของอนุมัติเครื่อง ถ้าเป็นเครื่องใหม่</li>
              </ol>
              <p className="muted" style={{ fontSize: 13 }}>
                ทีมผู้ให้บริการตั้งรหัสให้พนักงานไม่ได้ ต้องเป็นเจ้าของร้านเท่านั้น
              </p>
              <Link className="btn btn-primary btn-block" href="/login">
                กลับไปเข้าสู่ระบบ
              </Link>
            </>
          )}

          {path === 'backup' && (
            <>
              {back}
              <h1 className={styles.title}>ใช้รหัสสำรองแทนรหัส 6 หลัก</h1>
              <ol style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 20 }}>
                <li>เข้าระบบด้วยชื่อผู้ใช้และรหัสผ่านตามปกติ</li>
                <li>หน้าขอรหัส 6 หลัก กด “ใช้รหัสสำรอง”</li>
                <li>ใส่รหัสสำรอง 1 ชุด (ใช้แล้วใช้ซ้ำไม่ได้)</li>
                <li>เข้าได้แล้ว ไปที่ ตั้งค่า › พนักงานและเครื่อง ตั้ง 2 ชั้นกับมือถือใหม่ และสร้างรหัสสำรองชุดใหม่</li>
              </ol>
              <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={() => setPath('owner_lost')}>
                  ไม่มีรหัสสำรองแล้ว
                </button>
                <Link className="btn btn-primary" href="/login">
                  ไปเข้าสู่ระบบ
                </Link>
              </span>
            </>
          )}

          {path === 'owner_lost' && (
            <>
              {back}
              <h1 className={styles.title}>กู้บัญชีเจ้าของร้าน</h1>
              <p style={{ margin: 0 }}>ระบบส่งลิงก์ไปที่อีเมลเจ้าของที่ยืนยันไว้ · ลืมแค่รหัสผ่าน ตั้งใหม่ได้ทันที · มือถือยืนยันตัวตนหายด้วย ต้องรอ 72 ชม.</p>
              <Link className="btn btn-primary btn-block" href="/recover">
                ขอลิงก์กู้บัญชีทางอีเมล
              </Link>
              <p className="muted" style={{ fontSize: 13 }}>
                ไม่ได้ยืนยันอีเมลไว้? กู้เองในแอปไม่ได้ · ติดต่อทีมผู้ให้บริการทาง LINE (ดูช่องทางในหน้าขอลิงก์)
              </p>
              <Link className="btn btn-block" href="/login">
                กลับไปเข้าสู่ระบบ
              </Link>
            </>
          )}
        </div>
      </section>
    </main>
  );
}

function Choice({ title, sub, onClick }: { title: string; sub: string; onClick: () => void }) {
  return (
    <button type="button" className="card" onClick={onClick} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14, textAlign: 'left', cursor: 'pointer', width: '100%' }}>
      <span style={{ flex: 1, minWidth: 0 }}>
        <b style={{ display: 'block' }}>{title}</b>
        <span className="muted" style={{ fontSize: 13 }}>
          {sub}
        </span>
      </span>
      <span aria-hidden="true">›</span>
    </button>
  );
}
