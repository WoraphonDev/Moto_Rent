import type { HelpArticle, HelpScreen } from './types';

/** ตัดช่องว่าง/ตัวพิมพ์ใหญ่เล็ก/เครื่องหมาย ให้ "ต่อ เวลา" เจอ "ต่อเวลา" */
function norm(s: string): string {
  return s.toLowerCase().replace(/[\s\-·.,()/"'“”]+/g, '');
}

/**
 * ค้นบทความในเครื่อง (ไม่ส่งคำค้นออกนอกระบบ)
 * ทุกคำที่พิมพ์ (คั่นด้วยช่องว่าง) ต้องเจอในหัวข้อ/สรุป/ขั้น/ข้อควรรู้/คำค้น · หัวข้อตรงขึ้นก่อน
 */
export function searchHelp(articles: readonly HelpArticle[], query: string): HelpArticle[] {
  const words = query.split(/\s+/).map(norm).filter(Boolean);
  if (!words.length) return [];
  const scored: Array<{ a: HelpArticle; score: number }> = [];
  for (const a of articles) {
    const title = norm(a.title);
    const head = norm([a.title, a.summary, ...(a.keywords ?? [])].join(' '));
    const body = norm([...a.steps, ...(a.notes ?? [])].join(' '));
    if (!words.every((w) => head.includes(w) || body.includes(w))) continue;
    const score = words.reduce((s, w) => s + (title.includes(w) ? 3 : head.includes(w) ? 2 : 1), 0);
    scored.push({ a, score });
  }
  return scored.sort((x, y) => y.score - x.score).map((x) => x.a);
}

/**
 * บทความของหน้าที่กดปุ่ม ? · เรื่องที่หน้านี้เป็นหน้าหลัก (screens[0]) ขึ้นก่อน แล้วเรียงตามลำดับใน HELP_ARTICLES
 * เช่น หน้าสัญญา: รับคืน → ต่อเวลา → ยกเลิก → มัดจำ
 */
export function articlesFor(articles: readonly HelpArticle[], screen: HelpScreen): HelpArticle[] {
  const list = articles.filter((a) => a.screens?.includes(screen));
  const primary = (a: HelpArticle) => (a.screens![0] === screen ? 0 : 1);
  return list.map((a, i) => ({ a, i })).sort((x, y) => primary(x.a) - primary(y.a) || x.i - y.i).map((x) => x.a);
}

/** คำค้นที่มีตัวอักษรจริง (พิมพ์แค่เครื่องหมาย = ยังไม่ค้น) */
export function hasQuery(query: string): boolean {
  return query.split(/\s+/).some((w) => norm(w).length > 0);
}
