'use client';

import { useParams } from 'next/navigation';
import { LinkAction } from '@/components/link-action';

/** AUTH-08 · ยืนยันอีเมลเจ้าของ (Q1-B) */
export default function VerifyEmailPage() {
  const { token } = useParams<{ token: string }>();
  return (
    <LinkAction
      title="ยืนยันอีเมล"
      intro="กดปุ่มเพื่อยืนยันว่าอีเมลนี้เป็นของเจ้าของร้าน · จากนี้ถ้าลืมรหัสผ่าน กู้บัญชีเองได้ที่หน้า “เข้าไม่ได้?”"
      action="ยืนยันอีเมลนี้"
      endpoint="/v1/auth/email/verify"
      body={{ token }}
      done={
        <>
          <b>ยืนยันอีเมลแล้ว</b> ถ้าลืมรหัสผ่าน กู้บัญชีเองได้ที่หน้า “เข้าไม่ได้?”
        </>
      }
    />
  );
}
