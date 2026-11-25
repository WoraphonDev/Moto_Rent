'use client';

import { useState } from 'react';
import { useMe } from '@/components/shell';
import { useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import type { SettingsResponse } from '@/lib/api-p2';
import { messageFor } from '@/lib/messages';

export type NoticeT = { kind: 'ok' | 'danger' | 'warn'; text: string } | null;
export type Run = (f: () => Promise<unknown>, ok: string | null) => Promise<boolean>;

/** ข้อมูลตั้งค่าร้าน + run (บันทึกแล้วโหลดใหม่ทั้งหน้าและข้อมูลผู้ใช้) ใช้ร่วมกันทุกหน้าตั้งค่าร้าน */
export function useShopSettings() {
  const { me, reload: reloadMe } = useMe();
  const data = useLoad(() => api.get<SettingsResponse>('/v1/settings').then((r) => r.data));
  const [notice, setNotice] = useState<NoticeT>(null);
  /** เลขรอบบันทึกสำเร็จ · ใส่ใน key ของฟอร์มให้เริ่มใหม่จากค่าบนเซิร์ฟเวอร์ (แม้ค่าที่ระบบปรับรูปแบบแล้วเท่าค่าเดิม) */
  const [version, setVersion] = useState(0);
  /** คืน true เมื่อบันทึกสำเร็จ · ok = null ไม่ขึ้นข้อความ (ผู้เรียกแจ้งเอง) */
  const run: Run = async (action, ok) => {
    setNotice(null);
    try {
      await action();
      if (ok) setNotice({ kind: 'ok', text: ok });
      await data.reload();
      setVersion((v) => v + 1);
      await reloadMe();
      return true;
    } catch (e) {
      setNotice({ kind: 'danger', text: messageFor(e) });
      return false;
    }
  };
  return { me, isOwner: me.role === 'owner', data, notice, setNotice, run, version };
}
