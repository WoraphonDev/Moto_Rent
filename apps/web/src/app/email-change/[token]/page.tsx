'use client';

import { useParams } from 'next/navigation';
import { LinkAction } from '@/components/link-action';

/** ยืนยันอีเมลใหม่ของบัญชีเจ้าของ · อีเมลเดิมได้ลิงก์ยกเลิก 72 ชม. */
export default function EmailChangePage() {
  const { token } = useParams<{ token: string }>();
  return (
    <LinkAction
      title="ยืนยันอีเมลใหม่"
      intro="กดปุ่มเพื่อใช้อีเมลนี้กับบัญชีเจ้าของร้าน · อีเมลเดิมจะได้รับแจ้งพร้อมลิงก์ยกเลิก (72 ชม.) และระหว่างนั้นขอกู้บัญชีไม่ได้"
      action="ใช้อีเมลนี้"
      endpoint="/v1/auth/email/change/confirm"
      body={{ token }}
      done={<b>เปลี่ยนอีเมลแล้ว</b>}
    />
  );
}
