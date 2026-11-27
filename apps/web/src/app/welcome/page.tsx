'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useSupportContact } from '@/components/legal-doc';
import styles from './welcome.module.css';

/**
 * PUB-01 · หน้าแรกสำหรับขาย (mock `docs/ui-redesign/mocks/landing-mock.html` · เจ้าของอนุมัติ 27 พ.ย. 2569)
 * แสดงที่ `/` เมื่อยังไม่เข้าระบบ (proxy.ts) · ราคาอยู่ที่หน้านี้ ไม่อยู่หน้าสมัคร
 * ทุกข้อความเป็นความสามารถที่ระบบมีจริง · ไม่มีรีวิว/ยอดผู้ใช้ที่แต่งขึ้น · ตัวเลขในภาพหน้าจอ = ข้อมูลตัวอย่าง
 */

/** ประโยคร้านต้นแบบ (เจ้าของอนุญาต 27 พ.ย. 2569) · ปิดได้ที่ค่านี้ที่เดียว */
const SHOW_ORIGIN = true;
/** ค่าบริการต่อคันที่ปล่อยจริง (บาท) · ตรงกับ ADR 0002 (600 สตางค์) */
const PRICE_PER_RELEASE = 6;

type IconName = 'check' | 'wallet' | 'phone' | 'lock' | 'globe' | 'eye' | 'trash' | 'key' | 'cam' | 'pin';
const ICONS: Record<IconName, ReactNode> = {
  check: <path d="M5 12l5 5 9-10" strokeWidth={2.4} />,
  wallet: <><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M16 12h2M3 9h18" /></>,
  phone: <><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 18h2" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8 11V8a4 4 0 018 0v3" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" /></>,
  eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  key: <><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3" /></>,
  cam: <><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
  pin: <><path d="M12 21s-7-6.2-7-12a7 7 0 0114 0c0 5.8-7 12-7 12z" /><circle cx="12" cy="9" r="2.5" /></>,
};
function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={`${styles.ic} ${className ?? ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}
function Ticks({ items }: { items: string[] }) {
  return (
    <ul className={styles.ticks}>
      {items.map((t) => (
        <li key={t}>
          <Icon name="check" />
          {t}
        </li>
      ))}
    </ul>
  );
}

const TRUST: Array<[IconName, string, string]> = [
  ['wallet', 'ไม่มีค่ารายเดือน', '6 บาทต่อคันที่ปล่อยจริง'],
  ['phone', 'มือถือ แท็บเล็ต คอม', 'เปิดในเบราว์เซอร์ได้เลย'],
  ['lock', 'ข้อมูลแต่ละร้านแยกกัน', 'ร้านอื่นมองไม่เห็นข้อมูลของคุณ'],
  ['globe', 'ลูกค้าต่างชาติก็สะดวก', 'สัญญาและแชตภาษาอังกฤษ'],
];

const PAINS: Array<[string, string]> = [
  ['รถคืนมามีรอย แต่ไม่มีรูปตอนปล่อย เถียงกับลูกค้าไม่ได้', 'ปล่อยรถไม่ได้ถ้ารูปไม่ครบ 5 มุม และเทียบรูปตอนรับคืนได้ทันที'],
  ['ปิดร้านแล้วเงินสดในลิ้นชักไม่ตรง ไม่รู้ว่าขาดตอนไหน', 'ระบบคำนวณเงินที่ควรมีของทุกกะ ยอดไม่ตรงต้องเขียนเหตุผล'],
  ['พาสปอร์ตลูกค้ากองรวมกัน คืนผิดเล่ม หรือหาไม่เจอ', 'รู้ว่าพาสปอร์ตแต่ละเล่มอยู่ช่องไหน และคืนให้ถูกคนทุกครั้ง'],
];

const SAFE: Array<[IconName, string, string]> = [
  ['lock', 'แยกข้อมูลรายร้าน', 'ข้อมูลของแต่ละร้านแยกกันตั้งแต่ฐานข้อมูล ร้านอื่นเข้าถึงไม่ได้'],
  ['eye', 'ทีมผู้ให้บริการไม่เห็น', 'เฉพาะคนในร้านตามสิทธิ์ที่เจ้าของกำหนด เห็นข้อมูลลูกค้าและพาสปอร์ต'],
  ['trash', 'ลบรูปพาสปอร์ตเอง', 'รูปพาสปอร์ตถูกลบอัตโนมัติหลังคืนรถ 30 วัน ไม่ค้างในระบบ'],
  ['key', 'ยืนยันตัวตน 2 ชั้น', 'เจ้าของอนุมัติเครื่องของพนักงานแต่ละคนเอง และทุกการแก้ไขมีประวัติ'],
];

const STEPS: Array<[string, string, string]> = [
  ['สมัครร้าน', 'ตั้งชื่อร้านและบัญชีเจ้าของ เครื่องแรกใช้ได้ทันที', 'ประมาณ 2 นาที'],
  ['ใส่รถและราคา', 'เพิ่มประเภทรถ ราคาต่อวัน แล้วพิมพ์สติกเกอร์ QR ติดรถทุกคัน', 'ตามจำนวนรถ'],
  ['ชวนพนักงาน', 'ส่งลิงก์เชิญ อนุมัติเครื่องของแต่ละคน แล้วเริ่มปล่อยรถได้เลย', 'ใช้ได้ทันที'],
];

const FAQ: Array<[string, string]> = [
  ['ต้องเสียเงินก่อนไหม', 'ไม่ต้อง สมัครและตั้งร้านได้ฟรี ค่าบริการคิดเฉพาะรถที่ปล่อยออกจริง คันละ 6 บาท รวมเป็นบิลเดียวตอนสิ้นเดือน'],
  ['ร้านยังยึดพาสปอร์ตได้เหมือนเดิมไหม', 'ได้ ระบบรองรับมัดจำแบบพาสปอร์ต เงินสด หรือไม่มัดจำ และบันทึกว่าพาสปอร์ตอยู่ช่องไหน'],
  ['เน็ตหลุดระหว่างปล่อยรถทำอย่างไร', 'รูปและการปล่อยรถเก็บไว้ในเครื่องก่อน ขึ้นป้าย “รอส่ง” เมื่อเน็ตกลับมาระบบจะส่งให้เอง'],
  ['ต้องซื้อเครื่องหรือติดตั้งแอปไหม', 'ไม่ต้อง ใช้มือถือ แท็บเล็ต หรือคอมที่ร้านมีอยู่ เปิดผ่านเบราว์เซอร์ได้เลย'],
  ['ใครเห็นข้อมูลลูกค้าของร้าน', 'เฉพาะคนในร้านตามสิทธิ์ที่เจ้าของกำหนด ทีมผู้ให้บริการไม่เห็นข้อมูลลูกค้าหรือพาสปอร์ต'],
];

const baht = (n: number) => `฿${n.toLocaleString('en-US')}`;

export default function WelcomePage() {
  const contact = useSupportContact();
  const [rentals, setRentals] = useState(150);
  const monthly = rentals * PRICE_PER_RELEASE;

  return (
    <div className={styles.page}>
      <header className={styles.nav}>
        <div className={`${styles.wrap} ${styles.navIn}`}>
          <a className={styles.brand} href="#top" aria-label="Motocycle หน้าแรก">
            <span className="sun" aria-hidden="true" />
            <span>
              <b>Motocycle</b>
              <small>ระบบหลังร้านสำหรับร้านเช่ารถ</small>
            </span>
          </a>
          <nav className={styles.navLinks} aria-label="เมนู">
            <a href="#features">ฟีเจอร์</a>
            <a href="#price">ราคา</a>
            <a href="#safe">ความปลอดภัย</a>
            <a href="#faq">คำถาม</a>
          </nav>
          <span className={styles.sp} />
          <Link className={styles.login} href="/login">
            เข้าสู่ระบบ
          </Link>
          <Link className={`${styles.btn} ${styles.btnPrimary} ${styles.btnSm}`} href="/signup">
            เริ่มใช้งาน
          </Link>
        </div>
      </header>

      <main id="top">
        {/* 1 · hero */}
        <section className={styles.hero}>
          <div className={`${styles.wrap} ${styles.heroIn}`}>
            <div>
              <span className={styles.eyebrow}>
                <i />
                สำหรับร้านเช่ามอเตอร์ไซค์ ATV และอุปกรณ์ ที่มีพนักงาน
              </span>
              <h1 className={styles.h1}>
                <span className={styles.nw}>คุมร้านเช่าได้</span> <em className={styles.nw}>ทุกคัน ทุกบาท</em>
                <br />
                <span className={styles.nw}>แม้คุณไม่อยู่ร้าน</span>
              </h1>
              <p className={styles.lead}>พนักงานปล่อยรถด้วยมือถือ พร้อมรูปสภาพรถครบทุกมุมและมัดจำ ส่วนคุณเห็นรถที่ออก เงินสดที่ควรมี และพาสปอร์ตในลิ้นชัก ได้ทันทีจากที่ไหนก็ได้</p>
              <div className={styles.ctas}>
                <Link className={`${styles.btn} ${styles.btnAccent}`} href="/signup">
                  เริ่มใช้งาน · ไม่มีค่ารายเดือน
                </Link>
                <a className={`${styles.btn} ${styles.btnGhostW}`} href="#features">
                  ดูว่าระบบทำอะไรได้
                </a>
              </div>
              <ul className={styles.heroTicks}>
                {['สมัครเองใน 2 นาที', 'ไม่ต้องติดตั้งแอป', 'จ่ายเฉพาะคันที่ปล่อยจริง'].map((t) => (
                  <li key={t}>
                    <Icon name="check" />
                    {t}
                  </li>
                ))}
              </ul>
              {SHOW_ORIGIN && (
                <p className={styles.origin}>
                  <Icon name="pin" />
                  ออกแบบและทดสอบร่วมกับร้านเช่ารถจริงบนเกาะเต่า
                </p>
              )}
            </div>
            <HeroShots />
          </div>
        </section>

        {/* 2 · จุดเด่น (ข้อเท็จจริงของระบบ) */}
        <section className={styles.trust} aria-label="จุดเด่น">
          <div className={`${styles.wrap} ${styles.trustIn}`}>
            {TRUST.map(([ic, t, d]) => (
              <div key={t}>
                <Icon name={ic} />
                <span>
                  <b>{t}</b>
                  {d}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 3 · ปัญหา → ผล */}
        <section className={styles.sec}>
          <div className={styles.wrap}>
            <SecHead kicker="ทำไมต้องมีระบบ" title="เงินของร้านเช่ารั่วตรงไหน" sub="3 เรื่องที่เจ้าของร้านเสียเงินบ่อยที่สุดตอนไม่อยู่หน้าร้าน และระบบนี้ปิดให้ทุกเรื่อง" />
            <div className={styles.pains}>
              {PAINS.map(([before, after]) => (
                <div key={before} className={styles.pain}>
                  <div className={styles.before}>
                    <small>ก่อน</small>
                    <p>{before}</p>
                  </div>
                  <div className={styles.after}>
                    <small>หลังใช้ระบบ</small>
                    <p>{after}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 4 · ฟีเจอร์ */}
        <section className={`${styles.sec} ${styles.secTight}`} id="features">
          <div className={styles.wrap}>
            <SecHead kicker="ระบบทำอะไรได้" title="ทุกขั้นของร้านเช่า อยู่ในมือถือเครื่องเดียว" />

            <div className={styles.feat}>
              <div className={styles.copy}>
                <span className={styles.kicker}>ปล่อยรถ</span>
                <h3>ปล่อยรถได้ในไม่กี่นาที พร้อมหลักฐานครบ</h3>
                <p>พนักงานสแกน QR ที่รถ ถ่ายรูปตามมุมที่ระบบบอก เลือกมัดจำ แล้วให้ลูกค้าเซ็นบนมือถือ</p>
                <Ticks items={['บังคับรูปครบ 5 มุม รวมเลขไมล์', 'เน็ตหลุดก็ทำต่อได้ ระบบส่งให้เองเมื่อเน็ตกลับมา', 'ลูกค้าต่างชาติอ่านและเซ็นสัญญาเป็นภาษาอังกฤษ']} />
              </div>
              <div className={styles.art}>
                <div className={styles.mini}>
                  <div className={styles.mh}>
                    <Icon name="cam" className={styles.icBlue} />
                    <b>รูปตอนปล่อยรถ C-02</b>
                    <span className={`${styles.badge} ${styles.bOk}`}>ครบ 5/5</span>
                  </div>
                  <div className={styles.slotbox}>
                    {['หน้า', 'ขวา', 'ซ้าย', 'หลัง', 'ไมล์'].map((s) => (
                      <span key={s} className={`${styles.slot} ${styles.slotOk}`}>
                        {s}
                      </span>
                    ))}
                  </div>
                  <div className={styles.row}>
                    <span>
                      มัดจำ<small>พาสปอร์ต · ช่อง B3</small>
                    </span>
                    <span className={styles.sp} />
                    <span className={`${styles.badge} ${styles.bInfo}`}>เซ็นแล้ว</span>
                  </div>
                </div>
              </div>
            </div>

            <div className={`${styles.feat} ${styles.rev}`}>
              <div className={styles.copy}>
                <span className={styles.kicker}>หน้าจอเจ้าของ</span>
                <h3>รู้ทุกอย่างของร้าน โดยไม่ต้องโทรถาม</h3>
                <p>เปิดดูจากมือถือได้ทุกที่ ว่ารถอยู่ไหน เงินสดในลิ้นชักควรเป็นเท่าไหร่ และพาสปอร์ตเล่มไหนอยู่ช่องไหน</p>
                <Ticks items={['รถเลยกำหนดขึ้นเตือนทันที', 'นับรถเช้า–เย็นด้วยการสแกน คันที่หายไม่มีสัญญาก็รู้', 'ทุกตัวเลขกดดูที่มาได้']} />
              </div>
              <div className={`${styles.art} ${styles.artY}`}>
                <div className={styles.mini}>
                  <div className={styles.mh}>
                    <b>พาสปอร์ตในลิ้นชัก</b>
                    <span className={`${styles.badge} ${styles.bWarn}`}>6 เล่ม</span>
                  </div>
                  <div className={styles.drawer}>
                    {[['A1', 'Becker'], ['A2', 'Larsen'], ['A3', ''], ['A4', 'Rossi'], ['B1', 'Kim'], ['B2', ''], ['B3', 'Cohen'], ['B4', 'Walker']].map(([slot, who]) => (
                      <span key={slot} className={`${styles.dr} ${who ? styles.drFull : ''}`}>
                        <b>{slot}</b>
                        {who || 'ว่าง'}
                      </span>
                    ))}
                  </div>
                  <div className={styles.row}>
                    <span>
                      รถออกตอนนี้<small>จาก 16 คัน</small>
                    </span>
                    <span className={styles.sp} />
                    <span className={styles.num} style={{ fontSize: 20 }}>
                      9 คัน
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.feat}>
              <div className={styles.copy}>
                <span className={styles.kicker}>ใหม่ · แชตลูกค้า</span>
                <h3>แชต LINE และ Messenger รวมที่เดียว แปลไทย–อังกฤษให้</h3>
                <p>ทุกข้อความจากลูกค้าเข้ากล่องเดียว ผูกกับสัญญาและรถคันนั้นให้เอง พนักงานพิมพ์ไทย ระบบร่างอังกฤษให้ส่ง</p>
                <Ticks items={['เห็นว่าแชตไหนยังไม่มีใครตอบ', 'แปลข้อความลูกค้าต่างชาติเป็นไทย', 'เชื่อมบัญชีของร้านเอง ไม่มีค่ารายเดือนเพิ่ม']} />
              </div>
              <div className={styles.art}>
                <div className={styles.mini}>
                  <div className={styles.mh}>
                    <span className={`${styles.ch} ${styles.chM}`} aria-hidden="true">
                      M
                    </span>
                    <b>Lukas Becker</b>
                    <span className={`${styles.badge} ${styles.bDanger}`}>เลย 1:20 ชม.</span>
                  </div>
                  <div className={styles.chat}>
                    <div className={styles.bub}>
                      Can I bring the scooter back at 8pm?<small>แปล: เอารถไปคืนตอน 2 ทุ่มได้ไหม</small>
                    </div>
                    <div className={`${styles.bub} ${styles.bubOut}`}>
                      Sure, see you at 8pm 👍<small>พิมพ์ไว้ว่า: ได้ครับ เจอกัน 2 ทุ่ม</small>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className={`${styles.feat} ${styles.rev}`}>
              <div className={styles.copy}>
                <span className={styles.kicker}>ปิดยอด</span>
                <h3>ปิดยอดเงินสดรายกะ จบ ไม่ต้องนั่งไล่บิล</h3>
                <p>ระบบรวมค่าเช่าเงินสด มัดจำรับ และมัดจำคืน ของแต่ละกะให้ พนักงานนับเงินจริงแล้วกรอก ยอดต่างจะเห็นทันที</p>
                <Ticks items={['ยอดไม่ตรงต้องเขียนเหตุผล', 'ส่งแล้วแก้ไม่ได้ เจ้าของเปิดใหม่ได้คนเดียว', 'เงินเข้าแยกเงินสด PromptPay บัตร และโอน']} />
              </div>
              <div className={`${styles.art} ${styles.artY}`}>
                <div className={styles.mini}>
                  <div className={styles.mh}>
                    <b>ปิดกะเย็น · นิด</b>
                    <span className={`${styles.badge} ${styles.bWarn}`}>ต่าง −100</span>
                  </div>
                  <div className={styles.cashbig}>
                    <small>เงินสดที่ควรมี</small>
                    <b className={styles.num}>฿4,750</b>
                  </div>
                  <div className={styles.row}>
                    <span>นับได้จริง</span>
                    <span className={styles.sp} />
                    <span className={styles.num}>฿4,650</span>
                  </div>
                  <div className={styles.row}>
                    <span>
                      เหตุผล<small>ทอนเงินลูกค้าเกิน</small>
                    </span>
                    <span className={styles.sp} />
                    <span className={`${styles.badge} ${styles.bInfo}`}>ส่งแล้ว</span>
                  </div>
                </div>
              </div>
            </div>
            <p className={styles.sampleNote}>ภาพหน้าจอใช้ข้อมูลตัวอย่าง</p>
          </div>
        </section>

        {/* 5 · ราคา */}
        <section className={`${styles.sec} ${styles.white}`} id="price">
          <div className={styles.wrap}>
            <SecHead kicker="ราคา" title="จ่ายเฉพาะตอนร้านมีรายได้" sub="ไม่มีค่ารายเดือน ไม่มีค่าแรกเข้า เดือนไหนไม่มีลูกค้า ก็ไม่มีบิล" />
            <div className={styles.price}>
              <div className={styles.priceL}>
                <small>ราคาเดียว ทุกฟีเจอร์</small>
                <div className={styles.big} aria-label={`${PRICE_PER_RELEASE} บาท`}>
                  {PRICE_PER_RELEASE}
                  <span>บาท</span>
                </div>
                <p>ต่อรถ 1 คันที่ปล่อยออกจริง</p>
                <ul>
                  {['ต่อเวลาเช่าไม่คิดเพิ่ม', 'ยกเลิกภายใน 15 นาทีหลังปล่อย ไม่คิด', 'พนักงานและเครื่องไม่จำกัด', 'สิ้นเดือนรวมบิลเดียว จ่ายด้วย PromptPay'].map((t) => (
                    <li key={t}>
                      <Icon name="check" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className={styles.priceR}>
                <h3>ลองคิดค่าบริการของร้านคุณ</h3>
                <p>เลื่อนตามจำนวนครั้งที่ปล่อยรถต่อเดือน</p>
                <div className={styles.calc}>
                  <label htmlFor="w-rent">
                    ปล่อยรถต่อเดือน <b>{rentals} ครั้ง</b>
                  </label>
                  <input id="w-rent" type="range" min={10} max={600} step={10} value={rentals} onChange={(e) => setRentals(Number(e.target.value))} aria-describedby="w-sum" />
                  <div className={styles.scale} aria-hidden="true">
                    <span>10</span>
                    <span>600</span>
                  </div>
                </div>
                <div className={styles.total} id="w-sum" aria-live="polite">
                  <b className={styles.num}>{baht(monthly)}</b>
                  <span>ต่อเดือน</span>
                  <span className={styles.per}>เฉลี่ยวันละ {baht(Math.round(monthly / 30))} · คิดเฉพาะคันที่ปล่อยจริง</span>
                </div>
                <Link className={`${styles.btn} ${styles.btnPrimary} ${styles.btnBlock}`} href="/signup">
                  เริ่มใช้งาน
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* 6 · ความปลอดภัย */}
        <section className={`${styles.sec} ${styles.white} ${styles.secTight}`} id="safe">
          <div className={styles.wrap}>
            <SecHead kicker="ข้อมูลลูกค้าปลอดภัย" title="พาสปอร์ตและข้อมูลลูกค้า ดูแลตาม PDPA" />
            <div className={styles.safeGrid}>
              {SAFE.map(([ic, t, d]) => (
                <div key={t} className={styles.safeCard}>
                  <span className={styles.icWrap}>
                    <Icon name={ic} />
                  </span>
                  <h3>{t}</h3>
                  <p>{d}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 7 · ขั้นตอน */}
        <section className={styles.sec}>
          <div className={styles.wrap}>
            <SecHead kicker="เริ่มใช้งาน" title="เปิดใช้ได้ภายในวันเดียว" />
            <ol className={styles.steps}>
              {STEPS.map(([t, d, time], i) => (
                <li key={t} className={styles.step}>
                  <span className={styles.n}>{i + 1}</span>
                  <h3>{t}</h3>
                  <p>{d}</p>
                  <span className={styles.time}>{time}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 8 · คำถาม */}
        <section className={`${styles.sec} ${styles.white}`} id="faq">
          <div className={styles.wrap}>
            <SecHead kicker="คำถามที่พบบ่อย" title="ก่อนเริ่มใช้งาน" />
            <div className={styles.faq}>
              {FAQ.map(([q, a], i) => (
                <details key={q} open={i === 0}>
                  <summary>{q}</summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* 9 · ปิดท้าย */}
        <section className={`${styles.sec} ${styles.final}`}>
          <div className={styles.wrap}>
            <h2>เริ่มคุมร้านได้ตั้งแต่วันนี้</h2>
            <p>สมัครฟรี จ่ายเฉพาะคันที่ปล่อยจริง</p>
            <div className={`${styles.ctas} ${styles.center}`}>
              <Link className={`${styles.btn} ${styles.btnAccent}`} href="/signup">
                เริ่มใช้งาน
              </Link>
              <Link className={`${styles.btn} ${styles.btnGhostW}`} href="/login">
                มีบัญชีแล้ว · เข้าสู่ระบบ
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.foot}>
        <div className={`${styles.wrap} ${styles.footIn}`}>
          <span className={styles.brand}>
            {/* พื้นกรมท่า: ใช้แผ่นขาวรองโลโก้ (หมุดกรมท่าบนกรมท่ามองไม่เห็น) */}
            <span className="sun sun-tile" aria-hidden="true" />
            <b>Motocycle</b>
          </span>
          <span>© 2569</span>
          <span className={styles.sp} />
          {/* ช่องทางติดต่อแสดงเฉพาะเมื่อตั้งค่าแล้ว (เดิมขึ้น "LINE (ยังไม่ได้ตั้ง)" ให้ลูกค้าเห็น) */}
          {contact?.line && (
            <span>
              ติดต่อ LINE {contact.line} · {contact.hours} น.
            </span>
          )}
          <Link href="/terms">ข้อกำหนดการใช้งาน</Link>
          <Link href="/privacy">ความเป็นส่วนตัว</Link>
        </div>
      </footer>
    </div>
  );
}

function SecHead({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <div className={styles.secHead}>
      <span className={styles.kicker}>{kicker}</span>
      <h2>{title}</h2>
      {sub && <p>{sub}</p>}
    </div>
  );
}

/** ภาพหน้าจอใน hero (ข้อมูลตัวอย่าง) · จอเจ้าของ + มือถือตอนถ่ายรูปปล่อยรถ */
function HeroShots() {
  const tiles: Array<[string, 'free' | 'busy' | 'late', string]> = [
    ['C-01', 'busy', 'คืน 18:00'],
    ['C-02', 'free', 'ว่าง'],
    ['C-03', 'late', 'เลยกำหนด'],
    ['C-04', 'busy', 'คืน ส. 28'],
    ['C-05', 'free', 'ว่าง'],
    ['C-06', 'busy', 'คืน 19:30'],
    ['C-07', 'free', 'ว่าง'],
    ['C-08', 'busy', 'คืน อา. 29'],
  ];
  return (
    <div className={styles.shots} role="img" aria-label="ตัวอย่างหน้าจอเจ้าของร้านและการปล่อยรถบนมือถือ (ข้อมูลตัวอย่าง)">
      <div className={styles.screen} aria-hidden="true">
        <div className={styles.bar}>
          <i />
          <i />
          <i />
        </div>
        <div className={styles.screenBody}>
          <div className={styles.hello}>
            <small>วันศุกร์ที่ 27 พฤศจิกายน 2569</small>
            <b>สวัสดีตอนเย็น เจ้าของ</b>
            <div className={styles.stats}>
              <div className={`${styles.stat} ${styles.statHot}`}>
                <b>2</b>
                <span>เลยกำหนด</span>
              </div>
              <div className={styles.stat}>
                <b>5</b>
                <span>คืนวันนี้</span>
              </div>
              <div className={styles.stat}>
                <b>9</b>
                <span>สัญญาเช่าอยู่</span>
              </div>
              <div className={styles.stat}>
                <b>6</b>
                <span>คันว่าง</span>
              </div>
            </div>
          </div>
          <div className={styles.board}>
            {tiles.map(([code, st, label]) => (
              <div key={code} className={`${styles.tile} ${styles[`t_${st}`]}`}>
                <b>{code}</b>
                <span>
                  <i />
                  {label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className={styles.phone} aria-hidden="true">
        <div className={styles.phoneIn}>
          <div className={styles.ph}>
            <small>ปล่อยรถ C-02 · Click 125</small>
            <b>ถ่ายรูปรอบคัน 4/5</b>
          </div>
          <div className={styles.slots}>
            {['หน้า', 'ขวา', 'ซ้าย', 'หลัง'].map((s) => (
              <span key={s} className={`${styles.slot} ${styles.slotOk}`}>
                {s}
              </span>
            ))}
            <span className={`${styles.slot} ${styles.slotNext}`}>ไมล์ ●</span>
          </div>
          <div className={styles.phoneCta}>ถ่ายมุมต่อไป</div>
        </div>
      </div>
      <div className={`${styles.float} ${styles.f2}`} aria-hidden="true">
        <span className={`${styles.dot} ${styles.dotY}`}>
          <Icon name="wallet" />
        </span>
        <span>
          เงินสดที่ควรมี · กะเย็น<b className={styles.num}>฿4,750</b>
        </span>
      </div>
      <div className={`${styles.float} ${styles.f1}`} aria-hidden="true">
        <span className={`${styles.dot} ${styles.dotG}`}>
          <Icon name="check" />
        </span>
        <span>
          ปล่อยรถแล้ว<b>C-05 · รูปครบ 5 มุม</b>
        </span>
      </div>
    </div>
  );
}
