import type { MetadataRoute } from 'next';

/** ติดตั้งเป็นแอปบนมือถือ/แท็บเล็ตหน้าร้านได้ (PWA) */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'ร้านเช่า · หลังร้าน',
    short_name: 'ร้านเช่า',
    start_url: '/',
    display: 'standalone',
    background_color: '#eef1f6',
    theme_color: '#003b95',
    lang: 'th',
    // โลโก้หมุด + สกู๊ตเตอร์ + ถนน (แบบ 3C · เจ้าของเลือก 26 พ.ย. 2569)
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
