'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** ปิดยอดสิ้นวันเดิม → ปิดยอดต่อกะ (ADR 0002) */
export default function DayCloseRedirect() {
  const router = useRouter();
  useEffect(() => router.replace('/shift'), [router]);
  return null;
}
