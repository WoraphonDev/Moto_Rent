'use client';

import { useParams } from 'next/navigation';
import { LinkAction } from '@/components/link-action';

/** ยกเลิกการเปลี่ยนอีเมล (จากอีเมลเดิม) · คืนอีเมลเดิม + ออกจากระบบทุกเครื่อง */
export default function EmailCancelPage() {
  const { token } = useParams<{ token: string }>();
  return (
    <LinkAction
      title="ยกเลิกการเปลี่ยนอีเมล"
      intro="ถ้าคุณไม่ได้เปลี่ยนอีเมลเอง กดปุ่มเพื่อคืนอีเมลเดิมและออกจากระบบทุกเครื่องของบัญชีนี้ทันที แล้วเข้าระบบใหม่และเปลี่ยนรหัสผ่าน"
      action="ยกเลิกและคืนอีเมลเดิม"
      endpoint="/v1/auth/email/change/cancel"
      body={{ token }}
      danger
      done={
        <>
          <b>คืนอีเมลเดิมแล้ว</b> ทุกเครื่องของบัญชีนี้ออกจากระบบแล้ว · เข้าระบบใหม่แล้วเปลี่ยนรหัสผ่านทันที
        </>
      }
    />
  );
}
