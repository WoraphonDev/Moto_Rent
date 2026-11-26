'use client';

import { useState } from 'react';
import { useMe } from '@/components/shell';
import { useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { SettingsResponse } from '@/lib/api-p2';
import { messageFor } from '@/lib/messages';

export type NoticeT = { kind: 'ok' | 'danger' | 'warn'; text: string } | null;
/** remount = ฟอร์มที่บันทึกเริ่มใหม่จากค่าบนเซิร์ฟเวอร์ (ใช้เฉพาะการบันทึกของฟอร์มนั้นเอง · ส่วนอื่นของหน้าบันทึกแล้วไม่ล้างที่กำลังแก้) */
export type Run = (f: () => Promise<unknown>, ok: string | null, opts?: { remount?: boolean }) => Promise<boolean>;

/** ข้อมูลตั้งค่าร้าน + run (บันทึกแล้วโหลดใหม่ทั้งหน้าและข้อมูลผู้ใช้) ใช้ร่วมกันทุกหน้าตั้งค่าร้าน */
export function useShopSettings() {
  const { me, reload: reloadMe } = useMe();
  // ฟอร์มแก้ค่าร้าน = ไม่ใช้ข้อมูลที่จำไว้ (ค่าเก่าในฟอร์มกดบันทึกแล้วจะทับค่าใหม่)
  const data = useLoad(() => api.get<SettingsResponse>('/v1/settings').then((r) => r.data));
  const [notice, setNotice] = useState<NoticeT>(null);
  /** เลขรอบบันทึกสำเร็จ · ใส่ใน key ของฟอร์มให้เริ่มใหม่จากค่าบนเซิร์ฟเวอร์ (แม้ค่าที่ระบบปรับรูปแบบแล้วเท่าค่าเดิม) */
  const [version, setVersion] = useState(0);
  /** คืน true เมื่อบันทึกสำเร็จ · ok = null ไม่ขึ้นข้อความ (ผู้เรียกแจ้งเอง) */
  const run: Run = async (action, ok, opts) => {
    setNotice(null);
    try {
      await action();
      if (ok) setNotice({ kind: 'ok', text: ok });
      await data.reload();
      if (opts?.remount) setVersion((v) => v + 1);
      await reloadMe();
      return true;
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
      return false;
    }
  };
  /** โหลดค่าใหม่เงียบๆ (ไม่เริ่มฟอร์มใหม่ · ค่าที่พิมพ์อยู่ยังอยู่) */
  const refresh = async () => {
    await data.reload();
    // ชื่อร้าน/เขตเวลาบนแถบบนและการนับ "วันนี้" ใช้ข้อมูลผู้ใช้ · โหลดตามด้วย
    await reloadMe();
  };
  return { me, isOwner: me.role === 'owner', data, notice, setNotice, run, version, refresh };
}
