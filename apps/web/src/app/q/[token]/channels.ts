import type { QrPublic } from '@/lib/api-assets';

export type Lang = 'en' | 'th';

export const Q = {
  en: {
    belongs: (s: string) => `This vehicle belongs to ${s}.`,
    renting: 'Renting this vehicle?',
    problem: 'Problem, flat tyre or accident? Message the shop — we come to you.',
    noContact: 'Please contact the shop where you rented it.',
    typeCode: (c: string) => `On LINE, please type the vehicle code ${c} in your message.`,
    typeCodeIg: (c: string) => `On Instagram, please include the vehicle code ${c}.`,
    wantRent: 'Want to rent one?',
    book: 'Book online →',
    visit: 'Visit the shop or message us on any channel above.',
    visitOnly: 'Visit the shop to rent one.',
    staff: 'Staff sign in',
    msg: (c: string) => `About vehicle ${c}: `,
    call: 'Call',
  },
  th: {
    belongs: (s: string) => `รถคันนี้เป็นของร้าน ${s}`,
    renting: 'กำลังเช่ารถคันนี้อยู่?',
    problem: 'รถมีปัญหา ยางแบน หรืออุบัติเหตุ? ทักร้านได้เลย เราไปหาคุณ',
    noContact: 'กรุณาติดต่อร้านที่คุณเช่า',
    typeCode: (c: string) => `ทาง LINE กรุณาพิมพ์รหัสรถ ${c} ในข้อความ`,
    typeCodeIg: (c: string) => `ทาง Instagram กรุณาบอกรหัสรถ ${c}`,
    wantRent: 'อยากเช่าบ้าง?',
    book: 'จองออนไลน์ →',
    visit: 'แวะมาที่ร้าน หรือทักช่องทางไหนด้านบนก็ได้',
    visitOnly: 'แวะมาที่ร้านได้เลย',
    staff: 'พนักงานเข้าระบบ',
    msg: (c: string) => `เรื่องรถ ${c} `,
    call: 'โทร',
  },
} as const;

type Channel = { key: 'line' | 'wa' | 'tel' | 'msg' | 'ig'; label: string; href: string; prefilled: boolean };

/**
 * ช่องทางติดต่อร้าน 5 ช่อง (ช่วง 5 · mock sign ท้ายไฟล์) · ร้านใส่เฉพาะช่องที่มี
 * เรียงตามภาษาเครื่อง: ไทย → LINE ก่อน · อังกฤษ → WhatsApp ก่อน · ข้อความเปิดมาพร้อมรหัสรถ (WhatsApp · LINE Official Account · Messenger)
 */
export function channels(info: QrPublic, lang: Lang): Channel[] {
  // ไม่มีรหัสรถ (เช่น สัญญามีแต่อุปกรณ์) = ไม่ใส่ข้อความเปิด
  const text = info.code ? Q[lang].msg(info.code) : '';
  const q = (k: string) => (text ? `${k}${encodeURIComponent(text)}` : '');
  const wa = (info.contactWhatsapp ?? '').replace(/\D/g, '');
  const tel = (info.contactPhone ?? info.contactWhatsapp ?? '').replace(/[^\d+]/g, '');
  const line = (info.contactLine ?? '').trim();
  const out: Channel[] = [];
  if (line) {
    const oa = line.startsWith('@');
    out.push({ key: 'line', label: 'LINE', href:
        oa && text
          ? `https://line.me/R/oaMessage/${encodeURIComponent(line)}/${q('?')}`
          : oa
            ? `https://line.me/R/ti/p/${encodeURIComponent(line)}`
            : `https://line.me/ti/p/~${encodeURIComponent(line)}`,
      prefilled: oa && !!text,
    });
  }
  if (wa.length >= 8) out.push({ key: 'wa', label: 'WhatsApp', href: `https://wa.me/${wa}${q('?text=')}`, prefilled: !!text });
  if (tel.length >= 8) out.push({ key: 'tel', label: `${Q[lang].call} ${info.contactPhone ?? info.contactWhatsapp}`, href: `tel:${tel}`, prefilled: false });
  if (info.contactMessenger) out.push({ key: 'msg', label: 'Messenger', href: `https://m.me/${encodeURIComponent(info.contactMessenger)}${q('?text=')}`, prefilled: !!text });
  if (info.contactInstagram) out.push({ key: 'ig', label: 'Instagram', href: `https://ig.me/m/${encodeURIComponent(info.contactInstagram)}`, prefilled: false });
  const order: Channel['key'][] = lang === 'th' ? ['line', 'wa', 'tel', 'msg', 'ig'] : ['wa', 'line', 'tel', 'msg', 'ig'];
  return out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
}
