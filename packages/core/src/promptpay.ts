import type { Minor } from './money.ts';

/**
 * B6 · QR PromptPay (มาตรฐาน EMVCo / Thai QR Payment) สร้างในระบบเอง ไม่ผ่านบริการภายนอก (Q5)
 * รองรับ PromptPay เบอร์มือถือ (10 หลัก) · เลขประจำตัวผู้เสียภาษี/บัตรประชาชน (13 หลัก) · e-Wallet (15 หลัก)
 * มียอดเงิน = QR แบบ dynamic (01 = 12) · อ้างอิงใส่ใน Additional Data (62 · 05 Reference Label)
 */
const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`;

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) · ตัวตรวจท้าย payload (tag 63) */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export type PromptPayKind = 'mobile' | 'tax_id' | 'ewallet';

export function promptPayTarget(id: string): { kind: PromptPayKind; value: string } | null {
  const d = id.replace(/[^0-9]/g, '');
  if (d.length === 10 && d.startsWith('0')) return { kind: 'mobile', value: `0066${d.slice(1)}` };
  if (d.length === 13) return { kind: 'tax_id', value: d };
  if (d.length === 15) return { kind: 'ewallet', value: d };
  return null;
}

export function promptPayPayload(id: string, amount: Minor | null, reference?: string | null): string {
  const t = promptPayTarget(id);
  if (!t) throw new Error('invalid PromptPay id');
  const sub = t.kind === 'mobile' ? '01' : t.kind === 'tax_id' ? '02' : '03';
  const ref = (reference ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25);
  let p =
    tlv('00', '01') +
    tlv('01', amount !== null ? '12' : '11') +
    tlv('29', tlv('00', 'A000000677010111') + tlv(sub, t.value)) +
    tlv('53', '764') +
    (amount !== null ? tlv('54', (amount / 100).toFixed(2)) : '') +
    tlv('58', 'TH') +
    (ref ? tlv('62', tlv('05', ref)) : '');
  p += '6304';
  return p + crc16(p);
}

/** เลขอ้างอิงจากเลขบิล (ตัดขีด) เช่น SV-2569-11-0003 → SV2569110003 */
export function invoiceReference(number: string): string {
  return number.replace(/[^A-Za-z0-9]/g, '');
}

/** แสดงเลข PromptPay แบบปิดบางส่วน */
export function maskPromptPay(id: string): string {
  const d = id.replace(/[^0-9]/g, '');
  return d.length <= 4 ? d : `${'x'.repeat(d.length - 4)}${d.slice(-4)}`;
}
