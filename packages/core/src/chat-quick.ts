/**
 * ปุ่มด่วนในแชต (ADR 0003 · mock inbox) · ฟังก์ชันล้วน ไม่เรียกบริการภายนอก
 * ระบบเติมข้อความลงช่องพิมพ์ให้ พนักงานอ่าน/แก้ แล้วกดส่งเอง (ไม่ส่งอัตโนมัติ)
 * ลูกค้าต่างชาติได้ข้อความอังกฤษเลย (ไม่เสียโควตาแปล) · ลูกค้าไทยได้ภาษาไทย
 * ไม่ใส่ข้อมูลส่วนตัวของลูกค้า (เบอร์ พาสปอร์ต) ในข้อความ · มีแค่ชื่อเล่นที่ลูกค้าตั้งในแชตอยู่แล้ว
 */

export type QuickLang = 'th' | 'en';
export type QuickKey = 'bill' | 'return' | 'location' | 'prices';

export interface QuickReply {
  key: QuickKey;
  label: string;
  text: string;
}

export interface QuickInput {
  lang: QuickLang;
  shopName: string;
  timezone: string;
  /** ตำแหน่งร้าน (ตั้งค่า › ข้อมูลร้าน) · ไม่มีทั้งคู่ = ไม่มีปุ่ม */
  shopAddress: string | null;
  mapUrl: string | null;
  /** สัญญาที่ผูกกับแชตนี้ (ยังไม่ยกเลิก) */
  rental: { status: string; vehicles: string[]; dueAt: Date; returnedAt: Date | null } | null;
  /** บิลของสัญญา/ลูกค้า (หน่วยสตางค์) · ไม่มีรายการ = ไม่มีปุ่ม */
  bill: { lines: Array<{ label: string; amount: number; kind?: string }>; total: number; paid: number; refunded: number } | null;
  /** ราคาต่อวันของรถที่ว่างตอนนี้ (หน่วยสตางค์) · ใช้เมื่อแชตยังไม่ผูกสัญญา */
  prices: Array<{ name: string; pricePerDay: number; available: number }>;
}

/** ชื่อปุ่ม (พนักงานเห็น จึงเป็นไทยเสมอ) */
const LABEL: Record<QuickKey, string> = { bill: 'ส่งยอดบิล', return: 'แจ้งเวลาคืนรถ', location: 'ตำแหน่งร้าน', prices: 'รถว่าง + ราคา' };

/** ชื่อรายการบิลภาษาอังกฤษตามชนิด (รายการที่ระบบสร้างเป็นภาษาไทย) */
const KIND_EN: Record<string, string> = { rental: 'Rental', extension: 'Extension', late_fee: 'Late return fee', fuel: 'Fuel', damage: 'Damage', gear: 'Gear', discount: 'Discount', cancel: 'Cancellation fee', other: 'Other' };
const THAI_CHAR = /[ก-ฺเ-๎]/;

/** รายการบิลสำหรับลูกค้าต่างชาติ: แปลงหน่วยไทยที่ระบบใส่ (วัน/ชม.) · ยังมีภาษาไทย = ใช้ชื่อตามชนิดรายการ */
export function billLabelEn(label: string, kind?: string): string {
  const t = label.replace(/(\d+)\s*วัน/g, (_, n: string) => `${n} day${n === '1' ? '' : 's'}`).replace(/(\d+)\s*ชม\./g, (_, n: string) => `${n} hr${n === '1' ? '' : 's'}`);
  if (!THAI_CHAR.test(t)) return t;
  return KIND_EN[kind ?? ''] ?? 'Item';
}

/** สตางค์ → ข้อความเงิน · ไทย "฿1,250" · อังกฤษ "THB 1,250" */
export function quickMoney(minor: number, lang: QuickLang): string {
  const n = (minor / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return lang === 'th' ? `฿${n}` : `THB ${n}`;
}

function when(d: Date, tz: string, lang: QuickLang): string {
  return d.toLocaleString(lang === 'th' ? 'th-TH' : 'en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** บรรทัดเดียว ไม่เกิน n ตัว (ชื่อร้าน/รายการบิลที่ร้านพิมพ์เอง) */
const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return [...t].length > n ? `${[...t].slice(0, n - 1).join('')}…` : t;
};

export function chatQuickReplies(input: QuickInput): QuickReply[] {
  const { lang } = input;
  const shop = clip(input.shopName, 60);
  const out: QuickReply[] = [];

  const b = input.bill;
  if (b && b.lines.length > 0) {
    const balance = b.total - b.paid + b.refunded;
    const rows = b.lines.slice(0, 12).map((l) => `• ${clip(lang === 'en' ? billLabelEn(l.label, l.kind) : l.label, 60)}  ${quickMoney(l.amount, lang)}`);
    if (b.lines.length > 12) rows.push(lang === 'th' ? `• และอีก ${b.lines.length - 12} รายการ` : `• and ${b.lines.length - 12} more`);
    const tail =
      lang === 'th'
        ? [`รวม ${quickMoney(b.total, lang)}`, b.paid > 0 ? `จ่ายแล้ว ${quickMoney(b.paid - b.refunded, lang)}` : null, balance > 0 ? `ค้างชำระ ${quickMoney(balance, lang)} · ชำระที่ร้านได้เลย` : 'ชำระครบแล้ว ขอบคุณค่ะ']
        : [`Total ${quickMoney(b.total, lang)}`, b.paid > 0 ? `Paid ${quickMoney(b.paid - b.refunded, lang)}` : null, balance > 0 ? `Balance due ${quickMoney(balance, lang)} · you can pay at the shop.` : 'Fully paid, thank you!'];
    const head = lang === 'th' ? `ยอดบิลจาก ${shop}` : `Your bill from ${shop}`;
    out.push({ key: 'bill', label: LABEL.bill, text: [head, ...rows, ...tail.filter(Boolean)].join('\n') });
  }

  const r = input.rental;
  if (r && r.status === 'active' && !r.returnedAt) {
    const vehicles = r.vehicles.map((v) => clip(v, 40)).filter(Boolean).join(', ');
    const due = when(r.dueAt, input.timezone, lang);
    out.push({
      key: 'return',
      label: LABEL.return,
      text:
        lang === 'th'
          ? `แจ้งจาก ${shop}: กรุณาคืน${vehicles ? ` ${vehicles}` : 'รถ'} ภายใน ${due}\nถ้าต้องการต่อวัน ตอบในแชตนี้ได้เลยค่ะ`
          : `Reminder from ${shop}: please return${vehicles ? ` ${vehicles}` : ' the vehicle'} by ${due}.\nNeed more days? Just reply here.`,
    });
  }

  if (input.shopAddress || input.mapUrl) {
    const lines = [lang === 'th' ? `ที่ตั้งร้าน ${shop}` : `${shop} location`, input.shopAddress ? clip(input.shopAddress, 200) : null, input.mapUrl].filter(Boolean);
    out.push({ key: 'location', label: LABEL.location, text: lines.join('\n') });
  }

  if (!r) {
    const avail = input.prices.filter((p) => p.available > 0).slice(0, 10);
    if (avail.length > 0) {
      const rows = avail.map((p) => `• ${clip(p.name, 40)}  ${quickMoney(p.pricePerDay, lang)}${lang === 'th' ? '/วัน' : '/day'}`);
      out.push({
        key: 'prices',
        label: LABEL.prices,
        text: lang === 'th' ? [`รถที่ว่างตอนนี้ที่ ${shop}`, ...rows, 'จองหรือมารับที่ร้านได้เลยค่ะ'].join('\n') : [`Available now at ${shop}`, ...rows, 'Reply here to book, or come by the shop.'].join('\n'),
      });
    }
  }
  return out;
}
