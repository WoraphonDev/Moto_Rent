import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** PUB-01 · landing ให้ค้นหาเจอได้ (รากของแอปตั้ง noindex ไว้ทั้งระบบ) */
export const metadata: Metadata = {
  title: 'ระบบหลังร้านเช่ารถ · รู้ทุกคัน ทุกบาท ทุกพาสปอร์ต',
  description: 'ระบบหลังร้านสำหรับร้านเช่ารถที่มีพนักงาน · ปล่อยรถพร้อมรูป มัดจำและพาสปอร์ต ปิดยอดเงินสดรายกะ · 6 บาทต่อคันที่ปล่อยออกจริง',
  robots: { index: true, follow: true },
};

export default function WelcomeLayout({ children }: { children: ReactNode }) {
  return children;
}
