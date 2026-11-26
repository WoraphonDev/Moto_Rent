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
    // ข้อความไม่ปนกับชื่อช่อง (อ่านผ่าน aria-describedby แทน)
    expect(screen.getByRole('textbox', { name: 'ชื่อผู้ใช้' })).toBe(user);
    expect(screen.getByRole('textbox', { name: 'ชื่อผู้ใช้', description: 'กรอกช่องนี้ก่อน' })).toBe(user);
  });

  it('เบราว์เซอร์จริงรัน microtask คั่นระหว่าง invalid แต่ละช่อง → ยังโฟกัสช่องแรก', async () => {
    render(<Form onSubmit={vi.fn()} />);
    const user = screen.getByLabelText('ชื่อผู้ใช้') as HTMLInputElement;
    const email = screen.getByLabelText('อีเมล') as HTMLInputElement;
    user.dispatchEvent(new Event('invalid', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    email.dispatchEvent(new Event('invalid', { cancelable: true }));
    await Promise.resolve();
    expect(document.activeElement).toBe(user);
  });

  it('หน้า lang="en" (ลูกค้าจอง) → ข้อความอังกฤษ', () => {
    render(
      <div lang="en">
        <FormHints />
        <form>
          <label className="field">
            Email
            <input type="email" name="e" />
          </label>
        </form>
      </div>,
    );
    const email = screen.getByLabelText('Email') as HTMLInputElement;
    fireEvent.input(email, { target: { value: 'abc' } });
    email.form!.requestSubmit();
    expect(screen.getByText('Please check the email address')).toBeTruthy();
    expect(screen.queryByText('อีเมลไม่ถูกต้อง')).toBeNull();
  });

  it('หน้ามีข้อความผิดของช่องเองแล้ว → ไม่ซ้อน · aria-invalid เดิมของหน้าได้คืน', () => {
    render(
      <>
        <FormHints />
        <form>
          <label className="field">
            เบอร์
            <input name="p" required aria-invalid="false" />
          </label>
          <label className="field">
            อีเมลบัญชี
            <input name="m" type="email" aria-describedby="m-err" />
            <span id="m-err" className="field-error">อีเมลนี้มีคนใช้แล้ว</span>
          </label>
        </form>
      </>,
    );
    const phone = screen.getByLabelText('เบอร์') as HTMLInputElement;
    const mail = screen.getByLabelText(/อีเมลบัญชี/) as HTMLInputElement;
    fireEvent.input(mail, { target: { value: 'x@' } });
    phone.form!.requestSubmit();
    expect(screen.queryByText('อีเมลไม่ถูกต้อง')).toBeNull();
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    fireEvent.input(phone, { target: { value: '0812345678' } });
    expect(phone.getAttribute('aria-invalid')).toBe('false');
  });

  it('ข้อความเฉพาะชนิด: วันที่ไม่ครบ · รหัสตัวเลข', () => {
    render(
      <>
        <input aria-label="d" type="date" />
        <input aria-label="otp" inputMode="numeric" pattern="[0-9]{6}" />
      </>,
    );
    const otp = screen.getByLabelText('otp') as HTMLInputElement;
    fireEvent.input(otp, { target: { value: '12' } });
    expect(hintFor(otp)).toBe('ใส่ตัวเลขให้ครบ');
    const d = screen.getByLabelText('d') as HTMLInputElement;
    Object.defineProperty(d, 'validity', { value: { ...d.validity, valid: false, badInput: true } });
    expect(hintFor(d)).toBe('วันที่ไม่ครบ');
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
