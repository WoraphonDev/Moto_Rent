'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

/** สคริปต์ของ Cloudflare Turnstile (โหลดครั้งเดียวต่อหน้า · CSP ต้องอนุญาต challenges.cloudflare.com) */
export const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TURNSTILE_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile_missing')));
    s.onerror = () => {
      loading = null;
      reject(new Error('turnstile_load_failed'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export interface TurnstileHandle {
  /** ขอ token ใหม่ (token ใช้ได้ครั้งเดียว · ส่งไม่ผ่านแล้วต้องขอใหม่) */
  reset: () => void;
}

/**
 * กล่องยืนยันว่าเป็นคน (Cloudflare Turnstile) · ส่วนใหญ่ผ่านเองโดยไม่ต้องกด (interaction-only)
 * onToken(null) = token หมดอายุ/ผิดพลาด → ปุ่มส่งรอจนได้ token ใหม่
 */
export const Turnstile = forwardRef<TurnstileHandle, { siteKey: string; action: string; onToken: (t: string | null) => void; onError?: () => void }>(function Turnstile(
  { siteKey, action, onToken, onError },
  ref,
) {
  const box = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  const cb = useRef({ onToken, onError });
  cb.current = { onToken, onError };

  useImperativeHandle(ref, () => ({
    reset: () => {
      cb.current.onToken(null);
      if (id.current && window.turnstile) window.turnstile.reset(id.current);
    },
  }));

  useEffect(() => {
    let alive = true;
    loadTurnstile()
      .then((t) => {
        if (!alive || !box.current) return;
        id.current = t.render(box.current, {
          sitekey: siteKey,
          action,
          appearance: 'interaction-only',
          theme: 'light',
          language: 'en',
          callback: (token: string) => cb.current.onToken(token),
          'expired-callback': () => cb.current.onToken(null),
          'error-callback': () => {
            cb.current.onToken(null);
            cb.current.onError?.();
          },
        });
      })
      .catch(() => alive && cb.current.onError?.());
    return () => {
      alive = false;
      if (id.current && window.turnstile) window.turnstile.remove(id.current);
      id.current = null;
    };
  }, [siteKey, action]);

  return <div ref={box} data-turnstile="" />;
});
