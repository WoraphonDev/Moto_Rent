// ช่องบังคับกรอก: ข้อความไทยใต้ช่องแทนกล่องเตือนภาษาอังกฤษของเบราว์เซอร์ (เจ้าของทักหน้าเข้าระบบ 26 พ.ย. 2569)
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormHints, hintFor } from '../src/components/form-hints';

afterEach(cleanup);

function Form({ onSubmit }: { onSubmit: () => void }) {
  return (
    <>
      <FormHints />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <label className="field">
          ชื่อผู้ใช้
          <input className="input" name="u" required />
        </label>
        <label className="field">
          อีเมล
          <input className="input" name="e" type="email" required />
        </label>
        <button>ส่ง</button>
      </form>
    </>
  );
}

const submit = (form: HTMLFormElement) => {
  // jsdom ไม่ตรวจฟอร์มเองตอนกดปุ่ม · requestSubmit ตรวจ + ยิง invalid เหมือนเบราว์เซอร์
  form.requestSubmit();
};

describe('FormHints', () => {
  it('ช่องว่าง → ข้อความไทยใต้ช่อง + กรอบแดง + โฟกัสช่องแรก · ไม่ส่งฟอร์ม', async () => {
    const sent = vi.fn();
    render(<Form onSubmit={sent} />);
    const user = screen.getByLabelText('ชื่อผู้ใช้') as HTMLInputElement;
    submit(user.form!);
    await Promise.resolve();
    expect(sent).not.toHaveBeenCalled();
    expect(screen.getAllByText('กรอกช่องนี้ก่อน')).toHaveLength(2);
    expect(user.getAttribute('aria-invalid')).toBe('true');
    expect(user).toHaveProperty('ownerDocument.activeElement', user);
    expect(screen.queryByText(/Please fill/)).toBeNull();
  });

  it('กรอกแล้วข้อความหาย · อีเมลผิดรูปแบบเปลี่ยนข้อความ · ครบแล้วส่งได้', async () => {
    const sent = vi.fn();
    render(<Form onSubmit={sent} />);
    const user = screen.getByLabelText('ชื่อผู้ใช้') as HTMLInputElement;
    const email = screen.getByLabelText('อีเมล') as HTMLInputElement;
    submit(user.form!);
    fireEvent.input(user, { target: { value: 'nok' } });
    expect(user.hasAttribute('aria-invalid')).toBe(false);
    expect(screen.getAllByText('กรอกช่องนี้ก่อน')).toHaveLength(1);
    fireEvent.input(email, { target: { value: 'nok@' } });
    expect(screen.getByText('อีเมลไม่ถูกต้อง')).toBeTruthy();
    fireEvent.input(email, { target: { value: 'nok@example.test' } });
    expect(screen.queryByText('อีเมลไม่ถูกต้อง')).toBeNull();
    submit(user.form!);
    expect(sent).toHaveBeenCalledOnce();
  });

  it('ชี้เมาส์ช่องบังคับกรอก → ไม่มีกล่องดำของเบราว์เซอร์ (title ว่าง) · title ที่หน้าใส่เองไม่ถูกทับ', () => {
    render(
      <>
        <FormHints />
        <input aria-label="a" required />
        <input aria-label="b" required title="รหัส 6 หลัก" pattern="\d{6}" />
      </>,
    );
    const a = screen.getByLabelText('a');
    const b = screen.getByLabelText('b') as HTMLInputElement;
    fireEvent.mouseOver(a);
    fireEvent.mouseOver(b);
    expect(a.getAttribute('title')).toBe('');
    expect(b.getAttribute('title')).toBe('รหัส 6 หลัก');
    fireEvent.input(b, { target: { value: '12' } });
    expect(hintFor(b)).toBe('รหัส 6 หลัก');
  });
});
