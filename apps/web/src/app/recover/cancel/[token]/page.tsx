'use client';

import { useParams } from 'next/navigation';
import { LinkAction } from '@/components/link-action';

/** ยกเลิกคำขอกู้บัญชีเจ้าของ (ลิงก์ในอีเมล) */
export default function RecoveryCancelPage() {
  const { token } = useParams<{ token: string }>();
  return (
    <LinkAction
      title="ยกเลิกคำขอกู้บัญชี"
      intro="ถ้าคุณไม่ได้ขอกู้บัญชีเจ้าของร้าน กดปุ่มเพื่อยกเลิกทันที · ลิงก์กู้บัญชีที่ส่งไปจะใช้ไม่ได้"
      action="ยกเลิกคำขอ (ไม่ใช่ฉัน)"
      endpoint={`/v1/auth/recovery/cancel/${encodeURIComponent(token)}`}
      danger
      done={
        <>
          <b>ยกเลิกคำขอแล้ว</b> บัญชียังไม่เปลี่ยน · ถ้ามีคนรู้อีเมลของคุณ ควรเปลี่ยนรหัสผ่านอีเมลด้วย
        </>
      }
    />
  );
}
