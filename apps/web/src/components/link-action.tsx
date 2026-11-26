'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import styles from '@/app/login/login.module.css';
import { Busy } from '@/components/busy';

/**
 * หน้าจากลิงก์ในอีเมล (ยืนยันอีเมล / เปลี่ยนอีเมล / ยกเลิก) · ต้องกดปุ่มก่อนจึงทำงาน
 * (โปรแกรมสแกนอีเมลที่เปิดลิงก์เองจะไม่ทำให้เกิดผล)
 */
export function LinkAction({
  title,
  intro,
  action,
  endpoint,
  body,
  done,
  danger,
}: {
  title: string;
  intro: ReactNode;
  action: string;
  endpoint: string;
  body?: Record<string, unknown>;
  done: ReactNode;
  danger?: boolean;
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'bad' | 'error'>('idle');
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setState('busy');
    try {
      await api.post(endpoint, body);
      setState('done');
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'link_invalid' || e.status === 404)) setState('bad');
      else {
        setErr(messageFor(e));
        setState('error');
      }
    }
  }
  return (
    <main className={styles.wrap}>
      <section className={styles.formSide} style={{ flex: '1 1 100%' }}>
        <div className={styles.box}>
          <h1 className={styles.title}>{title}</h1>
          {state === 'done' ? (
            <div className="alert alert-ok" role="status">
              <span>{done}</span>
            </div>
          ) : state === 'bad' ? (
            <div className="alert alert-danger" role="alert">
              <span>
                <b>ลิงก์นี้ใช้ไม่ได้</b> หมดอายุ ถูกใช้ไปแล้ว หรือมีลิงก์ใหม่กว่า
              </span>
            </div>
          ) : (
            <>
              <p style={{ margin: 0 }}>{intro}</p>
              {err && <div className="alert alert-danger">{err}</div>}
              <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'} btn-block`} disabled={state === 'busy'} onClick={() => void go()}>
                {state === 'busy' ? <Busy>กำลังดำเนินการ…</Busy> : action}
              </button>
            </>
          )}
          <Link className="btn btn-block" href="/login">
            ไปหน้าเข้าระบบ
          </Link>
        </div>
      </section>
    </main>
  );
}
