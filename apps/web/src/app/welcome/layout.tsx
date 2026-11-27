import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

const TITLE = 'Motocycle · ระบบหลังร้านสำหรับร้านเช่ารถ · คุมได้ทุกคัน ทุกบาท';
const DESCRIPTION =
  'ปล่อยรถพร้อมรูปครบทุกมุม มัดจำและพาสปอร์ต ปิดยอดเงินสดรายกะ แชต LINE/Messenger รวมที่เดียว · 6 บาทต่อคันที่ปล่อยจริง ไม่มีค่ารายเดือน';

/**
 * PUB-01 · landing ให้ค้นหาเจอได้ (รากของแอปตั้ง noindex ไว้ทั้งระบบ)
 * รูปตอนแชร์ลิงก์ (Open Graph) ต้องเป็น URL เต็ม · ใช้โดเมนที่ผู้ใช้เปิดเข้ามาจริง (ยังไม่มีโดเมนถาวร)
 */
export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost';
  const proto = h.get('x-forwarded-proto') ?? (/^(localhost|127\.|\[::1\])/.test(host) ? 'http' : 'https');
  return {
    metadataBase: new URL(`${proto}://${host}`),
    // absolute: ไม่ต่อท้าย " · ร้านเช่า" จากแม่แบบของแอป
    title: { absolute: TITLE },
    description: DESCRIPTION,
    robots: { index: true, follow: true },
    openGraph: {
      type: 'website',
      locale: 'th_TH',
      siteName: 'Motocycle',
      title: TITLE,
      description: DESCRIPTION,
      url: '/',
      images: [{ url: '/og-landing.png', width: 1200, height: 630, alt: 'Motocycle · คุมร้านเช่าได้ทุกคัน ทุกบาท' }],
    },
    twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/og-landing.png'] },
  };
}

export default function WelcomeLayout({ children }: { children: ReactNode }) {
  return children;
}
