// ฟอนต์ Prompt ทั้งแอปและหน้าลูกค้า (เจ้าของเลือก 25 พ.ย. 2569) · ไฟล์ฟอนต์อยู่ในแอปเอง ไม่ดึงจากภายนอกตอนเปิดหน้า
import '@fontsource/prompt/thai-400.css';
import '@fontsource/prompt/latin-400.css';
import '@fontsource/prompt/thai-500.css';
import '@fontsource/prompt/latin-500.css';
import '@fontsource/prompt/thai-600.css';
import '@fontsource/prompt/latin-600.css';
import '@fontsource/prompt/thai-700.css';
import '@fontsource/prompt/latin-700.css';
import '@fontsource/prompt/thai-800.css';
import '@fontsource/prompt/latin-800.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { FormHints } from '@/components/form-hints';

export const metadata: Metadata = {
  title: { default: 'ร้านเช่า', template: '%s · ร้านเช่า' },
  description: 'ระบบบริหารร้านเช่ารถและอุปกรณ์',
  applicationName: 'ร้านเช่า',
  appleWebApp: { capable: true, title: 'ร้านเช่า', statusBarStyle: 'default' },
  robots: { index: false, follow: false },
  // favicon = โลโก้ 3C (SVG คมทุกขนาด) · ไอคอนหน้าจอโฮม iPhone/iPad 180
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }, { url: '/icon-192.png', type: 'image/png', sizes: '192x192' }], apple: [{ url: '/apple-icon.png', sizes: '180x180' }] },
};

export const viewport: Viewport = {
  themeColor: '#003b95',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th">
      <body>
        <FormHints />
        {children}
      </body>
    </html>
  );
}
