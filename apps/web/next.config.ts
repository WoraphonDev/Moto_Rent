import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  // monorepo: ให้ standalone เก็บไฟล์จากรากของ repo (lockfile/node_modules อยู่ที่ราก)
  outputFileTracingRoot: resolve(process.cwd(), '../..'),
  poweredByHeader: false,
  // กติกาช่องกรอก/รายการตัวเลือกกลาง (ADR 0004) ใช้ร่วมกับ API · แพ็กเกจเป็น TypeScript ล้วน
  transpilePackages: ['@rental/core'],
  // ตอนพัฒนา: /api/* → API (production ใช้ Caddy ส่งตรงไป API ไม่ผ่าน Next)
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${process.env.API_ORIGIN ?? 'http://127.0.0.1:4100'}/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // หน้าตรวจ responsive ตอนพัฒนาใช้ iframe ของเว็บเดียวกัน · production ห้ามฝังทุกกรณี
          { key: 'X-Frame-Options', value: process.env.NODE_ENV === 'production' ? 'DENY' : 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(), microphone=()' },
          // CSP เฉพาะ production (dev ต้องใช้ eval ของ Next) · Caddy ใส่ค่าเดียวกันให้คำตอบของ API ด้วย
          ...(process.env.NODE_ENV === 'production'
            ? [
                {
                  key: 'Content-Security-Policy',
                  value:
                    "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
                },
              ]
            : []),
        ],
      },
    ];
  },
};

export default config;
