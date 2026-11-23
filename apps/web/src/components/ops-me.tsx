'use client';

import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError } from '@/lib/api';
import { opsMessage, type OpsMe } from '@/lib/api-ops';

export const OpsMeContext = createContext<OpsMe | null>(null);

/** ผู้ใช้ทีมงานที่เข้าระบบอยู่ (หน้าใน /ops ใต้ shell เท่านั้น) */
export function useOpsMe(): OpsMe {
  const me = useContext(OpsMeContext);
  if (!me) throw new Error('useOpsMe outside ops shell');
  return me;
}

/** session ทีมงานหมด (401) ระหว่างใช้งาน → กลับหน้าเข้าระบบ · error อื่นเป็นข้อความไทย */
export function useOpsFail(): (e: unknown) => string {
  const router = useRouter();
  return useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) router.replace(`/ops/login?next=${encodeURIComponent(window.location.pathname)}`);
      return opsMessage(e);
    },
    [router],
  );
}

/** โหลดข้อมูลฝั่งทีมงาน + โหลดใหม่ */
export function useOpsLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const fail = useOpsFail();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    try {
      setData(await run());
      setError(null);
    } catch (e) {
      setError(fail(e));
    }
  }, [run, fail]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload, setData };
}
