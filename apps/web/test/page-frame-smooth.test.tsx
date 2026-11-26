// ความลื่น (PR 1): เปลี่ยนรายการในหน้าเดิม = ไม่สร้างหน้าใหม่ (รายการ/ช่องค้นหา/ตำแหน่งเลื่อนอยู่ครบ) · เปลี่ยนเมนู = จางเข้าใหม่
import { cleanup, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
const { PageFrame } = await import('../src/components/shell');
afterEach(cleanup);

let mounts = 0;
function Page() {
  const [id] = useState(() => ++mounts);
  useEffect(() => undefined, []);
  return <p>ครั้งที่ {id}</p>;
}

describe('PageFrame', () => {
  it('/rentals/a → /rentals/b: หน้าเดิมไม่ถูกสร้างใหม่ · /rentals → /bills: สร้างใหม่และจางเข้า', () => {
    mounts = 0;
    const { rerender, container } = render(
      <PageFrame path="/rentals/a">
        <Page />
      </PageFrame>,
    );
    const first = container.firstElementChild;
    expect(first?.classList.contains('page-enter')).toBe(true);
    rerender(
      <PageFrame path="/rentals/b">
        <Page />
      </PageFrame>,
    );
    expect(container.firstElementChild).toBe(first);
    expect(screen.getByText('ครั้งที่ 1')).toBeTruthy();
    rerender(
      <PageFrame path="/rentals">
        <Page />
      </PageFrame>,
    );
    expect(container.firstElementChild).toBe(first);
    rerender(
      <PageFrame path="/bills">
        <Page />
      </PageFrame>,
    );
    expect(container.firstElementChild).not.toBe(first);
    expect(container.firstElementChild?.classList.contains('page-enter')).toBe(true);
    expect(screen.getByText('ครั้งที่ 2')).toBeTruthy();
  });

  it('หน้าถ่ายรูปปล่อยรถไม่มีจางเข้า', () => {
    const { container } = render(
      <PageFrame path="/rentals/r1/release">
        <Page />
      </PageFrame>,
    );
    expect(container.firstElementChild?.classList.contains('page-enter')).toBe(false);
  });
});
