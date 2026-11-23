import { NextResponse, type NextRequest } from 'next/server';

/**
 * B9 · PUB-01 · `/` ของคนที่ยังไม่เคยเข้าระบบในเบราว์เซอร์นี้ = landing (URL ยังเป็น `/`)
 * มี cookie session (rs) → หน้าหลักร้านเดิม (หมดอายุแล้ว shell พาไปหน้าเข้าระบบเหมือนเดิม)
 * ไม่อ่านค่า cookie · ดูแค่ว่ามีหรือไม่
 */
export function proxy(req: NextRequest) {
  if (req.cookies.has('rs')) return NextResponse.next();
  return NextResponse.rewrite(new URL('/welcome', req.url));
}

export const config = { matcher: ['/'] };
