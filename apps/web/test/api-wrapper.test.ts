// lib/api: คำตอบที่อ่าน body ไม่ได้/JSON เสีย ต้องเป็น ApiError ที่ระบุชัด ไม่ใช่ error ดิบ (Friday review finding 3)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, isUncertainOutcome } from '../src/lib/api';

function reply(r: { status: number; text?: string; fail?: boolean } | 'offline') {
  vi.stubGlobal('fetch', () =>
    r === 'offline'
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve({ ok: r.status < 400, status: r.status, text: () => (r.fail ? Promise.reject(new TypeError('terminated')) : Promise.resolve(r.text ?? '')) }),
  );
}
async function errorOf(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error('expected ApiError');
}
afterEach(() => vi.unstubAllGlobals());

describe('api wrapper', () => {
  it('สำเร็จ + JSON ปกติ (object/array/ว่าง) → อ่านได้เหมือนเดิม', async () => {
    reply({ status: 200, text: '[{"id":"a"}]' });
    expect((await api.get('/v1/assets')).data).toEqual([{ id: 'a' }]);
    reply({ status: 204, text: '' });
    expect((await api.post('/v1/x')).data).toEqual({});
  });

  it('error JSON → code จาก server เหมือนเดิม', async () => {
    reply({ status: 409, text: '{"error":"slug_taken"}' });
    const e = await errorOf(api.post('/v1/auth/signup', {}));
    expect([e.status, e.code]).toEqual([409, 'slug_taken']);
    expect(isUncertainOutcome(e)).toBe(false);
  });

  it('สำเร็จแต่อ่าน body ไม่ได้ → response_incomplete (ไม่รู้ผล)', async () => {
    reply({ status: 201, fail: true });
    const e = await errorOf(api.post('/v1/auth/signup', {}));
    expect([e.status, e.code]).toEqual([201, 'response_incomplete']);
    expect(isUncertainOutcome(e)).toBe(true);
  });

  it('สำเร็จแต่ JSON ขาด → response_incomplete', async () => {
    reply({ status: 201, text: '{"status":"o' });
    expect((await errorOf(api.post('/v1/auth/signup', {}))).code).toBe('response_incomplete');
  });

  it('error ที่ไม่ใช่ JSON (หน้า 502 ของ proxy) → http_502 · นับว่าไม่รู้ผล', async () => {
    reply({ status: 502, text: '<html>Bad Gateway</html>' });
    const e = await errorOf(api.get('/v1/today'));
    expect(e.code).toBe('http_502');
    expect(isUncertainOutcome(e)).toBe(true);
  });

  it('error อ่าน body ไม่ได้ → response_incomplete พร้อมรหัส HTTP', async () => {
    reply({ status: 400, fail: true });
    const e = await errorOf(api.post('/v1/x', {}));
    expect([e.status, e.code]).toEqual([400, 'response_incomplete']);
  });

  it('เน็ตขาด (คำขอที่ไม่อยู่ในคิวออฟไลน์ เช่น สมัครร้าน) → network_error ไม่เข้าคิว', async () => {
    reply('offline');
    const e = await errorOf(api.post('/v1/auth/signup', {}));
    expect(e.code).toBe('network_error');
    expect(isUncertainOutcome(e)).toBe(true);
  });
});
